import type { SqliteDatabase } from "../db/open.js";
import { isOpenForResults, recomputePointsRaceResults } from "../points-race/store.js";
import { getRaceById } from "../races/store.js";
import { recomputeFinishOrderRaceResults } from "./recompute.js";
import type { BumpVersion } from "./store.js";

/** True once the race has stored results, so a change elsewhere can leave them stale. */
export function hasStoredResults(db: SqliteDatabase, raceId: string): boolean {
  return db.prepare(`SELECT 1 FROM RaceResult WHERE race_id = ? LIMIT 1`).get(raceId) !== undefined;
}

/**
 * Rescore one race of any discipline from everything stored. Does nothing unless the race is
 * racing, provisional or corrected. Pass `bumpVersion: false` when the caller already raised
 * `results_version`, and `"if-changed"` to raise it only for a different result.
 * Call inside the write's transaction.
 */
export function rescoreRace(
  db: SqliteDatabase,
  raceId: string,
  options: { bumpVersion: BumpVersion },
): void {
  const race = getRaceById(db, raceId);
  if (!race) return;
  if (race.discipline === "points") {
    if (isOpenForResults(race.status)) recomputePointsRaceResults(db, raceId, options);
  } else {
    recomputeFinishOrderRaceResults(db, raceId, options);
  }
}

export type EntryResultChange = { category: boolean; province: boolean };

type AffectedRace = { id: string; eventNo: number; status: string };

/**
 * Races whose result depends on what changed on the entry: a category moves the split of every
 * race the rider is in (SPEC.md 4.6); a province only matters to the 1500m record check (4.4).
 */
export function racesAffectedByEntryChange(
  db: SqliteDatabase,
  entryId: string,
  change: EntryResultChange,
): AffectedRace[] {
  if (!change.category && !change.province) return [];
  return db
    .prepare(
      `SELECT r.id, r.event_no AS eventNo, r.status
       FROM StartListEntry s JOIN Race r ON r.id = s.race_id
       WHERE s.entry_id = ? AND (? = 1 OR r.discipline = '1500m')
       ORDER BY r.event_no`,
    )
    .all(entryId, change.category ? 1 : 0) as AffectedRace[];
}

/**
 * Rescore the races a rider is in after their category or province changed (SPEC.md 5.6).
 * Official races never get here: the write is refused first. Cancelled races are left alone.
 * Call inside the write's transaction.
 */
export function rescoreRacesAfterEntryChange(
  db: SqliteDatabase,
  entryId: string,
  change: EntryResultChange,
): void {
  for (const { id } of racesAffectedByEntryChange(db, entryId, change)) {
    if (hasStoredResults(db, id)) rescoreRace(db, id, { bumpVersion: true });
  }
}
