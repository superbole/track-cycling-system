import {
  parseEntriesCsv,
  type EntriesImportCommitResponse,
  type Role,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { EntryWriteError } from "./errors.js";
import { createEntry, listCategories, listEntriesForMeeting } from "./store.js";
import { assertAddScratchPermission, loadMeetingWriteRaces } from "./write-guards.js";

export function buildExistingRaceNumberSet(db: SqliteDatabase, meetingId: string): Set<string> {
  return new Set(listEntriesForMeeting(db, meetingId).map((entry) => entry.raceNumber));
}

export function parseMeetingEntriesCsv(
  db: SqliteDatabase,
  meeting: { id: string; level: "national" | "provincial" },
  csvText: string,
  existingRaceNumbers?: Set<string>,
) {
  const categories = listCategories(db, { meetingLevel: meeting.level });
  return parseEntriesCsv(csvText, {
    categories,
    meetingLevel: meeting.level,
    existingRaceNumbers: existingRaceNumbers ?? buildExistingRaceNumberSet(db, meeting.id),
  });
}

export function commitParsedEntriesImport(
  db: SqliteDatabase,
  meeting: { id: string; level: "national" | "provincial" },
  csvText: string,
  roles?: readonly Role[],
): EntriesImportCommitResponse {
  const parsed = parseMeetingEntriesCsv(db, meeting, csvText);
  if (!parsed.valid) {
    throw new EntryWriteError(
      "csv_invalid",
      400,
      "CSV has validation errors; run a dry run and fix the file",
    );
  }

  const races = roles ? loadMeetingWriteRaces(db, meeting.id) : null;

  const run = db.transaction(() => {
    let importedCount = 0;
    for (const row of parsed.rows) {
      if (roles && races) {
        assertAddScratchPermission(roles, races, {
          categoryId: row.categoryId,
          events: row.events,
        });
      }
      createEntry(db, meeting, row);
      importedCount += 1;
    }
    return importedCount;
  });

  const importedCount = run();
  return { dryRun: false, importedCount };
}
