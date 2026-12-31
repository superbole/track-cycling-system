import { z } from "zod";
import { OFFICIAL_ROLES } from "../permissions.js";
import { UuidSchema } from "./common.js";
import { IssuedTokenResponseSchema, OfficialResponseSchema } from "./admin.js";

const OfficialRoleSchema = z.enum(OFFICIAL_ROLES);

export const OfficialIdParamsSchema = z.object({
  meetingId: UuidSchema,
  officialId: UuidSchema,
});

export type OfficialIdParams = z.infer<typeof OfficialIdParamsSchema>;

export const TokenIdParamsSchema = z.object({
  tokenId: UuidSchema,
});

export type TokenIdParams = z.infer<typeof TokenIdParamsSchema>;

export const UpdateOfficialBodySchema = z
  .object({
    personName: z.string().min(1).max(200).nullable().optional(),
    roles: z.array(OfficialRoleSchema).min(1).optional(),
  })
  .refine((data) => data.personName !== undefined || data.roles !== undefined, {
    message: "At least one of personName or roles is required",
  });

export type UpdateOfficialBody = z.infer<typeof UpdateOfficialBodySchema>;

export const OfficialTokenSummarySchema = z.object({
  tokenId: UuidSchema,
  issuedAt: z.string(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
  activeSessionCount: z.number().int().nonnegative(),
  lastSeenAt: z.string().nullable(),
  /** True for single-use role slot codes (SPEC.md 5.1). */
  singleUse: z.boolean().optional(),
  /** Optional Race Secretary label for a slot code. */
  label: z.string().nullable().optional(),
  /** When a single-use code was claimed by its first device. */
  claimedAt: z.string().nullable().optional(),
});

export type OfficialTokenSummary = z.infer<typeof OfficialTokenSummarySchema>;

export const OfficialListItemSchema = OfficialResponseSchema.extend({
  token: OfficialTokenSummarySchema.nullable(),
  /** True for the anonymous combined live screen official. */
  isLiveScreen: z.boolean(),
});

export type OfficialListItem = z.infer<typeof OfficialListItemSchema>;

export const OfficialsListResponseSchema = z.object({
  officials: z.array(OfficialListItemSchema),
});

export type OfficialsListResponse = z.infer<typeof OfficialsListResponseSchema>;

export const RevokeTokenBodySchema = z.object({
  reissue: z.boolean().optional(),
  reason: z.string().max(500).nullable().optional(),
});

export type RevokeTokenBody = z.infer<typeof RevokeTokenBodySchema>;

export const RevokeTokenResponseSchema = z.object({
  tokenId: UuidSchema,
  revokedAt: z.string(),
  reissued: IssuedTokenResponseSchema.nullable(),
});

export type RevokeTokenResponse = z.infer<typeof RevokeTokenResponseSchema>;

export const PrintableQrSheetItemSchema = z.object({
  officialId: UuidSchema,
  personName: z.string().nullable(),
  roles: z.array(OfficialRoleSchema),
  isLiveScreen: z.boolean(),
  token: IssuedTokenResponseSchema.nullable(),
});

export type PrintableQrSheetItem = z.infer<typeof PrintableQrSheetItemSchema>;

export const PrintableQrSheetResponseSchema = z.object({
  meetingId: UuidSchema,
  meetingName: z.string(),
  items: z.array(PrintableQrSheetItemSchema),
});

export type PrintableQrSheetResponse = z.infer<typeof PrintableQrSheetResponseSchema>;

/** Most slot codes minted in one request. */
export const MAX_SLOT_CODES_PER_MINT = 20;

/**
 * Label hint shown on the slot-code generation screen (POPIA: store the least
 * information needed).
 */
export const SLOT_CODE_LABEL_HINT =
  "Optional. Use the least information that helps you tell codes apart: a number such as 'Judge 1' or initials. Avoid full names and never enter phone numbers.";

/** POST /api/v1/meetings/{id}/slot-codes (SPEC.md 5.1, 6.2). */
export const MintSlotCodesBodySchema = z
  .object({
    role: OfficialRoleSchema.refine((role) => role !== "live_screen", {
      message: "The live screen keeps its own anonymous token",
    }),
    slots: z.number().int().min(1).max(MAX_SLOT_CODES_PER_MINT),
    /** One optional label per slot; missing entries mean no label. */
    labels: z
      .array(z.string().trim().min(1).max(60).nullable())
      .max(MAX_SLOT_CODES_PER_MINT)
      .optional(),
  })
  .refine((body) => (body.labels?.length ?? 0) <= body.slots, {
    message: "More labels than slots",
    path: ["labels"],
  });

export type MintSlotCodesBody = z.infer<typeof MintSlotCodesBodySchema>;

export const SlotCodeResponseSchema = IssuedTokenResponseSchema.extend({
  label: z.string().nullable(),
});

export type SlotCodeResponse = z.infer<typeof SlotCodeResponseSchema>;

export const MintSlotCodesResponseSchema = z.object({
  codes: z.array(SlotCodeResponseSchema).min(1),
});

export type MintSlotCodesResponse = z.infer<typeof MintSlotCodesResponseSchema>;
