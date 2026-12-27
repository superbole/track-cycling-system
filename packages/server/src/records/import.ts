import {
  RECORDS_IMPORT_MAX_FILE_BYTES,
  type RecordScope,
  type RecordsImportCommitResponse,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { RecordWriteError } from "./errors.js";
import { parseRecordsFile } from "./workbook.js";
import {
  findLockedImportConflicts,
  replaceMeetingRecordsImport,
  type LockedConflict,
} from "./store.js";

export type RecordsImportValidation = {
  valid: boolean;
  recordCount: number;
  recordCategories: string[];
  errors: import("@tcs/shared").RecordsImportRowError[];
  lockedConflicts: LockedConflict[];
};

function decodeImportFile(fileBase64: string): Buffer {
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
): Promise<RecordsImportValidation> {
  const sheetGender = args.csvSheetGender ?? args.sheetGender;
  const buffer = decodeImportFile(args.fileBase64);
  const parsed = await parseRecordsFile({
    fileName: args.fileName,
    buffer,
    ...(sheetGender === undefined ? {} : { csvSheetGender: sheetGender }),
  });
  const lockedConflicts =
    parsed.valid && parsed.records.length > 0
      ? findLockedImportConflicts(
          db,
          args.meetingId,
          args.scope,
          args.province,
          parsed.records,
        )
      : [];
  const valid = parsed.valid && lockedConflicts.length === 0 && parsed.records.length > 0;
  return {
    valid,
    recordCount: parsed.records.length,
    recordCategories: parsed.recordCategories,
    errors: parsed.errors,
    lockedConflicts,
  };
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