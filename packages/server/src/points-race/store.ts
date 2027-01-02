import { randomUUID } from "node:crypto";
import {
  resolveSprintInterval,
  scoreRace,
  sprintLapNumbers,
  type FinalLapOrder,
  type LapEvent,
  type PointsRaceEntryResponse,
  type ScoreRaceInput,
  type ScoringCategory,
  type SprintResult,
} from "@tcs/shared";
import { getMeetingById } from "../auth/meetings.js";
import { lastWriterRole } from "../safe-write/last-writer.js";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { getRaceById } from "../races/store.js";
import { replaceRaceResults, type BumpVersion } from "../results/store.js";
import { PointsRaceError } from "./errors.js";

/** Race states in which Points Race results may be entered or corrected. */
const OPEN_STATUSES = new Set(["racing", "provisional", "corrected"]);

/** True while Points Race results may be entered, corrected or rescored. */
export function isOpenForResults(status: string): boolean {
  return OPEN_STATUSES.has(status);
}

type RaceCtx = NonNullable<ReturnType<typeof getRaceById>>;

/** Load a race and check it can take Points Race writes. */
export function loadPointsRace(db: SqliteDatabase, raceId: string): RaceCtx {
  const race = getRaceById(db, raceId);
  if (!race) throw new PointsRaceError("not_found", 404, "Race not found");
  if (race.discipline !== "points") {
    throw new PointsRaceError("not_points_race", 422, "This is not a Points Race");
  }
  return race;
}

export function assertOpenForResults(race: RaceCtx): void {
  // SPEC.md 4.7 rule 4: official and cancelled races reject result writes for every role.
  if (race.status === "official" || race.status === "cancelled") {
    throw new PointsRaceError("race_locked", 409, "Race is locked");
  }
  if (!OPEN_STATUSES.has(race.status)) {
    throw new PointsRaceError(
      "race_not_open_for_results",
      409,
      "Results can be entered only while the race is racing, provisional or corrected",
    );
  }
}

function meetingTrackLength(db: SqliteDatabase, race: RaceCtx): number {
  const meeting = getMeetingById(db, race.meetingId);
  if (!meeting) throw new PointsRaceError("not_found", 404, "Meeting not found");
  return meeting.trackLengthM;
}

/** Laps at which sprints are held; the last is the final sprint. */
export function sprintLapsForRace(db: SqliteDatabase, race: RaceCtx): number[] {
  const interval = resolveSprintInterval(meetingTrackLength(db, race), race.sprintIntervalLaps);
  return sprintLapNumbers(race.laps, interval);
}

function startListEntryIds(db: SqliteDatabase, raceId: string): Set<string> {
  const rows = db
    .prepare(`SELECT entry_id AS entryId FROM StartListEntry WHERE race_id = ?`)
    .all(raceId) as Array<{ entryId: string }>;
  return new Set(rows.map((r) => r.entryId));
}

/** Only riders on this race's start list can be entered (SPEC.md issue #33). */
export function assertOnStartList(db: SqliteDatabase, raceId: string, entryIds: string[]): void {
  const onList = startListEntryIds(db, raceId);
  const unknown = entryIds.filter((id) => !onList.has(id));
  if (unknown.length > 0) {
    throw new PointsRaceError(
      "entry_not_on_start_list",
      422,
      `Not on this race's start list: ${unknown.join(", ")}`,
    );
  }
}

/** Statuses that end or prevent a ride: no new place or lap event (SPEC.md 4.5, #488, #496). */
const OUT_OF_RACE = new Set(["DNS", "WD", "DNQ", "DNF", "DSQ", "WBC"]);

function assertStillInRace(
  db: SqliteDatabase,
  raceId: string,
  entryIds: string[],
  refused = "a sprint place or a lap",
): void {
  const rows = db
    .prepare(
      `SELECT s.entry_id AS entryId, s.status, e.race_number AS raceNumber
       FROM StartListEntry s JOIN Entry e ON e.id = s.entry_id
       WHERE s.race_id = ? AND s.status IS NOT NULL`,
    )
    .all(raceId) as Array<{ entryId: string; status: string; raceNumber: string }>;
  const out = rows.find((row) => entryIds.includes(row.entryId) && OUT_OF_RACE.has(row.status));
  if (out) {
    throw new PointsRaceError(
      "rider_out_of_race",
      422,
      `Rider ${out.raceNumber} has status ${out.status} and cannot be given ${refused}`,
    );
  }
}

type SprintRow = {
  sprintNo: number;
  lapNo: number;
  firstEntryId: string | null;
  secondEntryId: string | null;
  thirdEntryId: string | null;
  fourthEntryId: string | null;
  version: number;
};

