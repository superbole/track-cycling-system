import { parse1500mBlockFromRows, type SheetRows } from "./parse-rows.js";
import type { RecordsParseResult } from "./types.js";
import type { ScoringGender } from "../scoring/types.js";

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current);
  return cells;
}

export function csvTextToSheetRows(csvText: string): SheetRows {
  const lines = csvText.replace(/^\uFEFF/, "").split(/\r?\n/);
  return lines.map((line) => parseCsvLine(line));
}

/** Parse one sheet exported as CSV (same block layout as the workbook). */
export function parseRecordsCsvSheet(args: {
  sheetName: string;
  csvText: string;
  blockTitle: string;
  gender: ScoringGender;
}): RecordsParseResult {
  const rows = csvTextToSheetRows(args.csvText);
  return parse1500mBlockFromRows({
    sheetName: args.sheetName,
    rows,
    blockTitle: args.blockTitle,
    gender: args.gender,
  });
}
