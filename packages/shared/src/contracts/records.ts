import { z } from "zod";
import {
  RECORDS_IMPORT_MAX_BODY_BYTES,
  RECORDS_IMPORT_MAX_FILE_BYTES,
} from "../records-import/constants.js";

export const RecordsImportRowErrorSchema = z.object({
  sheet: z.string().min(1),
  row: z.number().int().nonnegative(),
  column: z.string().min(1),
  message: z.string().min(1),
});

export type RecordsImportRowError = z.infer<typeof RecordsImportRowErrorSchema>;

export const RecordScopeSchema = z.enum(["national", "provincial"]);

export type RecordScope = z.infer<typeof RecordScopeSchema>;

const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;

/** POST /api/v1/meetings/{id}/records/import request body. */
export const RecordsImportBodySchema = z
  .object({
    fileName: z.string().min(1).max(255),
    fileBase64: z
      .string()
      .min(1)
      .max(Math.ceil((RECORDS_IMPORT_MAX_BODY_BYTES * 4) / 3) + 4)
      .regex(base64Pattern, "fileBase64 must be standard base64"),
    scope: RecordScopeSchema,
    province: z.string().min(1).max(120).optional(),
    sheetGender: z.enum(["M", "W"]).optional(),
  })
  .superRefine((body, ctx) => {
    if (body.fileName.toLowerCase().endsWith(".csv") && !body.sheetGender) {
      ctx.addIssue({
        code: "custom",
        message: "sheetGender is required for CSV uploads (M or W)",
        path: ["sheetGender"],
      });
    }
  });

export type RecordsImportBody = z.infer<typeof RecordsImportBodySchema>;

export const RecordsImportDryRunResponseSchema = z.object({
  dryRun: z.literal(true),
  valid: z.boolean(),
  recordCount: z.number().int().nonnegative(),
  recordCategories: z.array(z.string()),
  errors: z.array(RecordsImportRowErrorSchema),
  lockedConflicts: z.array(
    z.object({
      gender: z.enum(["M", "W"]),
      recordCategory: z.string(),
      message: z.string(),
    }),
  ),
  lockedUnchanged: z.array(
    z.object({
      gender: z.enum(["M", "W"]),
      recordCategory: z.string(),
      message: z.string(),
    }),
  ),
});

export type RecordsImportDryRunResponse = z.infer<typeof RecordsImportDryRunResponseSchema>;

export const RecordsImportCommitResponseSchema = z.object({
  dryRun: z.literal(false),
  importedCount: z.number().int().nonnegative(),
  replacedCount: z.number().int().nonnegative(),
});

export type RecordsImportCommitResponse = z.infer<typeof RecordsImportCommitResponseSchema>;

export const RecordsImportResponseSchema = z.union([
  RecordsImportDryRunResponseSchema,
  RecordsImportCommitResponseSchema,
]);

export type RecordsImportResponse = z.infer<typeof RecordsImportResponseSchema>;

export const RecordResponseSchema = z.object({
  id: z.string().uuid(),
  scope: RecordScopeSchema,
  province: z.string().nullable(),
  gender: z.enum(["M", "W"]),
  recordCategory: z.string(),
  discipline: z.literal("1500m"),
  timeMs: z.number().int().positive(),
  holderName: z.string().nullable().optional(),
  location: z.string().nullable(),
  dateSet: z.string().nullable(),
  locked: z.boolean(),
  sourceFile: z.string(),
});

export type RecordResponse = z.infer<typeof RecordResponseSchema>;

export const RecordPublicResponseSchema = RecordResponseSchema.omit({ holderName: true });

export type RecordPublicResponse = z.infer<typeof RecordPublicResponseSchema>;

export const RecordsListResponseSchema = z.object({
  records: z.array(RecordPublicResponseSchema),
  allLocked: z.boolean(),
});

export type RecordsListResponse = z.infer<typeof RecordsListResponseSchema>;

export const RecordsListOfficialResponseSchema = z.object({
  records: z.array(RecordResponseSchema),
  allLocked: z.boolean(),
});

export type RecordsListOfficialResponse = z.infer<typeof RecordsListOfficialResponseSchema>;

export const RecordCategoryMappingItemSchema = z.object({
  categoryId: z.string().min(1),
  categoryName: z.string(),
  gender: z.enum(["M", "W", "X"]),
  defaultRecordCategory: z.string().nullable(),
  recordCategory: z.string().nullable(),
});

export type RecordCategoryMappingItem = z.infer<typeof RecordCategoryMappingItemSchema>;

export const RecordsMappingResponseSchema = z.object({
  mappings: z.array(RecordCategoryMappingItemSchema),
  availableRecordCategories: z.object({
    M: z.array(z.string()),
    W: z.array(z.string()),
  }),
  /** True when the PC has locked records; mapping writes are rejected until a future unlock flow exists. */
  allLocked: z.boolean(),
  /** Max mapping row version for optimistic locking on PUT (0 when nothing saved yet). */
  version: z.number().int().nonnegative(),
});

export type RecordsMappingResponse = z.infer<typeof RecordsMappingResponseSchema>;

export const RecordsMappingPutBodySchema = z.object({
  version: z.number().int().nonnegative(),
  mappings: z.array(
    z.object({
      categoryId: z.string().min(1),
      recordCategory: z.string().min(1).nullable(),
    }),
  ),
});

export type RecordsMappingPutBody = z.infer<typeof RecordsMappingPutBodySchema>;

export const RecordsMappingPutResponseSchema = RecordsMappingResponseSchema;

export type RecordsMappingPutResponse = z.infer<typeof RecordsMappingPutResponseSchema>;

export const RecordsLockResponseSchema = z.object({
  lockedCount: z.number().int().nonnegative(),
});

export type RecordsLockResponse = z.infer<typeof RecordsLockResponseSchema>;

export { RECORDS_IMPORT_MAX_FILE_BYTES };
