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
