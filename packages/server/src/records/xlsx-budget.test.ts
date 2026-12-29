import { describe, expect, it } from "vitest";
import { RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES } from "@tcs/shared";
import { assertRecordsXlsxBudget, sumXlsxZipUncompressedBytes } from "./xlsx-budget.js";
import { buildSyntheticRecordsXlsxBuffer } from "./synthetic-xlsx.js";
import { parseRecordsFile } from "./workbook.js";
import { RecordWriteError } from "./errors.js";

describe("records xlsx budget", () => {
  it("allows a synthetic workbook within limits", async () => {
    const buffer = await buildSyntheticRecordsXlsxBuffer();
    expect(sumXlsxZipUncompressedBytes(buffer)).toBeLessThanOrEqual(
      RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES,
    );
    const parsed = await parseRecordsFile({
      fileName: "synthetic-national.xlsx",
      buffer,
    });
    expect(parsed.valid).toBe(true);
  });

  it("rejects a workbook whose central directory exceeds the uncompressed cap", () => {
    const buffer = Buffer.alloc(64);
    const eocdOffset = buffer.length - 22;
    buffer.writeUInt32LE(0x02014b50, 0);
    buffer.writeUInt32LE(RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES + 1, 24);
    buffer.writeUInt32LE(0x06054b50, eocdOffset);
    buffer.writeUInt16LE(1, eocdOffset + 10);
    buffer.writeUInt32LE(46, eocdOffset + 12);
    buffer.writeUInt32LE(0, eocdOffset + 16);

    const sum = sumXlsxZipUncompressedBytes(buffer);
    expect(sum).not.toBeNull();
    expect(sum!).toBeGreaterThan(RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES);
    expect(() => assertRecordsXlsxBudget(buffer, "oversized.xlsx")).toThrow(RecordWriteError);
  });

  it("rejects unreadable xlsx zip archives", () => {
    const buffer = Buffer.from("not-a-zip");
    expect(sumXlsxZipUncompressedBytes(buffer)).toBeNull();
    expect(() => assertRecordsXlsxBudget(buffer, "bad.xlsx")).toThrow(RecordWriteError);
  });
});
