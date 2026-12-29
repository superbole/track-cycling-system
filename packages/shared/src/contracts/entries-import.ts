import { z } from "zod";

/** Maximum UTF-8 byte length of the `csv` field (5 MiB). */
export const ENTRIES_IMPORT_CSV_MAX_BYTES = 5 * 1024 * 1024;

/** Fastify `bodyLimit` for JSON `{ csv }` plus wrapper overhead. */
export const ENTRIES_IMPORT_BODY_LIMIT_BYTES = ENTRIES_IMPORT_CSV_MAX_BYTES + 4096;

/** @deprecated Use ENTRIES_IMPORT_CSV_MAX_BYTES; kept for callers that imported the old name. */
export const ENTRIES_IMPORT_CSV_MAX_CHARS = ENTRIES_IMPORT_CSV_MAX_BYTES;

/** Upper bound on data rows accepted per import (dry run and commit). */
export const ENTRIES_IMPORT_MAX_ROWS = 5_000;

export const EntriesImportQuerySchema = z.object({
  dry_run: z
    .union([z.literal("true"), z.literal("1"), z.literal("false"), z.literal("0")])
    .optional(),
});

export type EntriesImportQuery = z.infer<typeof EntriesImportQuerySchema>;

export function isEntriesImportDryRun(query: EntriesImportQuery): boolean {
  return query.dry_run === "true" || query.dry_run === "1";
}

export const EntriesCsvRowErrorSchema = z.object({
  row: z.number().int().positive(),
  column: z.string().min(1),
  message: z.string().min(1),
});

export type EntriesCsvRowError = z.infer<typeof EntriesCsvRowErrorSchema>;

/** POST /api/v1/meetings/{id}/entries/import request body. */
export const EntriesImportBodySchema = z.object({
  csv: z
    .string()
    .min(1)
    .refine((value) => Buffer.byteLength(value, "utf8") <= ENTRIES_IMPORT_CSV_MAX_BYTES, {
      message: `CSV must be at most ${ENTRIES_IMPORT_CSV_MAX_BYTES} UTF-8 bytes`,
    }),
});

export type EntriesImportBody = z.infer<typeof EntriesImportBodySchema>;

export const EntriesImportDryRunResponseSchema = z.object({
  dryRun: z.literal(true),
  valid: z.boolean(),
  rowCount: z.number().int().nonnegative(),
  errors: z.array(EntriesCsvRowErrorSchema),
});

export type EntriesImportDryRunResponse = z.infer<typeof EntriesImportDryRunResponseSchema>;

export const EntriesImportCommitResponseSchema = z.object({
  dryRun: z.literal(false),
  importedCount: z.number().int().nonnegative(),
});

export type EntriesImportCommitResponse = z.infer<typeof EntriesImportCommitResponseSchema>;

export const EntriesImportResponseSchema = z.union([
  EntriesImportDryRunResponseSchema,
  EntriesImportCommitResponseSchema,
]);

export type EntriesImportResponse = z.infer<typeof EntriesImportResponseSchema>;
