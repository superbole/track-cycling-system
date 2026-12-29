import { isU23CategoryId, type CategoryResponse } from "../contracts/categories.js";
import {
  CsaIdSchema,
  DisciplineSchema,
  RaceNumberSchema,
  type CreateEntryInput,
  type EntryDiscipline,
  type EntryRiderGender,
} from "../contracts/entries.js";
import { ENTRIES_IMPORT_MAX_ROWS } from "../contracts/entries-import.js";
import { ENTRIES_CSV_COLUMNS, ENTRIES_CSV_HEADER, type EntriesCsvColumn } from "./constants.js";
import { parseCsvRows } from "./rfc4180.js";

export type EntriesCsvRowError = {
  row: number;
  column: string;
  message: string;
};

export type EntriesCsvParseResult = {
  valid: boolean;
  rowCount: number;
  errors: EntriesCsvRowError[];
  /** Sheet row numbers (1-based, header is row 1) aligned with `rows`. */
  rowNumbers: number[];
  rows: CreateEntryInput[];
};

const NATIONAL_ID_LIKE = /^\d{13}$/;

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeCategoryLabel(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^under\s+/i, "u")
    .replace(/\bu\/(\d+)/gi, "u$1");
}

function resolveCategoryId(
  label: string,
  gender: EntryRiderGender,
  categories: readonly CategoryResponse[],
): string | undefined {
  const normalized = normalizeCategoryLabel(label);
  for (const category of categories) {
    if (category.gender !== gender) {
      continue;
    }
    if (normalizeCategoryLabel(category.name) === normalized) {
      return category.id;
    }
  }
  return undefined;
}

function parseGender(raw: string): { gender?: EntryRiderGender; error?: string } {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (trimmed === "M" || lower === "men" || lower === "man") {
    return { gender: "M" };
  }
  if (trimmed === "W" || lower === "women" || lower === "woman") {
    return { gender: "W" };
  }
  if (trimmed === "X" || lower === "open" || lower === "mixed") {
    return { error: "Gender X (Open/mixed) is not accepted for entries; use M or W" };
  }
  return { error: "Gender must be M, W, Men or Women" };
}

function parseEventsColumn(raw: string): { events?: EntryDiscipline[]; error?: string } {
  const parts = raw
    .split(/[|;]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return { error: "At least one event discipline is required" };
  }
  const events: EntryDiscipline[] = [];
  for (const part of parts) {
    const parsed = DisciplineSchema.safeParse(part.toLowerCase());
    if (!parsed.success) {
      return { error: `Unknown discipline "${part}"` };
    }
    if (!events.includes(parsed.data)) {
      events.push(parsed.data);
    }
  }
  return { events };
}

function rejectNationalIdLike(value: string, column: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed && NATIONAL_ID_LIKE.test(trimmed)) {
    return `National ID numbers are never imported (${column})`;
  }
  return undefined;
}

function pushError(
  errors: EntriesCsvRowError[],
  row: number,
  column: EntriesCsvColumn | "header" | string,
  message: string,
): void {
  errors.push({ row, column, message });
}

export type ParseEntriesCsvOptions = {
  categories: readonly CategoryResponse[];
  meetingLevel: "national" | "provincial";
  existingRaceNumbers?: ReadonlySet<string>;
};

/**
 * Parse and validate an entries CSV (SPEC.md 7.1). Does not touch the database.
 */
