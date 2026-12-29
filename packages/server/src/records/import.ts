import {
  RECORDS_IMPORT_MAX_FILE_BYTES,
  type RecordScope,
  type RecordsImportCommitResponse,
  type RecordsParseResult,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { RecordWriteError } from "./errors.js";
import { parseRecordsFile } from "./workbook.js";
import {
  findLockedImportConflicts,
  findLockedImportUnchanged,
  replaceMeetingRecordsImport,
  type LockedConflict,
  type LockedUnchanged,
} from "./store.js";

export type RecordsImportValidation = {
  valid: boolean;
  recordCount: number;
  recordCategories: string[];
  errors: import("@tcs/shared").RecordsImportRowError[];
  lockedConflicts: LockedConflict[];
  lockedUnchanged: LockedUnchanged[];
};

export function decodeRecordsImportFile(fileBase64: string): Buffer {
  let buffer: Buffer;
  try {
    buffer = Buffer.from(fileBase64, "base64");
  } catch {
    throw new RecordWriteError("records_invalid", 400, "fileBase64 is not valid base64");
  }
  if (buffer.length > RECORDS_IMPORT_MAX_FILE_BYTES) {
    throw new RecordWriteError(
      "records_file_too_large",
      413,
      `File exceeds ${RECORDS_IMPORT_MAX_FILE_BYTES} bytes`,
    );
  }
  if (buffer.length === 0) {
    throw new RecordWriteError("records_invalid", 400, "File is empty");
  }
  return buffer;
}

export function buildRecordsImportValidation(
  db: SqliteDatabase,
  args: {
    meetingId: string;
    scope: RecordScope;
    province: string | null;
  },
  parsed: RecordsParseResult,
): RecordsImportValidation {
  const lockedConflicts =
    parsed.valid && parsed.records.length > 0
      ? findLockedImportConflicts(db, args.meetingId, args.scope, args.province, parsed.records)
      : [];
  const lockedUnchanged =
    parsed.valid && parsed.records.length > 0
      ? findLockedImportUnchanged(db, args.meetingId, args.scope, args.province, parsed.records)
      : [];
  const valid = parsed.valid && lockedConflicts.length === 0 && parsed.records.length > 0;
  return {
    valid,
    recordCount: parsed.records.length,
    recordCategories: parsed.recordCategories,
    errors: parsed.errors,
    lockedConflicts,
    lockedUnchanged,
  };
}

export async function parseRecordsImportFile(args: {
  fileName: string;
  fileBase64: string;
  csvSheetGender?: "M" | "W";
  sheetGender?: "M" | "W";
}): Promise<{ buffer: Buffer; parsed: RecordsParseResult }> {
  const sheetGender = args.csvSheetGender ?? args.sheetGender;
  const buffer = decodeRecordsImportFile(args.fileBase64);
  const parseArgs: Parameters<typeof parseRecordsFile>[0] = {
    fileName: args.fileName,
    buffer,
  };
  if (sheetGender !== undefined) {
    parseArgs.csvSheetGender = sheetGender;
  }
  const parsed = await parseRecordsFile(parseArgs);
  return { buffer, parsed };
}

export async function validateRecordsImport(
  db: SqliteDatabase,
  args: {
    meetingId: string;
    fileName: string;
    fileBase64: string;
    scope: RecordScope;
    province: string | null;
    csvSheetGender?: "M" | "W";
    sheetGender?: "M" | "W";
  },
  options: { parsed?: RecordsParseResult } = {},
): Promise<RecordsImportValidation> {
  let parsed = options.parsed;
  if (!parsed) {
    const fileArgs: Parameters<typeof parseRecordsImportFile>[0] = {
      fileName: args.fileName,
      fileBase64: args.fileBase64,
    };
    const sheetGender = args.csvSheetGender ?? args.sheetGender;
    if (sheetGender !== undefined) {
      fileArgs.csvSheetGender = sheetGender;
    }
    parsed = (await parseRecordsImportFile(fileArgs)).parsed;
  }
  return buildRecordsImportValidation(
    db,
    { meetingId: args.meetingId, scope: args.scope, province: args.province },
    parsed,
  );
}

export function commitParsedRecordsImport(
  db: SqliteDatabase,
  args: {
    meetingId: string;
    fileName: string;
    scope: RecordScope;
    province: string | null;
    records: import("@tcs/shared").Parsed1500mRecord[];
  },
): RecordsImportCommitResponse {
  const { importedCount, replacedCount } = replaceMeetingRecordsImport({
    db,
    meetingId: args.meetingId,
    scope: args.scope,
    province: args.province,
    sourceFile: args.fileName,
    records: args.records,
  });

  return { dryRun: false, importedCount, replacedCount };
}
