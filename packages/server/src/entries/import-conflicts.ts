import type { CreateEntryInput, EntriesCsvParseResult, EntriesCsvRowError } from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { storedRiderIdentityDiffers } from "./rider-identity.js";
import { getRiderByCsaId, riderEnteredInMeeting } from "./store.js";

function pushRowError(
  errors: EntriesCsvRowError[],
  row: number,
  column: string,
  message: string,
): void {
  errors.push({ row, column, message });
}

function meetingConflictsForRow(
  db: SqliteDatabase,
  meetingId: string,
  row: CreateEntryInput,
): { column: string; message: string }[] {
  const out: { column: string; message: string }[] = [];
  if (!row.csaId) {
    return out;
  }
  const existing = getRiderByCsaId(db, row.csaId);
  if (!existing) {
    return out;
  }
  if (
    storedRiderIdentityDiffers(existing, {
      firstName: row.firstName,
      lastName: row.lastName,
      gender: row.gender,
    })
  ) {
    out.push({
      column: "csa_id",
      message: "CSA ID is already stored for a different rider identity",
    });
    return out;
  }
  if (riderEnteredInMeeting(db, meetingId, existing.id)) {
    out.push({
      column: "csa_id",
      message: "Rider is already entered in this meeting",
    });
  }
  return out;
}

/** Augment a successful parse with per-row meeting conflicts that commit would reject. */
export function enrichEntriesImportWithMeetingConflicts(
  db: SqliteDatabase,
  meetingId: string,
  parsed: EntriesCsvParseResult,
): EntriesCsvParseResult {
  const errors = [...parsed.errors];
  const rowsWithErrors = new Set(errors.map((error) => error.row));
  for (let index = 0; index < parsed.rows.length; index += 1) {
    const row = parsed.rows[index]!;
    const rowNumber = parsed.rowNumbers[index]!;
    if (rowsWithErrors.has(rowNumber)) {
      continue;
    }
    for (const conflict of meetingConflictsForRow(db, meetingId, row)) {
      pushRowError(errors, rowNumber, conflict.column, conflict.message);
      rowsWithErrors.add(rowNumber);
    }
  }
  return {
    ...parsed,
    errors,
    valid: errors.length === 0,
  };
}
