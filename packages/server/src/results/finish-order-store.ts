import {
  type FinishOrderResponse,
  type PutFinishOrderInput,
  type PutWinnerTimeInput,
  type ResultsIssue,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { RaceWriteError } from "../races/errors.js";
import { recomputeFinishOrderRaceResults } from "./recompute.js";

/** Scratch / 1500m result entry: FinishOrder, WinnerTime and the versions (SPEC.md 3.2, 6.1). */
export type ResultsRaceState = {
  id: string;
  meetingId: string;
  discipline: "points" | "scratch" | "1500m";
  categories: string[];
  status: string;
  finishOrderVersion: number;
  winnerTimeVersion: number;
  resultsVersion: number;
};

type FinishRow = { entryId: string; position: number; isDraw: boolean };

type StartRow = {
  entryId: string;
  status: string | null;
  raceNumber: string;
  categoryId: string;
};

/** Statuses that never take a place from the finishing order (SPEC.md 4.5). */
const NO_PLACE_ENTERED = new Set(["DNS", "WD", "DNQ", "DNF", "DSQ", "WBC"]);

export function getResultsRaceState(
  db: SqliteDatabase,
  raceId: string,
): ResultsRaceState | undefined {
  const row = db
    .prepare(
      `SELECT id, meeting_id AS meetingId, discipline, categories, status,
              finish_order_version AS finishOrderVersion,
              winner_time_version AS winnerTimeVersion,
              results_version AS resultsVersion
       FROM Race WHERE id = ?`,
    )
    .get(raceId) as (Omit<ResultsRaceState, "categories"> & { categories: string }) | undefined;
  if (!row) {
    return undefined;
  }
  return { ...row, categories: JSON.parse(row.categories) as string[] };
}

function listStartRows(db: SqliteDatabase, raceId: string): StartRow[] {
  return db
    .prepare(
      `SELECT s.entry_id AS entryId, s.status AS status,
              e.race_number AS raceNumber, e.category_id AS categoryId
       FROM StartListEntry s JOIN Entry e ON e.id = s.entry_id
       WHERE s.race_id = ?
       ORDER BY s.start_position ASC`,
    )
    .all(raceId) as StartRow[];
}

function listFinishRows(db: SqliteDatabase, raceId: string): FinishRow[] {
  const rows = db
    .prepare(
      `SELECT entry_id AS entryId, position, is_draw AS isDraw
       FROM FinishOrder WHERE race_id = ?
       ORDER BY position ASC, entry_id ASC`,
    )
    .all(raceId) as Array<{ entryId: string; position: number; isDraw: number }>;
  return rows.map((row) => ({ ...row, isDraw: row.isDraw === 1 }));
}

function readWinnerTimes(db: SqliteDatabase, raceId: string): Map<string, number> {
  const rows = db
    .prepare(`SELECT scope, time_ms AS timeMs FROM WinnerTime WHERE race_id = ?`)
    .all(raceId) as Array<{ scope: string; timeMs: number }>;
  return new Map(rows.map((row) => [row.scope, row.timeMs] as const));
}

/** A race with more than one category (SPEC.md 4.3). */
export function isCombined(race: Pick<ResultsRaceState, "categories">): boolean {
  return race.categories.length > 1;
}

export function toFinishOrderResponse(db: SqliteDatabase, raceId: string): FinishOrderResponse {
  const race = getResultsRaceState(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  const finish = listFinishRows(db, raceId);
  const start = listStartRows(db, raceId);
  const times = readWinnerTimes(db, raceId);
  const categoryById = new Map(start.map((row) => [row.entryId, row.categoryId] as const));

  const bestAmong = (rows: FinishRow[]): string[] => {
    if (rows.length === 0) {
      return [];
    }
    const best = Math.min(...rows.map((row) => row.position));
    return rows.filter((row) => row.position === best).map((row) => row.entryId);
  };

  const showCategories = race.discipline === "1500m" && isCombined(race);
  const categories = showCategories
    ? race.categories.map((categoryId) => ({
        categoryId,
        timeMs: times.get(categoryId) ?? null,
        entryIds: bestAmong(finish.filter((row) => categoryById.get(row.entryId) === categoryId)),
      }))
    : [];

  const overallMs = times.get("overall") ?? null;
  const issues = computeReadiness(race, finish, start, overallMs);

  return {
    raceId,
    finishOrderVersion: race.finishOrderVersion,
    winnerTimeVersion: race.winnerTimeVersion,
    resultsVersion: race.resultsVersion,
    entries: finish,
    winnerTime: {
      overall: {
        timeMs: overallMs,
        entryIds: bestAmong(finish.filter((row) => row.position === 1)),
      },
      categories,
    },
    errors: issues.errors,
    warnings: issues.warnings,
  };
}

function computeReadiness(
  race: ResultsRaceState,
  finish: FinishRow[],
  start: StartRow[],
  overallMs: number | null,
): { errors: ResultsIssue[]; warnings: ResultsIssue[] } {
  const errors: ResultsIssue[] = [];
  const warnings: ResultsIssue[] = [];
  if (race.discipline === "1500m" && overallMs === null) {
    errors.push({
      code: "missing_winner_time",
      message: "Missing winner's time: required for 1500m before moving to provisional.",
      entryIds: [],
    });
  }
  if (race.discipline === "points") {
    return { errors, warnings };
  }
  const placed = new Set(finish.map((row) => row.entryId));
  // Riders who can still take a place: not DNS/WD/DNQ/DNF/DSQ, and WBC places are assigned by the engine.
  const canPlace = start.filter((row) => !NO_PLACE_ENTERED.has(row.status ?? ""));
  const needed = Math.min(3, canPlace.length);
  if (placed.size < needed) {
    warnings.push({
      code: "missing_top_3",
      message: `Missing top 3 places: ${placed.size} of ${needed} entered.`,
      entryIds: canPlace.filter((row) => !placed.has(row.entryId)).map((row) => row.entryId),
    });
  }
  const missing = canPlace.filter((row) => !placed.has(row.entryId));
  if (isCombined(race) && missing.length > 0) {
    warnings.push({
      code: "missing_combined_places",
      message: `Combined race is missing places for ${missing.length} rider(s): ${missing
        .map((row) => row.raceNumber)
        .join(", ")}.`,
      entryIds: missing.map((row) => row.entryId),
    });
  }
  return { errors, warnings };
}

/**
 * Used when moving a Scratch or 1500m to `provisional` (SPEC.md 4.3, 4.4, 8.6 example 4).
 * Errors always block; warnings block unless the caller acknowledges them.
 */
export function assertReadyForProvisional(
  db: SqliteDatabase,
  raceId: string,
  acknowledgeWarnings: boolean,
): void {
  const race = getResultsRaceState(db, raceId);
  if (!race || race.discipline === "points") {
    return;
  }
  const current = toFinishOrderResponse(db, raceId);
  const error = current.errors[0];
  if (error) {
    throw new RaceWriteError("winner_time_required", 409, error.message);
  }
  if (current.warnings.length > 0 && !acknowledgeWarnings) {
    const detail = current.warnings.map((issue) => issue.message).join(" ");
    throw new RaceWriteError("results_incomplete", 409, detail);
  }
}

function assertEditable(race: ResultsRaceState): void {
  // SPEC.md 4.7 rule 4: only official and cancelled lock the result. A race the PC reopened
  // (`corrected`) takes corrections, as for the Points Race.
  if (race.status === "official" || race.status === "cancelled") {
    throw new RaceWriteError("race_locked", 409, "Race is locked");
  }
  if (race.status !== "racing" && race.status !== "provisional" && race.status !== "corrected") {
    throw new RaceWriteError(
      "race_not_started",
      409,
      "Results can be entered once the race starts",
    );
  }
}

function bumpResults(
  db: SqliteDatabase,
  raceId: string,
  versionColumn: "finish_order_version" | "winner_time_version",
  expected: number,
): boolean {
  const result = db
    .prepare(
      `UPDATE Race SET ${versionColumn} = ${versionColumn} + 1,
         results_version = results_version + 1, updated_at = ?
       WHERE id = ? AND ${versionColumn} = ?`,
    )
    .run(utcNowIso(), raceId, expected);
  return result.changes > 0;
}

export function applyFinishOrderPut(
  db: SqliteDatabase,
  raceId: string,
  expectedVersion: number,
  input: PutFinishOrderInput,
): FinishOrderResponse | null {
  const race = getResultsRaceState(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  if (race.discipline === "points") {
    throw new RaceWriteError(
      "wrong_discipline",
      400,
      "Finishing order applies to Scratch Race and 1500m only",
    );
  }
  assertEditable(race);
  if (race.finishOrderVersion !== expectedVersion) {
    return null;
  }

  const start = new Map(listStartRows(db, raceId).map((row) => [row.entryId, row] as const));
  for (const row of input.entries) {
    const onList = start.get(row.entryId);
    if (!onList) {
      throw new RaceWriteError(
        "finish_order_invalid",
        400,
        "Every rider in the finishing order must be on the start list",
      );
    }
    if (NO_PLACE_ENTERED.has(onList.status ?? "")) {
      throw new RaceWriteError(
        "finish_order_invalid",
        400,
        `Rider ${onList.raceNumber} has status ${onList.status} and cannot be given a place`,
      );
    }
  }

  const now = utcNowIso();
  const sharing = new Map<number, number>();
  for (const row of input.entries) {
    sharing.set(row.position, (sharing.get(row.position) ?? 0) + 1);
  }
  db.prepare(`DELETE FROM FinishOrder WHERE race_id = ?`).run(raceId);
  const insert = db.prepare(
    `INSERT INTO FinishOrder (race_id, entry_id, position, is_draw, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const row of input.entries) {
    insert.run(
      raceId,
      row.entryId,
      row.position,
      (sharing.get(row.position) ?? 0) > 1 ? 1 : 0,
      now,
      now,
    );
  }
  if (!bumpResults(db, raceId, "finish_order_version", expectedVersion)) {
    return null;
  }
  recomputeFinishOrderRaceResults(db, raceId, { bumpVersion: false });
  return toFinishOrderResponse(db, raceId);
}

export function applyWinnerTimePut(
  db: SqliteDatabase,
  raceId: string,
  expectedVersion: number,
  input: PutWinnerTimeInput,
): FinishOrderResponse | null {
  const race = getResultsRaceState(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  assertEditable(race);
  const categoryWinners = input.categoryWinners ?? [];
  if (categoryWinners.length > 0) {
    if (race.discipline !== "1500m" || !isCombined(race)) {
      throw new RaceWriteError(
        "winner_time_invalid",
        400,
        "Category winner times apply to a combined 1500m only",
      );
    }
    for (const row of categoryWinners) {
      if (!race.categories.includes(row.categoryId)) {
        throw new RaceWriteError(
          "winner_time_invalid",
          400,
          `Category ${row.categoryId} is not in this race`,
        );
      }
    }
  }
  if (race.winnerTimeVersion !== expectedVersion) {
    return null;
  }

  const now = utcNowIso();
  db.prepare(`DELETE FROM WinnerTime WHERE race_id = ?`).run(raceId);
  const insert = db.prepare(
    `INSERT INTO WinnerTime (race_id, scope, time_ms, updated_at) VALUES (?, ?, ?, ?)`,
  );
  if (input.overallMs !== null) {
    insert.run(raceId, "overall", input.overallMs, now);
  }
  for (const row of categoryWinners) {
    insert.run(raceId, row.categoryId, row.timeMs, now);
  }
  if (!bumpResults(db, raceId, "winner_time_version", expectedVersion)) {
    return null;
  }
  recomputeFinishOrderRaceResults(db, raceId, { bumpVersion: false });
  return toFinishOrderResponse(db, raceId);
}
