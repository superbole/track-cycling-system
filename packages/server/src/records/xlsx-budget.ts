import { RECORDS_XLSX_MAX_SHEET_ROWS, RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES } from "@tcs/shared";
import { RecordWriteError } from "./errors.js";

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_SIGNATURE = 0x02014b50;

/**
 * Sum uncompressed sizes from a ZIP central directory without inflating entries.
 * Returns null when the central directory cannot be read (reject the upload).
 */
export function sumXlsxZipUncompressedBytes(buffer: Buffer): number | null {
  if (buffer.length < 22) {
    return null;
  }
  let eocdOffset = -1;
  const searchStart = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= searchStart; i -= 1) {
    if (buffer.readUInt32LE(i) === ZIP_EOCD_SIGNATURE) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return null;
  }
  const centralOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  if (centralOffset + 46 > buffer.length) {
    return null;
  }
  let total = 0;
  let cursor = centralOffset;
  for (let entry = 0; entry < entryCount; entry += 1) {
    if (cursor + 46 > buffer.length) {
      return null;
    }
    if (buffer.readUInt32LE(cursor) !== ZIP_CENTRAL_SIGNATURE) {
      return null;
    }
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    total += uncompressedSize > 0 ? uncompressedSize : compressedSize;
    cursor += 46 + fileNameLength + extraLength + commentLength;
    if (total > RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES) {
      return total;
    }
  }
  return total;
}

export function assertRecordsXlsxBudget(buffer: Buffer, fileName: string): void {
  if (!fileName.toLowerCase().endsWith(".xlsx")) {
    return;
  }
  const uncompressed = sumXlsxZipUncompressedBytes(buffer);
  if (uncompressed === null) {
    throw new RecordWriteError(
      "records_invalid",
      400,
      "Workbook is not a readable .xlsx ZIP archive",
    );
  }
  if (uncompressed > RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES) {
    throw new RecordWriteError(
      "records_file_too_large",
      413,
      `Workbook exceeds ${RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES} bytes uncompressed`,
    );
  }
}

export function assertRecordsSheetRowBudget(rowCount: number, sheetName: string): void {
  if (rowCount > RECORDS_XLSX_MAX_SHEET_ROWS) {
    throw new RecordWriteError(
      "records_file_too_large",
      413,
      `Sheet ${sheetName} exceeds ${RECORDS_XLSX_MAX_SHEET_ROWS} rows`,
    );
  }
}
