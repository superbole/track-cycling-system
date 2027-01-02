import type { SqliteDatabase } from "../db/open.js";
import { RaceWriteError } from "../races/errors.js";

/**
 * Start-list riders still on track (no status, or REL) who are not in the saved
 * final-lap order. Same rule as `getFinalLapOrder().missingEntryIds`, kept here
 * with plain SQL so `races/store.ts` can call it without an import cycle.
 */
function missingFromFinalLapOrder(db: SqliteDatabase, raceId: string): string[] {
  return (
    db
      .prepare(
        `SELECT s.entry_id AS entryId, e.race_number AS raceNumber
         FROM StartListEntry s JOIN Entry e ON e.id = s.entry_id
         WHERE s.race_id = ? AND (s.status IS NULL OR s.status = 'REL')
           AND s.entry_id NOT IN (SELECT entry_id FROM FinalLapOrder WHERE race_id = ?)
         ORDER BY s.start_position`,
      )
      .all(raceId, raceId) as Array<{ entryId: string; raceNumber: string }>
  ).map((row) => `#${row.raceNumber}`);
}

/**
 * Moving a Points Race to `provisional` with an incomplete final-lap order
 * warns (SPEC.md 3.3 rule 6, 4.2) and lists the missing riders. The warning
 * blocks unless the caller acknowledges it.
 */
export function assertPointsRaceReadyForProvisional(
  db: SqliteDatabase,
  raceId: string,
  acknowledgeWarnings: boolean,
): void {
  const race = db.prepare(`SELECT discipline FROM Race WHERE id = ?`).get(raceId) as
    { discipline: string } | undefined;
  if (!race || race.discipline !== "points" || acknowledgeWarnings) return;
  const missing = missingFromFinalLapOrder(db, raceId);
  if (missing.length > 0) {
    throw new RaceWriteError(
      "results_incomplete",
      409,
      `Final-lap order is missing ${missing.length} rider(s): ${missing.join(", ")}.`,
    );
  }
}
