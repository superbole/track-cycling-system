import { randomUUID } from "node:crypto";
import type { RaceResponse, SignOffGap, SignOffResponse } from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { RaceWriteError } from "../races/errors.js";
import { getRaceById, toRaceResponse } from "../races/store.js";
import { hasStoredResults, rescoreRace } from "../results/rescore.js";

export type SignOffErrorCode =
  "not_provisional" | "not_official" | "results_version_conflict" | "sign_off_gaps_unconfirmed";

/** Sign-off refusal. `extra` is merged into the response body (e.g. the gap list). */
export class SignOffError extends Error {
  readonly code: SignOffErrorCode;
  readonly status = 409;
  readonly extra: Record<string, unknown>;

  constructor(code: SignOffErrorCode, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.name = "SignOffError";
    this.code = code;
    this.extra = extra;
  }
}

/**
 * Riders still expected to have a result who have none (SPEC.md 4.7).
 * Riders with a status code (DNS, DNF, ...) are not gaps. Points Race riders
 * need a final-lap position; other disciplines need a place.
 */
export function findSignOffGaps(db: SqliteDatabase, raceId: string): SignOffGap[] {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  const isPoints = race.discipline === "points";
  const rows = db
    .prepare(
      `SELECT s.entry_id AS entryId, e.race_number AS raceNumber,
              r.first_name AS firstName, r.last_name AS lastName,
              rr.overall_place AS overallPlace,
              rr.finish_order_final_lap AS finalLap,
              rr.status AS resultStatus
       FROM StartListEntry s
       JOIN Entry e ON e.id = s.entry_id
       JOIN Rider r ON r.id = e.rider_id
       LEFT JOIN RaceResult rr ON rr.race_id = s.race_id AND rr.entry_id = s.entry_id
       WHERE s.race_id = ? AND s.status IS NULL
       ORDER BY s.start_position, e.race_number`,
    )
    .all(raceId) as Array<{
    entryId: string;
    raceNumber: string;
    firstName: string;
    lastName: string;
    overallPlace: number | null;
    finalLap: number | null;
    resultStatus: string | null;
  }>;
  const gaps: SignOffGap[] = [];
  for (const row of rows) {
    if (row.resultStatus) continue;
    const missing = isPoints ? row.finalLap == null : row.overallPlace == null;
    if (missing) {
      gaps.push({
        entryId: row.entryId,
        raceNumber: row.raceNumber,
        firstName: row.firstName,
        lastName: row.lastName,
        gap: isPoints ? "final_lap_order" : "place",
      });
    }
  }
  return gaps;
}

export type SignOffActor = { role: string; name: string };

/**
 * Provisional -> official. Runs inside the caller's transaction: checks the
 * results version and gap confirmation, writes the SignOff row and flips the
 * state (SPEC.md 4.7 rule 1).
 */
export function applySignOff(
  db: SqliteDatabase,
  raceId: string,
  input: { resultsVersion: number; recordFlagsConfirmed: boolean; confirmGaps: boolean },
  actor: SignOffActor,
  loadResults: () => unknown,
): { response: SignOffResponse; gaps: SignOffGap[] } {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  if (race.status !== "provisional") {
    throw new SignOffError("not_provisional", "Only a provisional race can be signed off");
  }
  const { v: currentVersion } = db
    .prepare(`SELECT results_version AS v FROM Race WHERE id = ?`)
    .get(raceId) as { v: number };
  if (currentVersion !== input.resultsVersion) {
    throw new SignOffError(
      "results_version_conflict",
      "Results changed since you loaded them. Review the new results.",
      { results: loadResults() },
    );
  }
  const gaps = findSignOffGaps(db, raceId);
  if (gaps.length > 0 && !input.confirmGaps) {
    throw new SignOffError(
      "sign_off_gaps_unconfirmed",
      "Some riders have no final-lap position or place. Confirm the listed gaps to sign off.",
      { gaps },
    );
  }

  const now = utcNowIso();
  db.prepare(
    `INSERT INTO SignOff (
       id, race_id, signed_off_by_role, signed_off_by_name, signed_off_at,
       results_version, record_flags_confirmed
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    raceId,
    actor.role,
    actor.name,
    now,
    currentVersion,
    input.recordFlagsConfirmed ? 1 : 0,
  );
  if (input.recordFlagsConfirmed) {
    db.prepare(
      `UPDATE RaceResult SET record_signed_off = 1, updated_at = ?
       WHERE race_id = ? AND record_flag != 'none'`,
    ).run(now, raceId);
  }
  db.prepare(
    `UPDATE Race SET status = 'official', version = version + 1, updated_at = ? WHERE id = ?`,
  ).run(now, raceId);

  const updated = getRaceById(db, raceId)!;
  return {
    gaps,
    response: {
      raceId,
      resultsVersion: currentVersion,
      signedOffAt: now,
      signedOffByRole: actor.role,
      signedOffByName: actor.name,
      recordFlagsConfirmed: input.recordFlagsConfirmed,
      confirmedGaps: gaps,
      race: toRaceResponse(updated),
    },
  };
}

/**
 * Official -> corrected (SPEC.md 4.7 rule 2). PC only; the route checks the role.
 * An official race is skipped by every rescore, so the result is worked out again here: records
 * or a category may have changed since sign-off (#511). `results_version` goes up only if the
 * result differs. Call inside the write's transaction.
 */
export function applyReopen(db: SqliteDatabase, raceId: string): RaceResponse {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  if (race.status !== "official") {
    throw new SignOffError("not_official", "Only an official race can be reopened");
  }
  db.prepare(
    `UPDATE Race SET status = 'corrected', version = version + 1, updated_at = ? WHERE id = ?`,
  ).run(utcNowIso(), raceId);
  if (hasStoredResults(db, raceId)) rescoreRace(db, raceId, { bumpVersion: "if-changed" });
  return toRaceResponse(getRaceById(db, raceId)!);
}
