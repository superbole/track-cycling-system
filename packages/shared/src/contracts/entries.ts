import { z } from "zod";
import { CategoryGenderSchema, CategoryIdSchema } from "./categories.js";
import { CorrectionReasonSchema, UuidSchema } from "./common.js";

export const ENTRY_GENDER_NOT_SUPPORTED_MESSAGE =
  "Open/mixed gender (X) is not accepted for entries in V1; use M or W";

/** Rider gender on entry create/update (V1: M or W only; SPEC.md 3.2). */
export const EntryRiderGenderSchema = z.enum(["M", "W"]);
export type EntryRiderGender = z.infer<typeof EntryRiderGenderSchema>;

/**
 * Request body gender: rejects X with API code `entry_gender_not_supported` before the M/W enum.
 */
export const EntryRiderGenderRequestSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (value === "X") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: ENTRY_GENDER_NOT_SUPPORTED_MESSAGE,
        params: { tcsApiCode: "entry_gender_not_supported" },
      });
    }
  })
  .pipe(EntryRiderGenderSchema);

export const DISCIPLINES = ["points", "scratch", "1500m"] as const;
export const DisciplineSchema = z.enum(DISCIPLINES);
export type EntryDiscipline = z.infer<typeof DisciplineSchema>;

/**
 * Canonical form of a race number: leading zeroes are not significant, so `01`
 * and `1` are the same number (#289). `0`/`00` canonicalise to `0`.
 */
export function normalizeRaceNumber(value: string): string {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/^0+(?=\d)/, "");
}

/**
 * Event-day race number: 1–4 digits (SPEC.md 7.1 proposed default), stored in
 * canonical form without leading zeroes.
 */
export const RaceNumberSchema = z
  .string()
  .trim()
  .regex(/^\d{1,4}$/, "Must be 1–4 digits")
  .transform(normalizeRaceNumber);

const NATIONAL_ID_LIKE = /^\d{13}$/;

/** POPIA: reject values that look like a 13-digit national ID (SPEC.md 7.1, 8.2). */
export function isNationalIdLike(value: string): boolean {
  return NATIONAL_ID_LIKE.test(value.trim());
}

/** Optional CSA ID. 13-digit national-ID lookalikes are rejected (SPEC.md 7.1, 8.2). */
export const CsaIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((value) => !isNationalIdLike(value), {
    message: "National ID numbers are never stored",
  });

export const RiderNameSchema = z.string().trim().min(1).max(100);

export const ProvinceOrClubSchema = z.string().trim().max(200);

export const EventsSchema = z.array(DisciplineSchema).min(1);

export const MeetingEntryParamsSchema = z.object({
  meetingId: UuidSchema,
  entryId: UuidSchema,
});

export type MeetingEntryParams = z.infer<typeof MeetingEntryParamsSchema>;

export const MeetingRiderParamsSchema = z.object({
  meetingId: UuidSchema,
  riderId: UuidSchema,
});

export type MeetingRiderParams = z.infer<typeof MeetingRiderParamsSchema>;

/** POST /api/v1/meetings/{id}/entries — add a day entry and rider (SPEC.md 6.2). */
export const CreateEntryInputSchema = z.object({
  raceNumber: RaceNumberSchema,
  firstName: RiderNameSchema,
  lastName: RiderNameSchema,
  gender: EntryRiderGenderRequestSchema,
  categoryId: CategoryIdSchema,
  provinceOrClub: ProvinceOrClubSchema.optional(),
  csaId: CsaIdSchema.nullable().optional(),
  events: EventsSchema,
});

export type CreateEntryInput = z.infer<typeof CreateEntryInputSchema>;