const SPRINT_SELECT = `SELECT sprint_no AS sprintNo, lap_no AS lapNo,
  first_entry_id AS firstEntryId, second_entry_id AS secondEntryId,
  third_entry_id AS thirdEntryId, fourth_entry_id AS fourthEntryId, version
  FROM SprintResult`;

export function listSprints(db: SqliteDatabase, raceId: string): SprintResult[] {
  const rows = db
    .prepare(`${SPRINT_SELECT} WHERE race_id = ? ORDER BY sprint_no`)
    .all(raceId) as SprintRow[];
  return rows.map((r) => ({ raceId, ...r }));
}

/**
 * The sprint as stored, or an empty version-0 copy when not saved yet
 * (SPEC.md 6.1: something not saved yet has version 0).
 */
export function getSprint(db: SqliteDatabase, race: RaceCtx, sprintNo: number): SprintResult {
  const laps = sprintLapsForRace(db, race);
  if (sprintNo > laps.length || laps.length === 0) {
    throw new PointsRaceError("sprint_out_of_range", 422, `This race has no sprint ${sprintNo}`);
  }
  if (sprintNo === laps.length) {
    throw new PointsRaceError(
      "final_sprint_not_entered",
      422,
      "The final sprint comes from the final-lap order and is not entered separately",
    );
  }
  const row = db
    .prepare(`${SPRINT_SELECT} WHERE race_id = ? AND sprint_no = ?`)
    .get(race.id, sprintNo) as SprintRow | undefined;
  return (
    (row && { raceId: race.id, ...row }) ?? {
      raceId: race.id,
      sprintNo,
      lapNo: laps[sprintNo - 1]!,
      firstEntryId: null,
      secondEntryId: null,
      thirdEntryId: null,
      fourthEntryId: null,
      version: 0,
    }
  );
}

