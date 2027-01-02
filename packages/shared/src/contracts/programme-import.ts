import { z } from "zod";
import { DisciplineSchema } from "./entries.js";
import { CategoryIdSchema } from "./categories.js";
import { DistanceUnitSchema } from "./races.js";

/** Max uploaded programme file (compressed `.xlsx` or `.csv`), same cap as records import. */
export const PROGRAMME_IMPORT_MAX_FILE_BYTES = 4 * 1024 * 1024;

/** Base64 expands by 4/3; JSON wrapper overhead is small. */
export const PROGRAMME_IMPORT_BODY_LIMIT_BYTES =
  Math.ceil((PROGRAMME_IMPORT_MAX_FILE_BYTES * 4) / 3) + 4096;

/** Reject `.xlsx` files that unpack to more than this, counted while unpacking. */
export const PROGRAMME_IMPORT_XLSX_MAX_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;

/** Upper bound on data rows (races) per import, dry run and commit. */
export const PROGRAMME_IMPORT_MAX_ROWS = 500;

const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;

export const ProgrammeImportQuerySchema = z.object({
  dry_run: z
    .union([z.literal("true"), z.literal("1"), z.literal("false"), z.literal("0")])
    .optional(),
});

export type ProgrammeImportQuery = z.infer<typeof ProgrammeImportQuerySchema>;

export function isProgrammeImportDryRun(query: ProgrammeImportQuery): boolean {
  return query.dry_run === "true" || query.dry_run === "1";
}

/** POST /api/v1/meetings/{id}/programme/import request body. */
export const ProgrammeImportBodySchema = z.object({
  fileName: z.string().min(1).max(255),
  fileBase64: z
    .string()
    .min(1)
    .max(Math.ceil((PROGRAMME_IMPORT_MAX_FILE_BYTES * 4) / 3) + 4)
    .regex(base64Pattern, "fileBase64 must be standard base64"),
});

export type ProgrammeImportBody = z.infer<typeof ProgrammeImportBodySchema>;

export const ProgrammeImportRowErrorSchema = z.object({
  /** Sheet row (1-based, header is row 1); 0 for file-level problems. */
  row: z.number().int().nonnegative(),
  column: z.string().min(1),
  message: z.string().min(1),
});

export type ProgrammeImportRowError = z.infer<typeof ProgrammeImportRowErrorSchema>;

export const ProgrammeImportPreviewRaceSchema = z.object({
  row: z.number().int().positive(),
  eventNo: z.number().int().positive(),
  discipline: DisciplineSchema,
  raceGroup: z.string().min(1).max(200),
  /** True when the group name was empty in the file and built from the categories. */
  raceGroupGenerated: z.boolean(),
  categories: z.array(CategoryIdSchema).min(1),
  distanceValue: z.number().positive(),
  distanceUnit: DistanceUnitSchema,
  laps: z.number().int().positive(),
  riddenDistanceM: z.number().positive(),
  sprintIntervalLaps: z.number().int().positive().nullable(),
  day: z.number().int().positive().nullable(),
});

export type ProgrammeImportPreviewRace = z.infer<typeof ProgrammeImportPreviewRaceSchema>;

export const ProgrammeImportDryRunResponseSchema = z.object({
  dryRun: z.literal(true),
  valid: z.boolean(),
  rowCount: z.number().int().nonnegative(),
  errors: z.array(ProgrammeImportRowErrorSchema),
  races: z.array(ProgrammeImportPreviewRaceSchema),
});

export type ProgrammeImportDryRunResponse = z.infer<typeof ProgrammeImportDryRunResponseSchema>;

export const ProgrammeImportCommitResponseSchema = z.object({
  dryRun: z.literal(false),
  importedCount: z.number().int().nonnegative(),
  eventNos: z.array(z.number().int().positive()),
});

export type ProgrammeImportCommitResponse = z.infer<typeof ProgrammeImportCommitResponseSchema>;

export const ProgrammeImportResponseSchema = z.union([
  ProgrammeImportDryRunResponseSchema,
  ProgrammeImportCommitResponseSchema,
]);

export type ProgrammeImportResponse = z.infer<typeof ProgrammeImportResponseSchema>;
