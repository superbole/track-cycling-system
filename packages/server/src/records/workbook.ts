import {
  V1_RECORDS_IMPORT_TARGETS,
  mergeRecordsParseResults,
  parse1500mBlockFromRows,
  parseRecordsCsvSheet,
  type RecordsParseResult,
  type SheetRows,
} from "@tcs/shared";
import { readSheet, SheetNotFoundError } from "read-excel-file/node";
import { RecordWriteError } from "./errors.js";
import { assertRecordsSheetRowBudget, assertRecordsXlsxBudget } from "./xlsx-budget.js";

function rowsFromMatrix(matrix: unknown[][]): SheetRows {
  return matrix.map((row) =>
    row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))),
  );
}

export async function parseRecordsFile(args: {
  fileName: string;
  buffer: Buffer;
  csvSheetGender?: "M" | "W";
}): Promise<RecordsParseResult> {
  const lower = args.fileName.toLowerCase();
  if (lower.endsWith(".csv")) {
    if (!args.csvSheetGender) {
      return {
        valid: false,
        records: [],
        recordCategories: [],
        errors: [
          {
            sheet: args.fileName,
            row: 0,
            column: "sheetGender",
            message: "CSV import requires sheetGender (M or W)",
          },
        ],
      };
    }
    const target = V1_RECORDS_IMPORT_TARGETS.find((t) => t.gender === args.csvSheetGender);
    if (!target) {
      return {
        valid: false,
        records: [],
        recordCategories: [],
        errors: [
          {
            sheet: args.fileName,
            row: 0,
            column: "sheetGender",
            message: "Invalid sheetGender",
          },
        ],
      };
    }
    const csvText = args.buffer.toString("utf8");
    return parseRecordsCsvSheet({
      sheetName: target.sheetName,
      csvText,
      blockTitle: target.blockTitle,
      gender: target.gender,
    });
  }

  if (!lower.endsWith(".xlsx")) {
    return {
      valid: false,
      records: [],
      recordCategories: [],
      errors: [
        {
          sheet: args.fileName,
          row: 0,
          column: "fileName",
          message: "Only .xlsx and .csv files are supported",
        },
      ],
    };
  }

  assertRecordsXlsxBudget(args.buffer, args.fileName);

  const parts: RecordsParseResult[] = [];
  for (const target of V1_RECORDS_IMPORT_TARGETS) {
    let matrix: unknown[][];
    try {
      matrix = (await readSheet(args.buffer, target.sheetName)) as unknown[][];
    } catch (error) {
      if (error instanceof RecordWriteError) {
        throw error;
      }
      parts.push({
        valid: false,
        records: [],
        recordCategories: [],
        errors: [
          {
            sheet: target.sheetName,
            row: 0,
            column: "sheet",
            message:
              error instanceof SheetNotFoundError
                ? `Sheet not found: ${target.sheetName}`
                : `Could not read sheet ${target.sheetName}: ${
                    error instanceof Error ? error.message : "unreadable sheet"
                  }`,
          },
        ],
      });
      continue;
    }
    assertRecordsSheetRowBudget(matrix.length, target.sheetName);
    parts.push(
      parse1500mBlockFromRows({
        sheetName: target.sheetName,
        rows: rowsFromMatrix(matrix),
        blockTitle: target.blockTitle,
        gender: target.gender,
      }),
    );
  }
  return mergeRecordsParseResults(parts);
}
