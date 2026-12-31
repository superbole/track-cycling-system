import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECORDS_SHEET_MEN, RECORDS_SHEET_WOMEN } from "@tcs/shared";
import writeExcelFile from "write-excel-file/node";
import { buildSyntheticRecordsXlsxBuffer } from "./synthetic-xlsx.js";

const readSheetOverride = vi.hoisted(() => ({
  failFor: null as string | null,
}));

vi.mock("read-excel-file/node", async (importOriginal) => {
  const actual = await importOriginal<typeof import("read-excel-file/node")>();
  return {
    ...actual,
    readSheet: (input: Buffer, sheet: string) => {
      if (readSheetOverride.failFor === sheet) {
        return Promise.reject(new Error("Unexpected end of XML"));
      }
      return actual.readSheet(input, sheet);
    },
  };
});

import { parseRecordsFile } from "./workbook.js";

describe("parseRecordsFile xlsx sheet errors", () => {
  beforeEach(() => {
    readSheetOverride.failFor = null;
  });

  it("reports a missing required sheet as not found", async () => {
    const buffer = await writeExcelFile([
      { data: [[{ value: "x" }]], sheet: RECORDS_SHEET_MEN },
    ]).toBuffer();
    const parsed = await parseRecordsFile({
      fileName: "missing-women.xlsx",
      buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer),
    });
    expect(parsed.valid).toBe(false);
    const sheetError = parsed.errors.find((e) => e.column === "sheet");
    expect(sheetError?.sheet).toBe(RECORDS_SHEET_WOMEN);
    expect(sheetError?.message).toBe(`Sheet not found: ${RECORDS_SHEET_WOMEN}`);
  });

  it("reports an unreadable sheet without saying it was not found", async () => {
    readSheetOverride.failFor = RECORDS_SHEET_WOMEN;
    const parsed = await parseRecordsFile({
      fileName: "corrupt-women.xlsx",
      buffer: await buildSyntheticRecordsXlsxBuffer(),
    });
    expect(parsed.valid).toBe(false);
    const sheetError = parsed.errors.find((e) => e.column === "sheet");
    expect(sheetError?.sheet).toBe(RECORDS_SHEET_WOMEN);
    expect(sheetError?.message).toContain(`Could not read sheet ${RECORDS_SHEET_WOMEN}`);
    expect(sheetError?.message).not.toContain("not found");
  });

  it("reports a genuinely corrupt .xlsx as unreadable, not as not found", async () => {
    const full = await buildSyntheticRecordsXlsxBuffer();
    // Keep the zip central directory (end of file) intact so the upload budget
    // guard accepts the archive, but overwrite entry data so the sheet XML
    // cannot be inflated or parsed.
    const corrupt = Buffer.from(full);
    corrupt.fill(0xff, 40, Math.floor(corrupt.length * 0.6));
    const parsed = await parseRecordsFile({
      fileName: "corrupt.xlsx",
      buffer: corrupt,
    });
    expect(parsed.valid).toBe(false);
    const sheetErrors = parsed.errors.filter((e) => e.column === "sheet");
    expect(sheetErrors.length).toBeGreaterThan(0);
    for (const sheetError of sheetErrors) {
      expect(sheetError.message).toMatch(/^Could not read sheet /);
      // The library's own reason may mention a missing zip part ("File not
      // found: ..."), which is not the sheet-missing report.
      expect(sheetError.message).not.toContain("Sheet not found");
    }
  });
});
