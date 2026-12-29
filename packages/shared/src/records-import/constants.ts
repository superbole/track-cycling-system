/** V1: only the 1500 m (rolling start) blocks on the standard men / women sheets (SPEC.md 7.2). */
export const RECORDS_SHEET_MEN = "SA Records-Men";
export const RECORDS_SHEET_WOMEN = "SA Records-Women";

export const BLOCK_TITLE_MEN_1500M = "Men's 1500m (Rolling Start)";
export const BLOCK_TITLE_WOMEN_1500M = "Women's 1500m (Rolling Start)";

export const RECORDS_BLOCK_HEADER = [
  "category",
  "time",
  "competitor",
  "province",
  "location",
  "date",
] as const;

/** Max uploaded workbook size (~2 MB real file plus headroom). */
export const RECORDS_IMPORT_MAX_FILE_BYTES = 4 * 1024 * 1024;

/** Base64 JSON body limit matches server route bodyLimit (SPEC.md 7.2 upload cap). */
export const RECORDS_IMPORT_MAX_BODY_BYTES = RECORDS_IMPORT_MAX_FILE_BYTES;

/**
 * Reject `.xlsx` uploads whose ZIP central directory sums above this uncompressed total.
 * Complements RECORDS_IMPORT_MAX_FILE_BYTES on the compressed upload (SPEC.md 7.2).
 */
export const RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;

/** Max data rows read from any single workbook sheet during records import. */
export const RECORDS_XLSX_MAX_SHEET_ROWS = 10_000;