/** PATCH /api/v1/meetings/{id}/entries/{entryId} */
export const UpdateEntryInputSchema = z
  .object({
    raceNumber: RaceNumberSchema.optional(),
    categoryId: CategoryIdSchema.optional(),
    provinceOrClub: ProvinceOrClubSchema.optional(),
    events: EventsSchema.optional(),
    firstName: RiderNameSchema.optional(),
    lastName: RiderNameSchema.optional(),
    gender: EntryRiderGenderRequestSchema.optional(),
    csaId: CsaIdSchema.nullable().optional(),
    version: z.number().int().nonnegative().optional(),
    /** Rider row version the client last saw when editing embedded rider fields. */
    riderVersion: z.number().int().nonnegative().optional(),
    /** Required when the change rescores a reopened race the rider is in (#504). */
    reason: CorrectionReasonSchema.optional(),
  })
  .refine(
    (value) =>
      value.raceNumber !== undefined ||
      value.categoryId !== undefined ||
      value.provinceOrClub !== undefined ||
      value.events !== undefined ||
      value.firstName !== undefined ||
      value.lastName !== undefined ||
      value.gender !== undefined ||
      value.csaId !== undefined,
    { message: "At least one entry field is required" },
  );

export type UpdateEntryInput = z.infer<typeof UpdateEntryInputSchema>;

/** PATCH /api/v1/meetings/{id}/riders/{riderId} */
export const UpdateRiderInputSchema = z
  .object({
    firstName: RiderNameSchema.optional(),
    lastName: RiderNameSchema.optional(),
    gender: EntryRiderGenderRequestSchema.optional(),
    csaId: CsaIdSchema.nullable().optional(),
    version: z.number().int().nonnegative().optional(),
  })
  .refine(
    (value) =>
      value.firstName !== undefined ||
      value.lastName !== undefined ||
      value.gender !== undefined ||
      value.csaId !== undefined,
    { message: "At least one rider field is required" },
  );

export type UpdateRiderInput = z.infer<typeof UpdateRiderInputSchema>;

const EntryPublicFieldsSchema = z.object({
  id: UuidSchema,
  meetingId: UuidSchema,
  riderId: UuidSchema,
  raceNumber: z.string(),
  categoryId: CategoryIdSchema,
  provinceOrClub: z.string(),
  events: z.array(DisciplineSchema),
  firstName: z.string(),
  lastName: z.string(),
  gender: CategoryGenderSchema,
  version: z.number().int(),
  /** Rider row version when entry embeds denormalized rider fields (entry PATCH). */
  riderVersion: z.number().int(),
});

/** Public / live-screen entry: never includes CSA ID (SPEC.md 6.3, 8.2). */
export const EntryPublicResponseSchema = EntryPublicFieldsSchema;

export type EntryPublicResponse = z.infer<typeof EntryPublicResponseSchema>;

/** Official entry view: CSA ID is private official-use only. */
export const EntryOfficialResponseSchema = EntryPublicFieldsSchema.extend({
  csaId: z.string().nullable(),
});

export type EntryOfficialResponse = z.infer<typeof EntryOfficialResponseSchema>;

export const EntriesListResponseSchema = z.object({
  entries: z.array(z.union([EntryOfficialResponseSchema, EntryPublicResponseSchema])),
});

export type EntriesListResponse = z.infer<typeof EntriesListResponseSchema>;

const RiderPublicFieldsSchema = z.object({
  id: UuidSchema,
  firstName: z.string(),
  lastName: z.string(),
  gender: CategoryGenderSchema,
  version: z.number().int(),
});

export const RiderPublicResponseSchema = RiderPublicFieldsSchema;
export type RiderPublicResponse = z.infer<typeof RiderPublicResponseSchema>;

export const RiderOfficialResponseSchema = RiderPublicFieldsSchema.extend({
  csaId: z.string().nullable(),
});
export type RiderOfficialResponse = z.infer<typeof RiderOfficialResponseSchema>;

export const RidersListResponseSchema = z.object({
  riders: z.array(z.union([RiderOfficialResponseSchema, RiderPublicResponseSchema])),
});
export type RidersListResponse = z.infer<typeof RidersListResponseSchema>;
