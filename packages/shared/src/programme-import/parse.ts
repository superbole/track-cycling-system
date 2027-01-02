import type { CategoryResponse } from "../contracts/categories.js";
import { DISCIPLINES, type EntryDiscipline } from "../contracts/entries.js";
import {
  PROGRAMME_IMPORT_MAX_ROWS,
  type ProgrammeImportPreviewRace,
  type ProgrammeImportRowError,
} from "../contracts/programme-import.js";
import type { CreateRaceInput, RaceDistanceUnit } from "../contracts/races.js";
import { resolveDistanceFields, validateRiddenDistanceM } from "../programme/distance.js";

/** Canonical header (SPEC.md 7.3). Required: all but `group_name`, `sprint_interval` and `day`. */
export const PROGRAMME_IMPORT_HEADER = [
  "event_no",
  "discipline",
  "group_name",
  "categories",
  "distance",
  "unit",
  "sprint_interval",
  "day",
] as const;

const REQUIRED_COLUMNS = ["event_no", "discipline", "categories", "distance", "unit"] as const;

export const PROGRAMME_IMPORT_SAMPLE_CSV = [
  PROGRAMME_IMPORT_HEADER.join(","),
  "1,scratch,,Elite Men,10,km,,1",
  "2,points,,Elite Women,20,km,,1",
  "3,points,Juniors combined,Junior Men; Junior Women,40,laps,8,1",
  "4,1500m,,Elite Men,1500,m,,1",
  "",
].join("\n");

export type ProgrammeImportParseOptions = {
  /** Categories valid for the meeting level. */
  categories: readonly CategoryResponse[];
  trackLengthM: number;
  /** Number of days in the meeting; `day` may not be higher. */
  dayCount: number;
  /** Event numbers already in the programme. */
  existingEventNos: ReadonlySet<number>;
  maxRows?: number;
};

export type ProgrammeImportParseResult = {
  valid: boolean;
  rowCount: number;
  errors: ProgrammeImportRowError[];
  races: ProgrammeImportPreviewRace[];
  /** Aligned with `races`; ready for `createRace`. */
  inputs: CreateRaceInput[];
};

function normalizeLabel(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^under\s+/i, "u")
    .replace(/\bu\/(\d+)/gi, "u$1");
}