export function parseEntriesCsv(
  text: string,
  options: ParseEntriesCsvOptions,
): EntriesCsvParseResult {
  const errors: EntriesCsvRowError[] = [];
  const rows: CreateEntryInput[] = [];
  const rowNumbers: number[] = [];
  const seenRaceNumbers = new Set<string>();
  const seenCsaIds = new Set<string>();

  let rawRows: string[][];
  try {
    rawRows = parseCsvRows(stripBom(text));
  } catch {
    pushError(errors, 1, "header", "CSV is not valid RFC 4180");
    return { valid: false, rowCount: 0, errors, rowNumbers: [], rows: [] };
  }

  if (rawRows.length === 0) {
    pushError(errors, 1, "header", `Missing header row; expected exactly: ${ENTRIES_CSV_HEADER}`);
    return { valid: false, rowCount: 0, errors, rowNumbers: [], rows: [] };
  }

  const headerCells = rawRows[0]!.map((cell) => cell.trim());
  if (headerCells.join(",") !== ENTRIES_CSV_HEADER) {
    pushError(errors, 1, "header", `Header must be exactly: ${ENTRIES_CSV_HEADER}`);
    return { valid: false, rowCount: 0, errors, rowNumbers: [], rows: [] };
  }

  const dataRows = rawRows.slice(1);
  let rowCount = 0;
  let nonEmptyRows = 0;
  for (const cells of dataRows) {
    if (!cells.every((cell) => cell.trim() === "")) {
      nonEmptyRows += 1;
    }
  }
  if (nonEmptyRows > ENTRIES_IMPORT_MAX_ROWS) {
    pushError(errors, 1, "row", `CSV has too many rows (maximum ${ENTRIES_IMPORT_MAX_ROWS})`);
    return { valid: false, rowCount: nonEmptyRows, errors, rowNumbers: [], rows: [] };
  }

  for (let index = 0; index < dataRows.length; index += 1) {
    const cells = dataRows[index]!;
    const rowNumber = index + 2; // 1-based sheet row; row 1 is header

    if (cells.every((cell) => cell.trim() === "")) {
      continue;
    }

    rowCount += 1;

    if (cells.length !== ENTRIES_CSV_COLUMNS.length) {
      pushError(
        errors,
        rowNumber,
        "row",
        `Expected ${ENTRIES_CSV_COLUMNS.length} columns, got ${cells.length}`,
      );
      continue;
    }

    const record = Object.fromEntries(
      ENTRIES_CSV_COLUMNS.map((column, colIndex) => [column, cells[colIndex] ?? ""]),
    ) as Record<EntriesCsvColumn, string>;

    for (const column of [
      "first_name",
      "last_name",
      "province_or_club",
      "csa_id",
      "events",
    ] as const) {
      const nationalIdError = rejectNationalIdLike(record[column], column);
      if (nationalIdError) {
        pushError(errors, rowNumber, column, nationalIdError);
      }
    }

    const raceParsed = RaceNumberSchema.safeParse(record.race_number.trim());
    if (!raceParsed.success) {
      pushError(
        errors,
        rowNumber,
        "race_number",
        raceParsed.error.issues[0]?.message ?? "Invalid race number",
      );
    } else if (seenRaceNumbers.has(raceParsed.data)) {
      pushError(errors, rowNumber, "race_number", "Duplicate race number in this file");
    } else if (options.existingRaceNumbers?.has(raceParsed.data)) {
      pushError(errors, rowNumber, "race_number", "Race number is already used in this meeting");
    } else {
      seenRaceNumbers.add(raceParsed.data);
    }

    const firstName = record.first_name.trim();
    if (!firstName) {
      pushError(errors, rowNumber, "first_name", "First name is required");
    }
    const lastName = record.last_name.trim();
    if (!lastName) {
      pushError(errors, rowNumber, "last_name", "Last name is required");
    }

    const genderResult = parseGender(record.gender);
    if (genderResult.error) {
      pushError(errors, rowNumber, "gender", genderResult.error);
    }

    let categoryId: string | undefined;
    if (genderResult.gender) {
      categoryId = resolveCategoryId(record.category, genderResult.gender, options.categories);
      if (!categoryId) {
        pushError(errors, rowNumber, "category", "Unknown category");
      } else if (
        options.meetingLevel === "provincial" &&
        (isU23CategoryId(categoryId) ||
          options.categories.find((item) => item.id === categoryId)?.isSubClassification)
      ) {
        pushError(errors, rowNumber, "category", "U23 is a national-level-only sub-classification");
      }
    }

    let csaId: string | null = null;
    const csaRaw = record.csa_id.trim();
    if (csaRaw) {
      const csaParsed = CsaIdSchema.safeParse(csaRaw);
      if (!csaParsed.success) {
        pushError(
          errors,
          rowNumber,
          "csa_id",
          csaParsed.error.issues[0]?.message ?? "Invalid CSA ID",
        );
      } else {
        csaId = csaParsed.data;
        if (seenCsaIds.has(csaId)) {
          pushError(errors, rowNumber, "csa_id", "Duplicate CSA ID in this file");
        } else {
          seenCsaIds.add(csaId);
        }
      }
    }

    const eventsResult = parseEventsColumn(record.events);
    if (eventsResult.error) {
      pushError(errors, rowNumber, "events", eventsResult.error);
    }

    const rowHasErrors = errors.some((error) => error.row === rowNumber);
    if (
      rowHasErrors ||
      !raceParsed.success ||
      !genderResult.gender ||
      !categoryId ||
      !eventsResult.events ||
      !firstName ||
      !lastName
    ) {
      continue;
    }

    rows.push({
      raceNumber: raceParsed.data,
      firstName,
      lastName,
      gender: genderResult.gender,
      categoryId,
      provinceOrClub: record.province_or_club.trim(),
      csaId,
      events: eventsResult.events,
    });
    rowNumbers.push(rowNumber);
  }

  return {
    valid: errors.length === 0,
    rowCount,
    errors,
    rowNumbers,
    rows,
  };
}
