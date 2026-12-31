import { z } from "zod";
import { UuidSchema } from "./common.js";
import { CategoryIdSchema } from "./categories.js";
import { RiderStatusCodeSchema } from "./start-list.js";

export const RECORD_FLAGS = [
  "none",
  "provincial_equalled",
  "provincial_broken",
  "national_equalled",
  "national_broken",
] as const;

export const RecordFlagSchema = z.enum(RECORD_FLAGS);

/** One rider's stored result row (SPEC.md 3.2 RaceResult). No CSA ID: results are public-safe. */
export const RaceResultRowSchema = z.object({
  id: UuidSchema,
  raceId: UuidSchema,
  entryId: UuidSchema,
  raceNumber: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  categoryId: CategoryIdSchema,
  overallPlace: z.number().int().positive().nullable(),
  categoryPlace: z.number().int().positive().nullable(),
  subClassificationPlace: z.number().int().positive().nullable(),
  totalPoints: z.number().int().nullable(),
  finishOrderFinalLap: z.number().int().positive().nullable(),
  winnerTimeMs: z.number().int().nonnegative().nullable(),
  recordFlag: RecordFlagSchema,
  recordSignedOff: z.boolean(),
  status: RiderStatusCodeSchema.nullable(),
  version: z.number().int().nonnegative(),
});

export type RaceResultRow = z.infer<typeof RaceResultRowSchema>;

export const RaceResultsSubClassificationSchema = z.object({
  categoryId: CategoryIdSchema,
  name: z.string(),
  results: z.array(RaceResultRowSchema),
});

/** Results for one original category, in overall order (U23 riders sit inside their parent). */
export const RaceResultsCategorySchema = z.object({
  categoryId: CategoryIdSchema,
  name: z.string(),
  results: z.array(RaceResultRowSchema),
  subClassifications: z.array(RaceResultsSubClassificationSchema),
});

export type RaceResultsCategory = z.infer<typeof RaceResultsCategorySchema>;

export const RaceResultsResponseSchema = z.object({
  raceId: UuidSchema,
  resultsVersion: z.number().int().nonnegative(),
  /** Whole field as ridden. */
  overall: z.array(RaceResultRowSchema),
  /** Split into each rider's original category; same order as `overall`. */
  categories: z.array(RaceResultsCategorySchema),
});

export type RaceResultsResponse = z.infer<typeof RaceResultsResponseSchema>;