/** Upsert one sprint. Returns null when the stored version moved (→ 409). */
export function applySprintPut(
  db: SqliteDatabase,
  race: RaceCtx,
  current: SprintResult,
  places: Pick<SprintResult, "firstEntryId" | "secondEntryId" | "thirdEntryId" | "fourthEntryId">,
): SprintResult | null {
  assertOpenForResults(race);
  const placed = Object.values(places).filter((id): id is string => id !== null);
  assertOnStartList(db, race.id, placed);
  // A rider who scored here and left the race later keeps the place, so the rest of the
  // sprint can still be corrected.
  const alreadyPlaced = [
    current.firstEntryId,
    current.secondEntryId,
    current.thirdEntryId,
    current.fourthEntryId,
  ];
  assertStillInRace(
    db,
    race.id,
    placed.filter((id) => !alreadyPlaced.includes(id)),
  );
  const now = utcNowIso();
  if (current.version === 0) {
    try {
      db.prepare(
        `INSERT INTO SprintResult (
           id, race_id, sprint_no, lap_no, first_entry_id, second_entry_id,
           third_entry_id, fourth_entry_id, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).run(
        randomUUID(),
        race.id,
        current.sprintNo,
        current.lapNo,
        places.firstEntryId,
        places.secondEntryId,
        places.thirdEntryId,
        places.fourthEntryId,
        now,
        now,
      );
    } catch (error) {
      // Another phone created this sprint first (UNIQUE race_id, sprint_no).
      if ((error as { code?: string }).code?.startsWith("SQLITE_CONSTRAINT")) return null;
      throw error;
    }
  } else {
    const result = db
      .prepare(
        `UPDATE SprintResult SET first_entry_id = ?, second_entry_id = ?, third_entry_id = ?,
           fourth_entry_id = ?, version = version + 1, updated_at = ?
         WHERE race_id = ? AND sprint_no = ? AND version = ?`,
      )
      .run(
        places.firstEntryId,
        places.secondEntryId,
        places.thirdEntryId,
        places.fourthEntryId,
        now,
        race.id,
        current.sprintNo,
        current.version,
      );
    if (result.changes === 0) return null;
  }
  return getSprint(db, race, current.sprintNo);
}

type LapEventRow = Omit<LapEvent, "voided" | "raceId"> & { voided: number };

const LAP_EVENT_SELECT = `SELECT id, entry_id AS entryId, delta, lap_no AS lapNo,
  recorded_by AS recordedBy, voided, created_at AS createdAt FROM LapEvent`;

function toLapEvent(raceId: string, row: LapEventRow): LapEvent {
  return { ...row, raceId, voided: row.voided === 1 };
}

export function listLapEvents(db: SqliteDatabase, raceId: string): LapEvent[] {
  const rows = db
    .prepare(`${LAP_EVENT_SELECT} WHERE race_id = ? ORDER BY created_at, rowid`)
    .all(raceId) as LapEventRow[];
  return rows.map((r) => toLapEvent(raceId, r));
}

export function insertLapEvent(
  db: SqliteDatabase,
  race: RaceCtx,
  input: { entryId: string; delta: 1 | -1; lapNo: number | null },
  recordedBy: string,
): LapEvent {
  assertOpenForResults(race);
  assertOnStartList(db, race.id, [input.entryId]);
  assertStillInRace(db, race.id, [input.entryId]);
  const id = randomUUID();
  db.prepare(
    `INSERT INTO LapEvent (id, race_id, entry_id, delta, lap_no, recorded_by, voided, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
  ).run(id, race.id, input.entryId, input.delta, input.lapNo, recordedBy, utcNowIso());
  return toLapEvent(race.id, db.prepare(`${LAP_EVENT_SELECT} WHERE id = ?`).get(id) as LapEventRow);
}

export function voidLapEvent(
  db: SqliteDatabase,
  race: RaceCtx,
  lapEventId: string,
): { before: LapEvent; after: LapEvent } {
  assertOpenForResults(race);
  const row = db
    .prepare(`${LAP_EVENT_SELECT} WHERE id = ? AND race_id = ?`)
    .get(lapEventId, race.id) as LapEventRow | undefined;
  if (!row) throw new PointsRaceError("not_found", 404, "Lap event not found");
  if (row.voided === 1) {
    throw new PointsRaceError("lap_event_already_voided", 409, "Lap event is already voided");
  }
  db.prepare(`UPDATE LapEvent SET voided = 1, voided_at = ? WHERE id = ?`).run(
    utcNowIso(),
    lapEventId,
  );
  return {
    before: toLapEvent(race.id, row),
    after: toLapEvent(race.id, { ...row, voided: 1 }),
  };
}

export function getFinalLapOrder(db: SqliteDatabase, raceId: string): FinalLapOrder {
  const entryIds = (
    db
      .prepare(`SELECT entry_id AS entryId FROM FinalLapOrder WHERE race_id = ? ORDER BY position`)
      .all(raceId) as Array<{ entryId: string }>
  ).map((r) => r.entryId);
  const { v } = db
    .prepare(`SELECT final_lap_order_version AS v FROM Race WHERE id = ?`)
    .get(raceId) as { v: number };
  const inOrder = new Set(entryIds);
  const out = new Set(
    (
      db
        .prepare(
          `SELECT entry_id AS entryId, status FROM StartListEntry
           WHERE race_id = ? AND status IS NOT NULL`,
        )
        .all(raceId) as Array<{ entryId: string; status: string }>
    )
      .filter((r) => OUT_OF_RACE.has(r.status))
      .map((r) => r.entryId),
  );
  // Same rule as the scoring engine: riders still on track (no DNS/DNF/DSQ/WBC/WD/DNQ).
  // REL riders are still on track, matching the engine's incomplete-order warning.
  const missing = (
    db
      .prepare(
        `SELECT entry_id AS entryId FROM StartListEntry
         WHERE race_id = ? AND (status IS NULL OR status = 'REL')
         ORDER BY entry_id`,
      )
      .all(raceId) as Array<{ entryId: string }>
  )
    .map((r) => r.entryId)
    .filter((id) => !inOrder.has(id));
  return {
    raceId,
    entryIds,
    missingEntryIds: missing,
    // Same rule as the scoring engine: a rider out of the race takes no final-sprint place (#496).
    finalSprintEntryIds: entryIds.filter((id) => !out.has(id)).slice(0, 4),
    version: v,
  };
}

/** Replace the whole order. Returns null when the version moved (→ 409). */
export function applyFinalLapOrderPut(
  db: SqliteDatabase,
  race: RaceCtx,
  expectedVersion: number,
  entryIds: string[],
): FinalLapOrder | null {
  assertOpenForResults(race);
  assertOnStartList(db, race.id, entryIds);
  // A rider saved here who left the race later may stay, so the rest of the order can still be
  // corrected. They score nothing in the final sprint (#496).
  const alreadySaved = new Set(getFinalLapOrder(db, race.id).entryIds);
  assertStillInRace(
    db,
    race.id,
    entryIds.filter((id) => !alreadySaved.has(id)),
    "a place in the final-lap order",
  );
  const bumped = db
    .prepare(
      `UPDATE Race SET final_lap_order_version = final_lap_order_version + 1, updated_at = ?
       WHERE id = ? AND final_lap_order_version = ?`,
    )
    .run(utcNowIso(), race.id, expectedVersion);
  if (bumped.changes === 0) return null;
  db.prepare(`DELETE FROM FinalLapOrder WHERE race_id = ?`).run(race.id);
  const insert = db.prepare(
    `INSERT INTO FinalLapOrder (race_id, entry_id, position) VALUES (?, ?, ?)`,
  );
  entryIds.forEach((entryId, index) => insert.run(race.id, entryId, index + 1));
  return getFinalLapOrder(db, race.id);
}

/**
 * Re-run the scoring engine over everything stored for the race and replace
 * its RaceResult rows. Bumps `Race.results_version` exactly once (SPEC.md 6.1).
 * Pass `bumpVersion: false` when the caller already bumped it. Call inside the write's
 * transaction.
 */
export function recomputePointsRaceResults(
  db: SqliteDatabase,
  raceId: string,
  options: { bumpVersion?: BumpVersion } = {},
): number {
  const race = loadPointsRace(db, raceId);
  const meeting = getMeetingById(db, race.meetingId);
  if (!meeting) throw new PointsRaceError("not_found", 404, "Meeting not found");

  const startList = db
    .prepare(
      `SELECT s.entry_id AS entryId, e.category_id AS categoryId, s.status,
                s.rel_to_place AS relToPlace, s.rel_sequence AS relSequence, s.wbc_sequence AS wbcSequence
         FROM StartListEntry s JOIN Entry e ON e.id = s.entry_id
         WHERE s.race_id = ? ORDER BY s.start_position`,
    )
    .all(raceId) as Array<{
    entryId: string;
    categoryId: string;
    status: ScoreRaceInput["startList"][number]["status"];
    relToPlace: number | null;
    relSequence: number | null;
    wbcSequence: number | null;
  }>;

  const categories = (
    db
      .prepare(
        `SELECT id, parent_category_id AS parentCategoryId,
                is_sub_classification AS isSub, record_category AS recordCategory, gender
         FROM Category`,
      )
      .all() as Array<{
      id: string;
      parentCategoryId: string | null;
      isSub: number;
      recordCategory: string | null;
      gender: ScoringCategory["gender"];
    }>
  ).map((c) => ({
    id: c.id,
    parentCategoryId: c.parentCategoryId,
    isSubClassification: c.isSub === 1,
    recordCategory: c.recordCategory,
    gender: c.gender,
  }));

  const input: ScoreRaceInput = {
    race: {
      discipline: "points",
      categoryIds: JSON.parse(
        (
          db.prepare(`SELECT categories FROM Race WHERE id = ?`).get(raceId) as {
            categories: string;
          }
        ).categories,
      ) as string[],
      laps: race.laps,
      trackLengthM: meeting.trackLengthM,
      riddenDistanceM: race.riddenDistanceM,
      sprintIntervalLaps: race.sprintIntervalLaps,
      meetingLevel: meeting.level,
      meetingProvince: meeting.province,
    },
    categories,
    startList,
    sprints: listSprints(db, raceId).map((s) => ({
      sprintNo: s.sprintNo,
      firstEntryId: s.firstEntryId,
      secondEntryId: s.secondEntryId,
      thirdEntryId: s.thirdEntryId,
      fourthEntryId: s.fourthEntryId,
    })),
    lapEvents: listLapEvents(db, raceId).map((e) => ({
      entryId: e.entryId,
      delta: e.delta,
      voided: e.voided,
    })),
    finalLapOrder: getFinalLapOrder(db, raceId).entryIds.map((entryId, i) => ({
      entryId,
      position: i + 1,
    })),
    finishOrder: [],
    lappedOrder: [],
    winnerTimeMs: null,
    records: [],
  };
  replaceRaceResults(db, raceId, scoreRace(input).results, options);
  return (
    db.prepare(`SELECT results_version AS v FROM Race WHERE id = ?`).get(raceId) as { v: number }
  ).v;
}

export function buildPointsRaceEntryResponse(
  db: SqliteDatabase,
  raceId: string,
): PointsRaceEntryResponse {
  const race = loadPointsRace(db, raceId);
  const { v } = db.prepare(`SELECT results_version AS v FROM Race WHERE id = ?`).get(raceId) as {
    v: number;
  };
  return {
    raceId,
    resultsVersion: v,
    sprintLaps: sprintLapsForRace(db, race),
    sprints: listSprints(db, raceId).map((sprint) => ({
      ...sprint,
      changedByRole: lastWriterRole(db, "sprint_result", `${raceId}:${sprint.sprintNo}`),
    })),
    lapEvents: listLapEvents(db, raceId),
    finalLapOrder: {
      ...getFinalLapOrder(db, raceId),
      changedByRole: lastWriterRole(db, "final_lap_order", raceId),
    },
  };
}
