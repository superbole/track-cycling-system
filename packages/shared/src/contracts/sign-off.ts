import { z } from "zod";
import { UuidSchema } from "./common.js";
import { RaceResponseSchema } from "./races.js";
import { RaceResultsResponseSchema } from "./results.js";

/** One rider the sign-off warning lists (SPEC.md 4.7 "Signing off with gaps"). */
export const SignOffGapSchema = z.object({
  entryId: UuidSchema,
  raceNumber: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  /** `final_lap_order`: Points Race rider missing from the final-lap order. `place`: no place. */
  gap: z.enum(["final_lap_order", "place"]),
});

export type SignOffGap = z.infer<typeof SignOffGapSchema>;

/** POST /api/v1/races/{id}/sign-off body (SPEC.md 6.1, 6.2). */
export const SignOffInputSchema = z.object({
  /** The `results_version` the official was looking at. */
  resultsVersion: z.number().int().nonnegative(),
  /** Confirms the record flags pending sign-off (Judge Referee or PC). */
  recordFlagsConfirmed: z.boolean().default(false),
  /** The official has seen the listed gaps and confirms them. Needed only when gaps exist. */
  confirmGaps: z.boolean().default(false),
});

export type SignOffInput = z.input<typeof SignOffInputSchema>;

export const SignOffResponseSchema = z.object({
  raceId: UuidSchema,
  resultsVersion: z.number().int().nonnegative(),
  signedOffAt: z.string(),
  signedOffByRole: z.string(),
  signedOffByName: z.string(),
  recordFlagsConfirmed: z.boolean(),
  /** Gaps the official confirmed (empty when the results were complete). */
  confirmedGaps: z.array(SignOffGapSchema),
  race: RaceResponseSchema,
});

export type SignOffResponse = z.infer<typeof SignOffResponseSchema>;

/** 409 `results_version_conflict`: the results changed, so show these instead. */
export const SignOffVersionConflictResponseSchema = z.object({
  error: z.object({ code: z.literal("results_version_conflict"), message: z.string().min(1) }),
  results: RaceResultsResponseSchema,
});

/** 409 `sign_off_gaps_unconfirmed`: list the gaps and ask the official to confirm. */
export const SignOffGapsResponseSchema = z.object({
  error: z.object({ code: z.literal("sign_off_gaps_unconfirmed"), message: z.string().min(1) }),
  gaps: z.array(SignOffGapSchema).min(1),
});

/** POST /api/v1/races/{id}/reopen body. The reason is audited. */
export const ReopenInputSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

export type ReopenInput = z.infer<typeof ReopenInputSchema>;
