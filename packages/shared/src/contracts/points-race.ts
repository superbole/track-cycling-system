import { z } from "zod";
import { ChangedByRoleSchema, CorrectionReasonSchema, UuidSchema } from "./common.js";

/** Points Race entry: sprints, lap events, final-lap order (SPEC.md 3.2, 4.2, 6.2). */

export const SprintNoParamsSchema = z.object({
  raceId: UuidSchema,
  sprintNo: z.coerce.number().int().positive(),
});

export const LapEventParamsSchema = z.object({
  raceId: UuidSchema,
  lapEventId: UuidSchema,
});

const PlaceSchema = UuidSchema.nullable();

/** Four places of an intermediate sprint; any place may be empty. */
export const PutSprintInputSchema = z
  .object({
    firstEntryId: PlaceSchema,
    secondEntryId: PlaceSchema,
    thirdEntryId: PlaceSchema,
    fourthEntryId: PlaceSchema,
    version: z.number().int().nonnegative().optional(),
    reason: CorrectionReasonSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ids = [
      value.firstEntryId,
      value.secondEntryId,
      value.thirdEntryId,
      value.fourthEntryId,
    ].filter((id): id is string => id !== null);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "A rider cannot take two places in one sprint" });
    }
  });

export type PutSprintInput = z.infer<typeof PutSprintInputSchema>;

export const SprintResultSchema = z.object({
  raceId: UuidSchema,
  sprintNo: z.number().int().positive(),
  lapNo: z.number().int().positive(),
  firstEntryId: PlaceSchema,
  secondEntryId: PlaceSchema,
  thirdEntryId: PlaceSchema,
  fourthEntryId: PlaceSchema,
  /** 0 until first saved. */
  version: z.number().int().nonnegative(),
  /** Sent on reads only. */
  changedByRole: ChangedByRoleSchema.optional(),
});

export type SprintResult = z.infer<typeof SprintResultSchema>;

export const SprintWriteResponseSchema = SprintResultSchema.extend({
  resultsVersion: z.number().int().nonnegative(),
});

export type SprintWriteResponse = z.infer<typeof SprintWriteResponseSchema>;

export const CreateLapEventInputSchema = z
  .object({
    entryId: UuidSchema,
    delta: z.union([z.literal(1), z.literal(-1)]),
    lapNo: z.number().int().positive().nullable().optional(),
    reason: CorrectionReasonSchema.optional(),
  })
  .strict();

export type CreateLapEventInput = z.infer<typeof CreateLapEventInputSchema>;

/** POST /api/v1/races/{id}/lap-events/{lapEventId}/void. The body may be empty. */
export const VoidLapEventInputSchema = z
  .object({ reason: CorrectionReasonSchema.optional() })
  .strict();

export type VoidLapEventInput = z.infer<typeof VoidLapEventInputSchema>;

export const LapEventSchema = z.object({
  id: UuidSchema,
  raceId: UuidSchema,
  entryId: UuidSchema,
  delta: z.union([z.literal(1), z.literal(-1)]),
  lapNo: z.number().int().positive().nullable(),
  recordedBy: z.string(),
  voided: z.boolean(),
  createdAt: z.string(),
});

export type LapEvent = z.infer<typeof LapEventSchema>;

export const LapEventWriteResponseSchema = LapEventSchema.extend({
  resultsVersion: z.number().int().nonnegative(),
});

export type LapEventWriteResponse = z.infer<typeof LapEventWriteResponseSchema>;

/** Whole list in finishing order: first entry is position 1. No draws. */
export const PutFinalLapOrderInputSchema = z
  .object({
    entryIds: z.array(UuidSchema),
    version: z.number().int().nonnegative().optional(),
    reason: CorrectionReasonSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.entryIds).size !== value.entryIds.length) {
      ctx.addIssue({
        code: "custom",
        path: ["entryIds"],
        message: "A rider cannot appear twice in the final-lap order",
      });
    }
  });

export type PutFinalLapOrderInput = z.infer<typeof PutFinalLapOrderInputSchema>;

export const FinalLapOrderSchema = z.object({
  raceId: UuidSchema,
  /** Entry ids in finishing order (position = index + 1). */
  entryIds: z.array(UuidSchema),
  /** Start-list riders still on track who are not in the order yet. */
  missingEntryIds: z.array(UuidSchema),
  /** First four riders: they score the final sprint. */
  finalSprintEntryIds: z.array(UuidSchema).max(4),
  /** `Race.final_lap_order_version`; 0 until first saved. */
  version: z.number().int().nonnegative(),
  /** Sent on reads only. */
  changedByRole: ChangedByRoleSchema.optional(),
});

export type FinalLapOrder = z.infer<typeof FinalLapOrderSchema>;

export const FinalLapOrderWriteResponseSchema = FinalLapOrderSchema.extend({
  resultsVersion: z.number().int().nonnegative(),
});

export type FinalLapOrderWriteResponse = z.infer<typeof FinalLapOrderWriteResponseSchema>;

/** Everything a phone needs to render the Points Race entry screens. */
export const PointsRaceEntryResponseSchema = z.object({
  raceId: UuidSchema,
  resultsVersion: z.number().int().nonnegative(),
  /** Laps at which sprints are held; the last one is the final sprint. */
  sprintLaps: z.array(z.number().int().positive()),
  sprints: z.array(SprintResultSchema),
  lapEvents: z.array(LapEventSchema),
  finalLapOrder: FinalLapOrderSchema,
});

export type PointsRaceEntryResponse = z.infer<typeof PointsRaceEntryResponseSchema>;
