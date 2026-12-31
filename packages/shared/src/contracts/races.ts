import { z } from "zod";
import { DisciplineSchema } from "./entries.js";
import { UuidSchema } from "./common.js";
import { CategoryIdSchema } from "./categories.js";
import { MeetingIdParamsSchema } from "./admin.js";

export const RACE_STATUSES = [
  "scheduled",
  "start_list",
  "racing",
  "provisional",
  "official",
  "cancelled",
  "corrected",
] as const;

export const RaceStatusSchema = z.enum(RACE_STATUSES);
export type RaceStatus = z.infer<typeof RaceStatusSchema>;

/** Status values the status endpoint may set (SPEC.md 4.7). */
export const RACE_STATUS_API_SETTABLE = [
  "scheduled",
  "start_list",
  "racing",
  "provisional",
  "cancelled",
] as const;

export const RaceStatusSettableSchema = z.enum(RACE_STATUS_API_SETTABLE);

/** Moving from racing/provisional back to scheduled/start_list (SPEC.md 5.6, PC override only). */
export function isRacingRollbackToSchedule(from: RaceStatus, to: RaceStatus): boolean {
  return (
    (from === "racing" || from === "provisional") && (to === "scheduled" || to === "start_list")
  );
}

export const DistanceUnitSchema = z.enum(["m", "km", "laps"]);
export type RaceDistanceUnit = z.infer<typeof DistanceUnitSchema>;

export const RaceIdParamsSchema = z.object({
  raceId: UuidSchema,
});

export type RaceIdParams = z.infer<typeof RaceIdParamsSchema>;

export const RaceResponseSchema = z.object({
  id: UuidSchema,
  meetingId: UuidSchema,
  eventNo: z.number().int().positive(),
  day: z.number().int().positive().nullable(),
  discipline: DisciplineSchema,
  round: z.string().nullable(),
  raceGroup: z.string().min(1).max(200),
  categories: z.array(CategoryIdSchema).min(1),
  distanceValue: z.number().positive(),
  distanceUnit: DistanceUnitSchema,
  laps: z.number().int().positive(),
  riddenDistanceM: z.number().positive(),
  sprintIntervalLaps: z.number().int().positive().nullable(),
  startTime: z.string().nullable(),
  status: RaceStatusSchema,
  cancelReason: z.string().nullable(),
  startListClosedAt: z.string().nullable(),
  version: z.number().int().nonnegative(),
});

export type RaceResponse = z.infer<typeof RaceResponseSchema>;

export const RacesListResponseSchema = z.object({
  races: z.array(RaceResponseSchema),
});

export type RacesListResponse = z.infer<typeof RacesListResponseSchema>;

const distanceBody = {
  distanceValue: z.number().positive(),
  distanceUnit: DistanceUnitSchema,
  riddenDistanceM: z.number().positive().optional(),
};

export const CreateRaceInputSchema = z
  .object({
    eventNo: z.number().int().positive(),
    day: z.number().int().positive().nullable().optional(),
    discipline: DisciplineSchema,
    round: z.string().trim().max(100).nullable().optional(),
    raceGroup: z.string().trim().min(1).max(200),
    categories: z.array(CategoryIdSchema).min(1),
    ...distanceBody,
    sprintIntervalLaps: z.number().int().positive().nullable().optional(),
    startTime: z.string().trim().max(40).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.discipline !== "points" && value.sprintIntervalLaps != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Sprint interval applies to Points Race only",
        path: ["sprintIntervalLaps"],
      });
    }
  });

export type CreateRaceInput = z.infer<typeof CreateRaceInputSchema>;

/** Most races one batch request may create (one meeting rarely exceeds this). */
export const CREATE_RACES_BATCH_MAX = 60;

/** Several races saved in one atomic step (issue #295). */
export const CreateRacesBatchInputSchema = z
  .object({
    races: z.array(CreateRaceInputSchema).min(1).max(CREATE_RACES_BATCH_MAX),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<number>();
    value.races.forEach((race, index) => {
      if (seen.has(race.eventNo)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Event number ${race.eventNo} appears more than once`,
          path: ["races", index, "eventNo"],
        });
      }
      seen.add(race.eventNo);
    });
  });

export type CreateRacesBatchInput = z.infer<typeof CreateRacesBatchInputSchema>;

export const CreateRacesBatchResponseSchema = z.object({
  races: z.array(RaceResponseSchema).min(1),
});

export type CreateRacesBatchResponse = z.infer<typeof CreateRacesBatchResponseSchema>;

export const UpdateRaceInputSchema = z
  .object({
    eventNo: z.number().int().positive().optional(),
    day: z.number().int().positive().nullable().optional(),
    discipline: DisciplineSchema.optional(),
    round: z.string().trim().max(100).nullable().optional(),
    raceGroup: z.string().trim().min(1).max(200).optional(),
    categories: z.array(CategoryIdSchema).min(1).optional(),
    distanceValue: z.number().positive().optional(),
    distanceUnit: DistanceUnitSchema.optional(),
    riddenDistanceM: z.number().positive().optional(),
    sprintIntervalLaps: z.number().int().positive().nullable().optional(),
    startTime: z.string().trim().max(40).nullable().optional(),
    version: z.number().int().nonnegative().optional(),
  })
  .superRefine((value, ctx) => {
    const hasDistance =
      value.distanceValue !== undefined ||
      value.distanceUnit !== undefined ||
      value.riddenDistanceM !== undefined;
    if (hasDistance && (value.distanceValue === undefined || value.distanceUnit === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "distanceValue and distanceUnit must be sent together",
        path: ["distanceValue"],
      });
    }
  });

export type UpdateRaceInput = z.infer<typeof UpdateRaceInputSchema>;

export const UpdateRaceStatusInputSchema = z
  .object({
    status: RaceStatusSettableSchema,
    cancelReason: z.string().trim().min(1).max(500).optional(),
    /** Move to `provisional` despite warnings about missing places (SPEC.md 4.3). */
    acknowledgeWarnings: z.boolean().optional(),
    version: z.number().int().nonnegative().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.status === "cancelled" && !value.cancelReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "cancelReason is required when status is cancelled",
        path: ["cancelReason"],
      });
    }
    if (value.status !== "cancelled" && value.cancelReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "cancelReason is only used when status is cancelled",
        path: ["cancelReason"],
      });
    }
  });

export type UpdateRaceStatusInput = z.infer<typeof UpdateRaceStatusInputSchema>;

/** PC-only shorten of a published race before it starts (SPEC.md 3.3, 5.6). */
export const ShortenRaceInputSchema = z.object({
  distanceValue: z.number().positive(),
  distanceUnit: DistanceUnitSchema,
  riddenDistanceM: z.number().positive().optional(),
  reason: z.string().trim().min(1).max(500),
  version: z.number().int().nonnegative().optional(),
});

export type ShortenRaceInput = z.infer<typeof ShortenRaceInputSchema>;

/**
 * Reorder the programme before publication. `races` lists every race of the meeting in the
 * wanted order, each with the version the client last saw. The server reassigns the meeting's
 * existing event numbers, in ascending order, to that order (gaps are kept).
 */
export const ReorderRacesInputSchema = z.object({
  races: z
    .array(z.object({ id: UuidSchema, version: z.number().int().nonnegative() }))
    .min(1)
    .max(500),
});

export type ReorderRacesInput = z.infer<typeof ReorderRacesInputSchema>;

export const RaceVersionConflictResponseSchema = z.object({
  error: z.object({
    code: z.literal("version_conflict"),
    message: z.string().min(1),
  }),
  current: RaceResponseSchema,
});

export { MeetingIdParamsSchema };
