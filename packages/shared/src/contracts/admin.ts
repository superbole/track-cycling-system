import { z } from "zod";
import { OFFICIAL_ROLES } from "../permissions.js";
import { UuidSchema } from "./common.js";

/** Track lengths allowed on Meeting.track_length_m (SPEC.md 3.2). */
export const ALLOWED_TRACK_LENGTHS_M = [250, 333.33, 457] as const;

export const TrackLengthMSchema = z
  .number()
  .refine((value) => ALLOWED_TRACK_LENGTHS_M.some((allowed) => Math.abs(value - allowed) < 0.001), {
    message: "Must be 250, 333.33 or 457",
  });

const OfficialRoleSchema = z.enum(OFFICIAL_ROLES);

/** Path params for `/api/v1/meetings/:meetingId/...` routes. */
export const MeetingIdParamsSchema = z.object({
  meetingId: UuidSchema,
});

export type MeetingIdParams = z.infer<typeof MeetingIdParamsSchema>;

/** Meeting fields accepted by server createMeeting (SPEC.md 3.2). */
export const CreateMeetingInputSchema = z.object({
  name: z.string().min(1).max(200),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be a YYYY-MM-DD date"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be a YYYY-MM-DD date"),
  venue: z.string().min(1).max(200),
  trackLengthM: TrackLengthMSchema,
  level: z.enum(["national", "provincial"]),
  province: z.string().min(1).max(100).nullable().optional(),
  /** When true, start lists use Rail and Blue band sections (meeting-wide). */
  startListUseRailSides: z.boolean().optional(),
});

export type CreateMeetingInput = z.infer<typeof CreateMeetingInputSchema>;

/** Official + role assignments (SPEC.md 3.2, 5.1). */
export const CreateOfficialInputSchema = z.object({
  meetingId: UuidSchema,
  personName: z.string().min(1).max(200).nullable().optional(),
  roles: z.array(OfficialRoleSchema).min(1),
});

export type CreateOfficialInput = z.infer<typeof CreateOfficialInputSchema>;

/** Body for creating an official under a meeting path (meetingId from URL). */
export const CreateMeetingOfficialBodySchema = z.object({
  personName: z.string().min(1).max(200).nullable().optional(),
  roles: z.array(OfficialRoleSchema).min(1),
});

export type CreateMeetingOfficialBody = z.infer<typeof CreateMeetingOfficialBodySchema>;

/** POST /api/v1/meetings/{id}/tokens/generate (SPEC.md 6.2). */
export const GenerateMeetingTokenBodySchema = z.object({
  officialId: UuidSchema,
});

export type GenerateMeetingTokenBody = z.infer<typeof GenerateMeetingTokenBodySchema>;

export const MeetingResponseSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  venue: z.string(),
  trackLengthM: z.number(),
  level: z.enum(["national", "provincial"]),
  province: z.string().nullable(),
  publishedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  startListUseRailSides: z.boolean(),
  version: z.number().int(),
});

export type MeetingResponse = z.infer<typeof MeetingResponseSchema>;

/** GET /api/v1/meetings — System Admin list. */
export const MeetingsListResponseSchema = z.object({
  meetings: z.array(MeetingResponseSchema),
});

export type MeetingsListResponse = z.infer<typeof MeetingsListResponseSchema>;

export const OfficialResponseSchema = z.object({
  id: UuidSchema,
  meetingId: UuidSchema,
  personName: z.string().nullable(),
  roles: z.array(OfficialRoleSchema),
});

export type OfficialResponse = z.infer<typeof OfficialResponseSchema>;

export const IssuedTokenResponseSchema = z.object({
  id: UuidSchema,
  officialId: UuidSchema,
  meetingId: UuidSchema,
  issuedAt: z.string(),
  expiresAt: z.string(),
  loginUrl: z.string().url(),
  roles: z.array(OfficialRoleSchema),
  name: z.string().nullable(),
  /** Server-rendered QR as SVG markup for print (SPEC.md 2.1). */
  qrSvg: z.string().min(1),
});

export type IssuedTokenResponse = z.infer<typeof IssuedTokenResponseSchema>;

/** GET /api/v1/admin/setup/status — first-run bootstrap (SPEC.md 5.1). */
export const AdminSetupStatusSchema = z.object({
  empty: z.boolean(),
  meetingCount: z.number().int().nonnegative(),
  demoMode: z.boolean(),
  publicUrlConfigured: z.boolean(),
  /** A restore stopped halfway and left an empty database (#577); the server log has the details. */
  restoreInterrupted: z.boolean(),
});

export type AdminSetupStatus = z.infer<typeof AdminSetupStatusSchema>;

/** Exact phrase the System Admin must send to confirm a laptop wipe (SPEC.md 6.2, 8.3). */
export const WIPE_CONFIRMATION_PHRASE = "WIPE THIS LAPTOP";

/** POST /api/v1/admin/wipe request body. */
export const WipeRequestSchema = z.object({
  confirm: z.literal(WIPE_CONFIRMATION_PHRASE),
  /** System Admin password, re-entered so an unattended unlocked session cannot wipe (SPEC.md 5.6). */
  password: z.string().min(1).max(1024),
});

export type WipeRequest = z.infer<typeof WipeRequestSchema>;

/** A copy of the data the app cannot reach, to be wiped separately (SPEC.md 8.3). */
export const WipeUnreachableCopySchema = z.object({
  kind: z.enum(["backup_dir", "cloud_copy"]),
  /** `TCS_BACKUP_DIR` when configured; null for the cloud copy or when unset. */
  location: z.string().nullable(),
  message: z.string(),
});

export type WipeUnreachableCopy = z.infer<typeof WipeUnreachableCopySchema>;

/** POST /api/v1/admin/wipe success response. */
export const WipeResponseSchema = z.object({
  wiped: z.literal(true),
  wipedAt: z.string(),
  removed: z.array(z.string()),
  cannotReach: z.array(WipeUnreachableCopySchema),
  /** True when the server shuts down after replying so it restarts with new keys. */
  restartRequired: z.boolean(),
});

export type WipeResponse = z.infer<typeof WipeResponseSchema>;
