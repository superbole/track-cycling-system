import { z } from "zod";

export const EntriesCsvRowErrorSchema = z.object({
  row: z.number().int().positive(),
  column: z.string().min(1),
  message: z.string().min(1),
});

export type EntriesCsvRowError = z.infer<typeof EntriesCsvRowErrorSchema>;

/** POST /api/v1/meetings/{id}/entries/import request body. */
export const EntriesImportBodySchema = z.object({
  csv: z.string().min(1).max(5_000_000),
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
