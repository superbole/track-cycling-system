import {
  PROGRAMME_IMPORT_MAX_FILE_BYTES,
  PROGRAMME_IMPORT_XLSX_MAX_UNCOMPRESSED_BYTES,
  parseCsvRows,
  meetingDayCount,
  parseProgrammeRows,
  type ProgrammeImportCommitResponse,
  type ProgrammeImportParseResult,
} from "@tcs/shared";
import { readSheet } from "read-excel-file/node";
import type { MeetingRow } from "../auth/meetings.js";
import type { SqliteDatabase } from "../db/open.js";
import { listCategories } from "../entries/store.js";
import { unpackXlsx } from "../records/xlsx-budget.js";
import { RaceWriteError } from "./errors.js";
import { createRace, listRacesForMeeting } from "./store.js";

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

/** Sheet rows read from a workbook, capped so a huge sheet cannot exhaust memory. */
const XLSX_MAX_SHEET_ROWS = 10_000;

export type ProgrammeSheet = string[][];

function toCells(matrix: unknown[][]): ProgrammeSheet {
  return matrix.map((row) =>
    row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))),
  );
}

/** Decode the upload and read its first sheet (or CSV) into string cells. */
export async function readProgrammeSheet(
  fileName: string,
  fileBase64: string,
): Promise<ProgrammeSheet> {
  if (!BASE64_PATTERN.test(fileBase64)) {
    throw new RaceWriteError("programme_import_invalid", 400, "fileBase64 must be standard base64");
  }
  const buffer = Buffer.from(fileBase64, "base64");
  if (buffer.length > PROGRAMME_IMPORT_MAX_FILE_BYTES) {
    throw new RaceWriteError(
      "programme_import_file_too_large",
      413,
      `File exceeds ${PROGRAMME_IMPORT_MAX_FILE_BYTES} bytes`,
    );
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".csv")) {
    try {
      return parseCsvRows(buffer.toString("utf8").replace(/^\u{FEFF}/u, ""));
    } catch (error) {
      throw new RaceWriteError(
        "programme_import_invalid",
        400,
        error instanceof Error ? error.message : "CSV could not be read",
      );
    }
  }
  if (!lower.endsWith(".xlsx")) {
    throw new RaceWriteError(
      "programme_import_unsupported",
      400,
      "Only .xlsx and .csv files are supported",
    );
  }
  const unpacked = unpackXlsx(buffer, PROGRAMME_IMPORT_XLSX_MAX_UNCOMPRESSED_BYTES);
  if (unpacked.kind === "unreadable") {
    throw new RaceWriteError(
      "programme_import_invalid",
      400,
      "Workbook is not a readable .xlsx ZIP archive",
    );
  }
  if (unpacked.kind === "too_large") {
    throw new RaceWriteError(
      "programme_import_file_too_large",
      413,
      `Workbook exceeds ${PROGRAMME_IMPORT_XLSX_MAX_UNCOMPRESSED_BYTES} bytes uncompressed`,
    );
  }
  let matrix: unknown[][];
  try {
    matrix = (await readSheet(unpacked.buffer)) as unknown[][];
  } catch {
    throw new RaceWriteError("programme_import_invalid", 400, "Workbook could not be read");
  }
  if (matrix.length > XLSX_MAX_SHEET_ROWS) {
    throw new RaceWriteError(
      "programme_import_file_too_large",
      413,
      `Sheet exceeds ${XLSX_MAX_SHEET_ROWS} rows`,
    );
  }
  return toCells(matrix);
}

export function validateProgrammeSheet(
  db: SqliteDatabase,
  meeting: MeetingRow,
  sheet: ProgrammeSheet,
): ProgrammeImportParseResult {
  return parseProgrammeRows(sheet, {
    categories: listCategories(db, { meetingLevel: meeting.level }),
    trackLengthM: meeting.trackLengthM,
    dayCount: meetingDayCount(meeting),
    existingEventNos: new Set(listRacesForMeeting(db, meeting.id).map((race) => race.eventNo)),
  });
}

export function assertProgrammeImportable(meeting: MeetingRow): void {
  if (meeting.publishedAt) {
    throw new RaceWriteError(
      "programme_locked",
      409,
      "Programme cannot be changed after publication",
    );
  }
}

/**
 * Re-validate against current state and create every race. Call inside a
 * transaction: any throw rolls the whole import back (all-or-nothing).
 */
export function commitProgrammeSheet(
  db: SqliteDatabase,
  meeting: MeetingRow,
  sheet: ProgrammeSheet,
): ProgrammeImportCommitResponse {
  assertProgrammeImportable(meeting);
  const parsed = validateProgrammeSheet(db, meeting, sheet);
  if (!parsed.valid) {
    throw new RaceWriteError(
      "programme_import_invalid",
      400,
      "Programme file has validation errors; run a dry run and fix the file",
    );
  }
  for (const input of parsed.inputs) {
    createRace(db, meeting.id, input);
  }
  return {
    dryRun: false,
    importedCount: parsed.inputs.length,
    eventNos: parsed.inputs.map((input) => input.eventNo),
  };
}
