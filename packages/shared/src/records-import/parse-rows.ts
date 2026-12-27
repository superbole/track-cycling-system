import { normalizeRecordCategory } from "./category.js";
import { RECORDS_BLOCK_HEADER } from "./constants.js";
import { parseRecordTime } from "./time.js";
import type { Parsed1500mRecord, RecordsImportRowError, RecordsParseResult } from "./types.js";
import type { ScoringGender } from "../scoring/types.js";

export type SheetRows = string[][];

function cell(row: string[] | undefined, index: number): string {
  return (row?.[index] ?? "").trim();
}

function isBlankRow(row: string[] | undefined): boolean {
  if (!row) {
    return true;
  }
  return row.every((value) => !String(value ?? "").trim());
}

function normaliseHeaderCell(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

function rowLooksLikeBlockTitle(firstCell: string): boolean {
  const trimmed = firstCell.trim();
  if (!trimmed) {
    return false;
  }
  return (
    trimmed.includes("1500m") ||
    trimmed.includes("Scratch") ||
    trimmed.startsWith("Men's ") ||
    trimmed.startsWith("Women's ")
  );
}

function normaliseTitle(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .replace(/\s+/g, " ");
}

function findBlockStart(rows: SheetRows, blockTitle: string): number | null {
  const titleNorm = normaliseTitle(blockTitle);
  for (let i = 0; i < rows.length; i += 1) {
    const first = cell(rows[i], 0);
    if (normaliseTitle(first) === titleNorm) {
      return i;
    }
  }
  return null;
}

function headerMatches(row: string[] | undefined): boolean {
  if (!row) {
    return false;
  }
  for (let i = 0; i < RECORDS_BLOCK_HEADER.length; i += 1) {
    if (normaliseHeaderCell(cell(row, i)) !== RECORDS_BLOCK_HEADER[i]) {
      return false;
    }
  }
  return true;
}

export function parse1500mBlockFromRows(args: {
  sheetName: string;
  rows: SheetRows;
  blockTitle: string;
  gender: ScoringGender;
}): RecordsParseResult {
  const { sheetName, rows, blockTitle, gender } = args;
  const errors: RecordsImportRowError[] = [];
  const records: Parsed1500mRecord[] = [];

  const titleIndex = findBlockStart(rows, blockTitle);
  if (titleIndex === null) {
    errors.push({
      sheet: sheetName,
      row: 0,
      column: "block",
      message: `Block not found: ${blockTitle}`,
    });
    return { valid: false, records, recordCategories: [], errors };
  }

  const headerRowIndex = titleIndex + 1;
  if (!headerMatches(rows[headerRowIndex])) {
    errors.push({
      sheet: sheetName,
      row: headerRowIndex + 1,
      column: "header",
      message: "Expected header Category, Time, Competitor, Province, Location, Date",
    });
    return { valid: false, records, recordCategories: [], errors };
  }

  for (let i = headerRowIndex + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (isBlankRow(row)) {
      break;
    }
    const categoryRaw = cell(row, 0);
    if (rowLooksLikeBlockTitle(categoryRaw)) {
      break;
    }
    const timeRaw = row?.[1];
    const timeParsed = parseRecordTime(timeRaw);
    if (timeParsed.kind === "empty") {
      continue;
    }
    if (timeParsed.kind === "error") {
      errors.push({
        sheet: sheetName,
        row: i + 1,
        column: "time",
        message: timeParsed.message,
      });
      continue;
    }
    if (!categoryRaw) {
      errors.push({
        sheet: sheetName,
        row: i + 1,
        column: "category",
        message: "Category is required when time is present",
      });
      continue;
    }
    records.push({
      gender,
      recordCategory: normalizeRecordCategory(categoryRaw),
      discipline: "1500m",
      timeMs: timeParsed.timeMs,
      holderName: cell(row, 2) || null,
      province: cell(row, 3) || null,
      location: cell(row, 4) || null,
      dateSet: cell(row, 5) || null,
    });
  }

  const categories = [...new Set(records.map((r) => r.recordCategory))].sort();
  return { valid: errors.length === 0, records, recordCategories: categories, errors };
}

export function mergeRecordsParseResults(parts: RecordsParseResult[]): RecordsParseResult {
  const records = parts.flatMap((p) => p.records);
  const errors = parts.flatMap((p) => p.errors);
  const categories = [...new Set(records.map((r) => r.recordCategory))].sort();
  return {
    valid: errors.length === 0 && records.length > 0,
    records,
    recordCategories: categories,
    errors,
  };
}
