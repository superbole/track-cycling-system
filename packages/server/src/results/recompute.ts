import {
  scoreRace,
  type ScoreRaceInput,
  type ScoringCategory,
  type ScoringStartListEntry,
} from "@tcs/shared";
import { getMeetingById } from "../auth/meetings.js";
import type { SqliteDatabase } from "../db/open.js";
import { RaceWriteError } from "../races/errors.js";
import { getRaceById } from "../races/store.js";
import { applyRecordMapping, loadScoringRecords, riderProvince } from "./scoring-records.js";
import { replaceRaceResults, type BumpVersion } from "./store.js";

/** Race states in which Scratch and 1500m results are stored and rescored. */
const RESCORE_STATUSES = new Set(["racing", "provisional", "corrected"]);

/**
 * Re-run the scoring engine over everything stored for a Scratch or 1500m
 * race and replace its RaceResult rows (SPEC.md 4.3, 4.4). The 1500m record
 * check uses the meeting's imported records and its category → record
 * category mapping. A record flag never blocks the race: with no records
 * loaded, the flag is `none`. Call inside the write's transaction.
 *
 * `bumpVersion: false` when the caller already bumped `results_version`.
 * Returns false (and writes nothing) for Points Races, for races that are not
 * racing, provisional or corrected, and for `"if-changed"` with the same result.
 */
export function recomputeFinishOrderRaceResults(
  db: SqliteDatabase,
  raceId: string,
  options: { bumpVersion: BumpVersion },
): boolean {
  const race = getRaceById(db, raceId);
  if (!race) throw new RaceWriteError("not_found", 404, "Race not found");
  if (race.discipline === "points" || !RESCORE_STATUSES.has(race.status)) return false;
  const meeting = getMeetingById(db, race.meetingId);
  if (!meeting) throw new RaceWriteError("not_found", 404, "Meeting not found");

  const records = race.discipline === "1500m" ? loadScoringRecords(db, race.meetingId) : [];
  const startListRows = db
    .prepare(
      `SELECT s.entry_id AS entryId, e.category_id AS categoryId, s.status,
              s.rel_to_place AS relToPlace, s.rel_sequence AS relSequence,
              s.wbc_sequence AS wbcSequence, e.province_or_club AS province
       FROM StartListEntry s JOIN Entry e ON e.id = s.entry_id
       WHERE s.race_id = ? ORDER BY s.start_position`,
    )
    .all(raceId) as Array<ScoringStartListEntry & { province: string | null }>;
  const startList = startListRows.map((row) => ({
    ...row,
    province: riderProvince(row.province, records),
  }));

  const categories: ScoringCategory[] = applyRecordMapping(
    db,
    race.meetingId,
    (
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
    })),
  );

  const finishOrder = (
    db
      .prepare(
        `SELECT entry_id AS entryId, position, is_draw AS isDraw
         FROM FinishOrder WHERE race_id = ? ORDER BY position ASC, entry_id ASC`,
      )
      .all(raceId) as Array<{ entryId: string; position: number; isDraw: number }>
  ).map((r) => ({ entryId: r.entryId, position: r.position, isDraw: r.isDraw === 1 }));

  const overall = db
    .prepare(`SELECT time_ms AS timeMs FROM WinnerTime WHERE race_id = ? AND scope = 'overall'`)
    .get(raceId) as { timeMs: number } | undefined;

  const input: ScoreRaceInput = {
    race: {
      discipline: race.discipline,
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
      sprintIntervalLaps: null,
      meetingLevel: meeting.level,
      meetingProvince: meeting.province,
    },
    categories,
    startList,
    sprints: [],
    lapEvents: [],
    finalLapOrder: [],
    finishOrder,
    lappedOrder: [],
    winnerTimeMs: race.discipline === "1500m" ? (overall?.timeMs ?? null) : null,
    records,
  };
  return replaceRaceResults(db, raceId, scoreRace(input).results, options);
}

/**
 * Rescore a meeting's Scratch and 1500m races after its records or record mapping changed, so
 * stored record flags match them (SPEC.md 4.4). Official and cancelled races are left alone, and
 * so are races with nothing entered yet. Only a race whose result changed gets a new
 * `results_version`. Call inside the write's transaction.
 * Returns the event numbers of the races whose result changed.
 */
export function rescoreRacesAfterRecordsChange(db: SqliteDatabase, meetingId: string): number[] {
  const races = db
    .prepare(
      `SELECT id, event_no AS eventNo FROM Race
       WHERE meeting_id = ? AND discipline IN ('scratch', '1500m')
         AND EXISTS (SELECT 1 FROM RaceResult rr WHERE rr.race_id = Race.id)
       ORDER BY event_no`,
    )
    .all(meetingId) as Array<{ id: string; eventNo: number }>;
  return races
    .filter((race) => recomputeFinishOrderRaceResults(db, race.id, { bumpVersion: "if-changed" }))
    .map((race) => race.eventNo);
}