function normalizeHeader(cell: string): string {
  return cell
    .replace(/^\u{FEFF}/u, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

const DISCIPLINE_ALIASES: Record<string, EntryDiscipline> = {
  points: "points",
  "points race": "points",
  scratch: "scratch",
  "scratch race": "scratch",
  "1500m": "1500m",
  "1500 m": "1500m",
  "1500m rolling start": "1500m",
};

function parseDiscipline(raw: string): EntryDiscipline | undefined {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const alias = DISCIPLINE_ALIASES[key];
  if (alias) {
    return alias;
  }
  return DISCIPLINES.find((d) => d === key);
}

function parsePositiveInt(raw: string): number | undefined {
  if (!/^\d+$/.test(raw.trim())) {
    return undefined;
  }
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function parsePositiveNumber(raw: string): number | undefined {
  let text = raw.trim();
  // Thousands separators written as text: "1,500", "1 500", "12,500.5".
  if (/^\d{1,3}([,\s\u00a0\u202f]\d{3})+(\.\d+)?$/.test(text)) {
    text = text.replace(/[,\s\u00a0\u202f]/g, "");
  } else {
    // Otherwise a single comma is a decimal comma ("1,5" = 1.5).
    text = text.replace(",", ".");
  }
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return undefined;
  }
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function resolveCategory(
  label: string,
  categories: readonly CategoryResponse[],
): CategoryResponse | undefined {
  const lowered = label.trim().toLowerCase();
  const byId = categories.find((c) => c.id === lowered);
  if (byId) {
    return byId;
  }
  const normalized = normalizeLabel(label);
  return categories.find((c) => normalizeLabel(c.name) === normalized);
}

/**
 * Shared group-name rule (issue #293): one category keeps its name ("Elite Men");
 * several categories that end in the same word merge ("Elite & U23 Men"); any other
 * combination joins the names with " / ". Used by the programme form and the importer.
 */
export function generateRaceGroupName(categoryNames: readonly string[]): string {
  const names = categoryNames.map((name) => name.trim()).filter((name) => name !== "");
  if (names.length <= 1) {
    return names[0] ?? "";
  }
  const parts = names.map(splitLastWord);
  const lastWords = parts.map((p) => p.last.toLowerCase());
  const sharedSuffix = lastWords.every((word) => word === lastWords[0]);
  const allMultiWord = parts.every((p) => p.stem !== "");
  if (sharedSuffix && allMultiWord) {
    const stems = parts.map((p) => p.stem);
    return `${stems.join(" & ")} ${parts[0]!.last}`;
  }
  return names.join(" / ");
}

/**
 * Split a trimmed name into everything before its last word and the last word,
 * using a single linear scan (no backtracking regex on user-supplied text).
 * `stem` is "" when the name is a single word.
 */
function splitLastWord(name: string): { stem: string; last: string } {
  let end = name.length;
  let i = end - 1;
  while (i >= 0 && !isWhitespace(name.charCodeAt(i))) {
    i -= 1;
  }
  const last = name.slice(i + 1, end);
  end = i + 1;
  while (end > 0 && isWhitespace(name.charCodeAt(end - 1))) {
    end -= 1;
  }
  return { stem: name.slice(0, end), last };
}

function isWhitespace(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13) || code === 160 || code === 0xfeff;
}

/**
 * Validate a programme sheet (already split into string cells; CSV and `.xlsx`
 * share this path). Collects every row/column error before reporting.
 */
export function parseProgrammeRows(
  rows: readonly (readonly string[])[],
  options: ProgrammeImportParseOptions,
): ProgrammeImportParseResult {
  const errors: ProgrammeImportRowError[] = [];
  const races: ProgrammeImportPreviewRace[] = [];
  const inputs: CreateRaceInput[] = [];
  const fail = (): ProgrammeImportParseResult => ({
    valid: false,
    rowCount: 0,
    errors,
    races: [],
    inputs: [],
  });

  if (rows.length === 0) {
    errors.push({ row: 0, column: "file", message: "File is empty" });
    return fail();
  }

  const header = rows[0]!.map(normalizeHeader);
  const index = new Map<string, number>();
  header.forEach((name, i) => {
    if (name && !index.has(name)) {
      index.set(name, i);
    }
  });
  for (const column of REQUIRED_COLUMNS) {
    if (!index.has(column)) {
      errors.push({ row: 1, column, message: `Missing required column "${column}"` });
    }
  }
  if (errors.length > 0) {
    return fail();
  }

  const cell = (row: readonly string[], column: string): string => {
    const i = index.get(column);
    return i === undefined ? "" : (row[i] ?? "").trim();
  };

  const dataRows: { sheetRow: number; cells: readonly string[] }[] = [];
  rows.slice(1).forEach((cells, offset) => {
    if (cells.every((value) => value.trim() === "")) {
      return;
    }
    dataRows.push({ sheetRow: offset + 2, cells });
  });

  const maxRows = options.maxRows ?? PROGRAMME_IMPORT_MAX_ROWS;
  if (dataRows.length > maxRows) {
    errors.push({
      row: 0,
      column: "file",
      message: `File has ${dataRows.length} races; the limit is ${maxRows} per import`,
    });
    return fail();
  }
  if (dataRows.length === 0) {
    errors.push({ row: 0, column: "file", message: "File has no races" });
    return fail();
  }

  const seenEventNos = new Map<number, number>();

  for (const { sheetRow, cells } of dataRows) {
    const rowErrors: ProgrammeImportRowError[] = [];
    const bad = (column: string, message: string) =>
      rowErrors.push({ row: sheetRow, column, message });

    const eventNo = parsePositiveInt(cell(cells, "event_no"));
    if (eventNo === undefined) {
      bad("event_no", "Event number must be a positive whole number");
    } else {
      const firstRow = seenEventNos.get(eventNo);
      if (firstRow !== undefined) {
        bad("event_no", `Duplicate event number ${eventNo} (also on row ${firstRow})`);
      } else {
        seenEventNos.set(eventNo, sheetRow);
        if (options.existingEventNos.has(eventNo)) {
          bad("event_no", `Event number ${eventNo} is already in the programme`);
        }
      }
    }

    const discipline = parseDiscipline(cell(cells, "discipline"));
    if (!discipline) {
      bad("discipline", "Discipline must be points, scratch or 1500m");
    }

    const categoryLabels = cell(cells, "categories")
      .split(/[;|,]/)
      .map((label) => label.trim())
      .filter((label) => label.length > 0);
    const resolved: CategoryResponse[] = [];
    if (categoryLabels.length === 0) {
      bad("categories", "At least one category is required");
    }
    for (const label of categoryLabels) {
      const category = resolveCategory(label, options.categories);
      if (!category) {
        bad("categories", `Unknown category "${label}" for this meeting`);
      } else if (resolved.some((r) => r.id === category.id)) {
        bad("categories", `Category "${category.name}" is listed twice`);
      } else {
        resolved.push(category);
      }
    }

    const distanceValue = parsePositiveNumber(cell(cells, "distance"));
    if (distanceValue === undefined) {
      const rawDistance = cell(cells, "distance");
      bad(
        "distance",
        /[a-z]/i.test(rawDistance)
          ? `Distance "${rawDistance}" must be a number only; put the unit in the unit column`
          : "Distance must be a number greater than zero",
      );
    }

    const unitRaw = cell(cells, "unit").toLowerCase();
    const unit: RaceDistanceUnit | undefined =
      unitRaw === "m" || unitRaw === "km" || unitRaw === "laps" ? unitRaw : undefined;
    if (!unit) {
      bad("unit", "Unit must be m, km or laps");
    }

    let laps: number | undefined;
    let distance: ReturnType<typeof resolveDistanceFields> | undefined;
    if (distanceValue !== undefined && unit) {
      if (unit === "laps" && !Number.isInteger(distanceValue)) {
        bad("distance", "Distance in laps must be a whole number");
      } else {
        distance = resolveDistanceFields(distanceValue, unit, options.trackLengthM);
        laps = distance.laps;
        if (laps < 1) {
          bad("distance", "Distance is shorter than one lap on this track");
          distance = undefined;
        } else {
          const message = validateRiddenDistanceM(
            distance.riddenDistanceM,
            laps,
            options.trackLengthM,
          );
          if (message) {
            bad("distance", message);
            distance = undefined;
          }
        }
      }
    }

    const sprintRaw = cell(cells, "sprint_interval");
    let sprintIntervalLaps: number | null = null;
    if (sprintRaw !== "") {
      const parsed = parsePositiveInt(sprintRaw);
      if (parsed === undefined) {
        bad("sprint_interval", "Sprint interval must be a positive whole number of laps");
      } else if (discipline && discipline !== "points") {
        bad("sprint_interval", "Sprint interval applies to Points Race only");
      } else if (laps !== undefined && parsed > laps) {
        bad("sprint_interval", `Sprint interval ${parsed} is longer than the race (${laps} laps)`);
      } else {
        sprintIntervalLaps = parsed;
      }
    }

    const dayRaw = cell(cells, "day");
    let day: number | null = null;
    if (dayRaw !== "") {
      const parsed = parsePositiveInt(dayRaw);
      if (parsed === undefined) {
        bad("day", "Day must be a positive whole number (1 is the first day of the meeting)");
      } else if (parsed > options.dayCount) {
        bad(
          "day",
          `Day ${parsed} is outside the meeting, which has ${options.dayCount} day${options.dayCount === 1 ? "" : "s"}`,
        );
      } else {
        day = parsed;
      }
    }

    const groupRaw = cell(cells, "group_name");
    const generated = groupRaw === "";
    const raceGroup = generated ? generateRaceGroupName(resolved.map((r) => r.name)) : groupRaw;
    if (raceGroup.length > 200) {
      bad("group_name", "Group name must be at most 200 characters");
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }

    races.push({
      row: sheetRow,
      eventNo: eventNo!,
      discipline: discipline!,
      raceGroup,
      raceGroupGenerated: generated,
      categories: resolved.map((r) => r.id),
      distanceValue: distance!.distanceValue,
      distanceUnit: distance!.distanceUnit,
      laps: distance!.laps,
      riddenDistanceM: distance!.riddenDistanceM,
      sprintIntervalLaps,
      day,
    });
    inputs.push({
      eventNo: eventNo!,
      discipline: discipline!,
      raceGroup,
      categories: resolved.map((r) => r.id),
      distanceValue: distance!.distanceValue,
      distanceUnit: distance!.distanceUnit,
      sprintIntervalLaps,
      day,
    });
  }

  const valid = errors.length === 0;
  return {
    valid,
    rowCount: dataRows.length,
    errors,
    races: valid ? races : [],
    inputs: valid ? inputs : [],
  };
}
