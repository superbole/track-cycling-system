import {
  normalizeRaceNumber,
  parseEntriesCsv,
  type EntriesImportCommitResponse,
  type PermissionAction,
  type Role,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { EntryWriteError } from "./errors.js";
import { enrichEntriesImportWithMeetingConflicts } from "./import-conflicts.js";
import { createEntry, listCategories, listEntriesForMeeting } from "./store.js";
import { assertAddScratchPermission, loadMeetingWriteRaces } from "./write-guards.js";

export function buildExistingRaceNumberSet(db: SqliteDatabase, meetingId: string): Set<string> {
  return new Set(
    listEntriesForMeeting(db, meetingId).map((entry) => normalizeRaceNumber(entry.raceNumber)),
  );
}

export function parseMeetingEntriesCsv(
  db: SqliteDatabase,
  meeting: { id: string; level: "national" | "provincial" },
  csvText: string,
  existingRaceNumbers?: Set<string>,
) {
  const categories = listCategories(db, { meetingLevel: meeting.level });
  const parsed = parseEntriesCsv(csvText, {
    categories,
    meetingLevel: meeting.level,
    existingRaceNumbers: existingRaceNumbers ?? buildExistingRaceNumberSet(db, meeting.id),
  });
  return enrichEntriesImportWithMeetingConflicts(db, meeting.id, parsed);
}

export type EntriesImportCommitOutcome = {
  response: EntriesImportCommitResponse;
  auditPermission: PermissionAction;
  programmeLockedOverride: boolean;
  importedRaceNumbers: string[];
};

export function commitParsedEntriesImport(
  db: SqliteDatabase,
  meeting: { id: string; level: "national" | "provincial" },
  csvText: string,
  roles: readonly Role[],
): EntriesImportCommitOutcome {
  const parsed = parseMeetingEntriesCsv(db, meeting, csvText);
  if (!parsed.valid) {
    throw new EntryWriteError(
      "csv_invalid",
      400,
      "CSV has validation errors; run a dry run and fix the file",
    );
  }

  const run = db.transaction(() => {
    const races = loadMeetingWriteRaces(db, meeting.id);
    let importedCount = 0;
    const importedRaceNumbers: string[] = [];
    let auditPermission: PermissionAction = "import_entries_or_records";
    let programmeLockedOverride = false;
    for (const row of parsed.rows) {
      const rowPermission = assertAddScratchPermission(
        roles,
        races,
        { categoryId: row.categoryId, events: row.events },
        { forImport: true },
      );
      if (rowPermission === "add_scratch_after_close") {
        programmeLockedOverride = true;
        auditPermission = "add_scratch_after_close";
      } else if (auditPermission !== "add_scratch_after_close") {
        auditPermission = rowPermission;
      }
      createEntry(db, meeting, row);
      importedRaceNumbers.push(row.raceNumber);
      importedCount += 1;
    }
    return { importedCount, importedRaceNumbers, auditPermission, programmeLockedOverride };
  });

  const { importedCount, importedRaceNumbers, auditPermission, programmeLockedOverride } = run();
  return {
    response: { dryRun: false, importedCount },
    auditPermission,
    programmeLockedOverride,
    importedRaceNumbers,
  };
}
