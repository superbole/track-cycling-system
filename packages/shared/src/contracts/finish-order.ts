import { z } from "zod";
import { ChangedByRoleSchema, CorrectionReasonSchema, UuidSchema } from "./common.js";
import { CategoryIdSchema } from "./categories.js";

/** Longest winner's time accepted: 24 hours, as integer milliseconds. */
export const WINNER_TIME_MAX_MS = 24 * 60 * 60 * 1000;

export const WinnerTimeMsSchema = z.number().int().positive().max(WINNER_TIME_MAX_MS);

export const FinishOrderRowInputSchema = z.object({
  entryId: UuidSchema,
  /** Shared position = draw. Use competition ranking: 1, 2, 2, 4 (SPEC.md 8.6 example 4). */
  position: z.number().int().positive(),
});

/**
 * PUT /api/v1/races/{id}/finish-order (SPEC.md 6.2). The whole list is replaced.
 * Riders that share a position are a draw; `isDraw` is worked out by the server.
 */
export const PutFinishOrderInputSchema = z
  .object({
    entries: z.array(FinishOrderRowInputSchema),
    version: z.number().int().nonnegative().optional(),
    reason: CorrectionReasonSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const row of value.entries) {
      if (seen.has(row.entryId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Duplicate rider in finishing order",
          path: ["entries"],
        });
        return;
      }
      seen.add(row.entryId);
    }
    const positions = value.entries.map((row) => row.position).sort((a, b) => a - b);
    // Competition ranking: each position equals 1 + the number of riders ahead of it.
    for (let index = 0; index < positions.length; index += 1) {
      const position = positions[index]!;
      const expected = index > 0 && positions[index - 1] === position ? position : index + 1;
      if (position !== expected) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Positions must be numbered without gaps; a draw shares a place and the next rider skips it (1, 2, 2, 4)",
          path: ["entries"],
        });
        return;
      }
    }
  });

export type PutFinishOrderInput = z.infer<typeof PutFinishOrderInputSchema>;

export const CategoryWinnerTimeInputSchema = z.object({
  categoryId: CategoryIdSchema,
  timeMs: WinnerTimeMsSchema,
});

/**
 * PUT /api/v1/races/{id}/winner-time (SPEC.md 6.2).
 * `overallMs` is the winner's time (null clears it). In a combined 1500m,
 * `categoryWinners` may add an optional time for each category's winner.
 */
export const PutWinnerTimeInputSchema = z
  .object({
    overallMs: WinnerTimeMsSchema.nullable(),
    categoryWinners: z.array(CategoryWinnerTimeInputSchema).optional(),
    version: z.number().int().nonnegative().optional(),
    reason: CorrectionReasonSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const ids = (value.categoryWinners ?? []).map((row) => row.categoryId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Duplicate category in categoryWinners",
        path: ["categoryWinners"],
      });
    }
  });

export type PutWinnerTimeInput = z.infer<typeof PutWinnerTimeInputSchema>;

export const FinishOrderRowSchema = z.object({
  entryId: UuidSchema,
  position: z.number().int().positive(),
  isDraw: z.boolean(),
});

export const ResultsIssueSchema = z.object({
  code: z.enum(["missing_top_3", "missing_combined_places", "missing_winner_time"]),
  message: z.string().min(1),
  entryIds: z.array(UuidSchema),
});

export type ResultsIssue = z.infer<typeof ResultsIssueSchema>;

export const WinnerTimeEntrySchema = z.object({
  timeMs: z.number().int().positive().nullable(),
  /** Winner(s) from the finishing order; two riders in a draw for first. */
  entryIds: z.array(UuidSchema),
});

/** GET result for finish order plus winner's time, and the body returned by both PUTs. */
export const FinishOrderResponseSchema = z.object({
  raceId: UuidSchema,
  finishOrderVersion: z.number().int().nonnegative(),
  winnerTimeVersion: z.number().int().nonnegative(),
  resultsVersion: z.number().int().nonnegative(),
  /** Sent on reads and on a 409, not in the answer to a save. */
  finishOrderChangedByRole: ChangedByRoleSchema.optional(),
  winnerTimeChangedByRole: ChangedByRoleSchema.optional(),
  entries: z.array(FinishOrderRowSchema),
  winnerTime: z.object({
    overall: WinnerTimeEntrySchema,
    /** Only filled in for a combined 1500m; one row per category in the race. */
    categories: z.array(WinnerTimeEntrySchema.extend({ categoryId: CategoryIdSchema })),
  }),
  /** Errors block moving to `provisional`; warnings need an acknowledgement. */
  errors: z.array(ResultsIssueSchema),
  warnings: z.array(ResultsIssueSchema),
});

export type FinishOrderResponse = z.infer<typeof FinishOrderResponseSchema>;

export const FinishOrderVersionConflictResponseSchema = z.object({
  error: z.object({
    code: z.literal("version_conflict"),
    message: z.string().min(1),
  }),
  current: FinishOrderResponseSchema,
});
