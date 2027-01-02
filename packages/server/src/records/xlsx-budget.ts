import { crc32, inflateRawSync } from "node:zlib";
import { RECORDS_XLSX_MAX_SHEET_ROWS, RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES } from "@tcs/shared";
import { RecordWriteError } from "./errors.js";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
/** A workbook has a few dozen parts; this only stops an archive made of endless empty ones. */
const MAX_PARTS = 2_000;

export type UnpackedXlsx =
  { kind: "ok"; buffer: Buffer } | { kind: "too_large" } | { kind: "unreadable" };

type Part = { name: Buffer; data: Buffer };

function findEndRecord(buffer: Buffer): number {
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_557); i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      return i;
    }
  }
  return -1;
}

/** Plain ZIP of uncompressed parts, with sizes that are known to be true. */
function packStored(parts: Part[]): Buffer {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of parts) {
    // Shared by both headers: version, flags (UTF-8 names), method 0, time, date, CRC, sizes.
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0x0800, 2);
    fields.writeUInt16LE(0x21, 8);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(data.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(name.length, 22);

    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL_SIGNATURE, 0);
    files.push(local, fields, name, data);

    const central = Buffer.alloc(6);
    central.writeUInt32LE(CENTRAL_SIGNATURE, 0);
    central.writeUInt16LE(20, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(central, fields, tail, name);
    offset += 30 + name.length + data.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD_SIGNATURE, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, end]);
}

function readParts(buffer: Buffer, maxBytes: number): Part[] | "too_large" | "unreadable" {
  const end = findEndRecord(buffer);
  if (end < 0) {
    return "unreadable";
  }
  const count = buffer.readUInt16LE(end + 10);
  if (count === 0 || count > MAX_PARTS) {
    return "unreadable";
  }
  const parts: Part[] = [];
  let cursor = buffer.readUInt32LE(end + 16);
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
      return "unreadable";
    }
    const encrypted = (buffer.readUInt16LE(cursor + 8) & 1) === 1;
    const method = buffer.readUInt16LE(cursor + 10);
    const packedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extras = buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
    const local = buffer.readUInt32LE(cursor + 42);
    // An honest oversized file is refused here, before any work.
    if (total + buffer.readUInt32LE(cursor + 24) > maxBytes) {
      return "too_large";
    }
    if (encrypted || buffer.readUInt32LE(local) !== LOCAL_SIGNATURE) {
      return "unreadable";
    }
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const packed = buffer.subarray(start, start + packedSize);
    if (packed.length !== packedSize || (method !== 0 && method !== 8)) {
      return "unreadable";
    }
    let data = packed;
    if (method === 8) {
      try {
        // zlib stops as soon as the output passes the limit, whatever the headers claim.
        data = inflateRawSync(packed, { maxOutputLength: Math.max(1, maxBytes - total) });
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE"
          ? "too_large"
          : "unreadable";
      }
    }
    total += data.length;
    if (total > maxBytes) {
      return "too_large";
    }
    parts.push({ name: buffer.subarray(cursor + 46, cursor + 46 + nameLength), data });
    cursor += 46 + nameLength + extras;
  }
  return parts;
}

/**
 * Unpack an `.xlsx` with a hard limit on the bytes that really come out, and return the same
 * parts as a plain ZIP. Parse only the returned buffer: the sizes an upload declares can be
 * false, and its two sets of headers can disagree, so a parser could otherwise unpack data that
 * was never counted here.
 */
export function unpackXlsx(buffer: Buffer, maxBytes: number): UnpackedXlsx {
  let parts: ReturnType<typeof readParts>;
  try {
    parts = readParts(buffer, maxBytes);
  } catch (error) {
    // Offsets that point outside the file.
    if (error instanceof RangeError) {
      return { kind: "unreadable" };
    }
    throw error;
  }
  return typeof parts === "string" ? { kind: parts } : { kind: "ok", buffer: packStored(parts) };
}

/** The records workbook, unpacked within its limit, or a 400/413 error. */
export function unpackRecordsXlsx(buffer: Buffer): Buffer {
  const unpacked = unpackXlsx(buffer, RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES);
  if (unpacked.kind === "unreadable") {
    throw new RecordWriteError(
      "records_invalid",
      400,
      "Workbook is not a readable .xlsx ZIP archive",
    );
  }
  if (unpacked.kind === "too_large") {
    throw new RecordWriteError(
      "records_file_too_large",
      413,
      `Workbook exceeds ${RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES} bytes uncompressed`,
    );
  }
  return unpacked.buffer;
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
