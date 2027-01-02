import { z } from "zod";
import { EntryOfficialResponseSchema, EntryPublicResponseSchema } from "./entries.js";
import { ChangedByRoleSchema, CorrectionReasonSchema, UuidSchema } from "./common.js";

export const RIDER_STATUS_CODES = ["DNS", "DNF", "DSQ", "WBC", "REL", "WD", "DNQ"] as const;

export const RiderStatusCodeSchema = z.enum(RIDER_STATUS_CODES);
export type RiderStatusCode = z.infer<typeof RiderStatusCodeSchema>;

export const StartSideSchema = z.enum(["rail", "blue_band"]);
export type StartSide = z.infer<typeof StartSideSchema>;

const StartListEntryCoreSchema = z.object({
  id: UuidSchema,
  entryId: UuidSchema,
  startPosition: z.number().int().positive(),
  startSide: StartSideSchema.nullable(),
  status: RiderStatusCodeSchema.nullable(),
  statusNote: z.string().trim().max(500).nullable(),
  relToPlace: z.number().int().positive().nullable(),
  version: z.number().int().nonnegative(),
  /** Role that last changed this row, by a status change or a start-list save (SPEC.md 6.4). */
  changedByRole: ChangedByRoleSchema.optional(),
});

export const StartListEntryOfficialSchema = StartListEntryCoreSchema.extend({
  entry: EntryOfficialResponseSchema,
});

export type StartListEntryOfficial = z.infer<typeof StartListEntryOfficialSchema>;

export const StartListEntryPublicSchema = StartListEntryCoreSchema.extend({
  entry: EntryPublicResponseSchema,
});

export type StartListEntryPublic = z.infer<typeof StartListEntryPublicSchema>;

export const StartListResponseSchema = z.object({
  raceId: UuidSchema,
  startListClosedAt: z.string().nullable(),
  eligibleEntryCount: z.number().int().nonnegative(),
  entries: z.array(z.union([StartListEntryOfficialSchema, StartListEntryPublicSchema])),
});

export type StartListResponse = z.infer<typeof StartListResponseSchema>;

export const PutStartListEntryInputSchema = z.object({
  entryId: UuidSchema,
  startPosition: z.number().int().positive(),
  startSide: StartSideSchema.nullable().optional(),
  version: z.number().int().nonnegative().optional(),
});

export const PutStartListInputSchema = z
  .object({
    entries: z.array(PutStartListEntryInputSchema),
    seed: z.boolean().optional(),
    version: z.number().int().nonnegative().optional(),
    reason: CorrectionReasonSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const positions = new Set<number>();
    const entryIds = new Set<string>();
    for (const row of value.entries) {
      if (positions.has(row.startPosition)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Duplicate start position",
          path: ["entries"],
        });
        break;
      }
      positions.add(row.startPosition);
      if (entryIds.has(row.entryId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Duplicate entry on start list",
          path: ["entries"],
        });
        break;
      }
      entryIds.add(row.entryId);
    }
  });

export type PutStartListInput = z.infer<typeof PutStartListInputSchema>;

export const StartListRaceVersionInputSchema = z.object({
  version: z.number().int().nonnegative().optional(),
});

export type StartListRaceVersionInput = z.infer<typeof StartListRaceVersionInputSchema>;

export const UpdateStartListRiderStatusInputSchema = z
  .object({
    status: RiderStatusCodeSchema.nullable(),
    statusNote: z.string().trim().max(500).nullable().optional(),
    relToPlace: z.number().int().positive().nullable().optional(),
    version: z.number().int().nonnegative().optional(),
    reason: CorrectionReasonSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.status === "REL" && value.relToPlace === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "relToPlace is required when status is REL",
        path: ["relToPlace"],
      });
    }
    if (value.status !== "REL" && value.relToPlace != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "relToPlace applies only to REL",
        path: ["relToPlace"],
      });
    }
  });

export type UpdateStartListRiderStatusInput = z.infer<typeof UpdateStartListRiderStatusInputSchema>;

export const RaceEntryParamsSchema = z.object({
  raceId: UuidSchema,
  entryId: UuidSchema,
});

export type RaceEntryParams = z.infer<typeof RaceEntryParamsSchema>;

export const StartListVersionConflictResponseSchema = z.object({
  error: z.object({
    code: z.literal("version_conflict"),
    message: z.string().min(1),
  }),
  current: StartListResponseSchema,
});

/** True when the start list is closed (used by entry writes in #103). */
export function isStartListClosed(startListClosedAt: string | null): boolean {
  return startListClosedAt != null;
}
