/** Exact header row for entries CSV (SPEC.md 7.1). */
export const ENTRIES_CSV_COLUMNS = [
  "race_number",
  "first_name",
  "last_name",
  "gender",
  "category",
  "province_or_club",
  "csa_id",
  "events",
] as const;

export const ENTRIES_CSV_HEADER = ENTRIES_CSV_COLUMNS.join(",");

export type EntriesCsvColumn = (typeof ENTRIES_CSV_COLUMNS)[number];
