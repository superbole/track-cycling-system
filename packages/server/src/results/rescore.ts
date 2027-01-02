import type { SqliteDatabase } from "../db/open.js";
import { isOpenForResults, recomputePointsRaceResults } from "../points-race/store.js";
import { getRaceById } from "../races/store.js";
import { recomputeFinishOrderRaceResults } from "./recompute.js";

/** True once the race has stored results, so a change elsewhere can leave them stale. */
export function hasStoredResults(db: SqliteDatabase, raceId: string): boolean {
  return db.prepare(`SELECT 1 FROM RaceResult WHERE race_id = ? LIMIT 1`).get(raceId) !== undefined;
}

/**
 * Rescore one race of any discipline from everything stored. Does nothing unless the race is
 * racing, provisional or corrected. Pass `bumpVersion: false` when the caller already raised
 * `results_version`. Call inside the write's transaction.
 */
export function rescoreRace(
  db: SqliteDatabase,
  raceId: string,
  options: { bumpVersion: boolean },
): void {
  const race = getRaceById(db, raceId);
  if (!race) return;
  if (race.discipline === "points") {
    if (isOpenForResults(race.status)) recomputePointsRaceResults(db, raceId, options);
  } else {
    recomputeFinishOrderRaceResults(db, raceId, options);
  }
}

/**
 * Rescore the races a rider is in after the PC changed their category or province: the category
 * split and the record check use both (SPEC.md 4.4, 4.6, 5.6). Official and cancelled races are
 * left alone. Call inside the write's transaction.
 */
export function rescoreRacesOfEntry(db: SqliteDatabase, entryId: string): void {
  const races = db
    .prepare(`SELECT race_id AS raceId FROM StartListEntry WHERE entry_id = ?`)
    .all(entryId) as Array<{ raceId: string }>;
  for (const { raceId } of races) {
    if (hasStoredResults(db, raceId)) rescoreRace(db, raceId, { bumpVersion: true });
  }
}
