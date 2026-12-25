import { z } from "zod";
import { OFFICIAL_ROLES, SYSTEM_ADMIN_ROLE } from "./permissions.js";

const OfficialRoleSchema = z.enum(OFFICIAL_ROLES);

/** POST /api/v1/auth/qr body (SPEC.md 6.2). */
export const QrLoginRequestSchema = z.object({
  token: z.string().min(1).max(8192),
  deviceLabel: z.string().min(1).max(200).optional(),
});

export type QrLoginRequest = z.infer<typeof QrLoginRequestSchema>;

/** POST /api/v1/admin/login body (SPEC.md 5.4, 6.2). */
export const AdminLoginRequestSchema = z.object({
  password: z.string().min(1).max(1024),
  deviceLabel: z.string().min(1).max(200).optional(),
});

export type AdminLoginRequest = z.infer<typeof AdminLoginRequestSchema>;

/**
 * POST /api/v1/admin/demo/switch-role body (SPEC.md 5.5, 6.2).
 * Pass an official role to enter that screen, or `system_admin` to exit demo.
 */
export const DemoSwitchRoleRequestSchema = z.object({
  role: z.union([OfficialRoleSchema, z.literal(SYSTEM_ADMIN_ROLE)]),
});

export type DemoSwitchRoleRequest = z.infer<typeof DemoSwitchRoleRequestSchema>;

const OfficialSessionResponseSchema = z.object({
  kind: z.literal("official"),
  sessionId: z.string().min(1),
  meetingId: z.string().min(1),
  officialId: z.string().min(1),
  tokenId: z.string().min(1),
  name: z.string().nullable(),
  /** Current roles from OfficialAssignment (authority). */
  roles: z.array(OfficialRoleSchema),
  /** Roles embedded in the QR token (display only). */
  tokenRoles: z.array(OfficialRoleSchema),
});

const SystemAdminSessionResponseSchema = z.object({
  kind: z.literal("system_admin"),
  sessionId: z.string().min(1),
  roles: z.tuple([z.literal(SYSTEM_ADMIN_ROLE)]),
  /** Whether TCS_DEMO_MODE=true on the server. */
  demoMode: z.boolean(),
  /**
   * Official role screen currently open in demo mode, or null when viewing
   * System Admin. Underlying session remains System Admin either way.
   */
  demoRole: OfficialRoleSchema.nullable(),
});

/** GET /api/v1/auth/me and successful login response. */
export const AuthMeResponseSchema = z.discriminatedUnion("kind", [
  OfficialSessionResponseSchema,
  SystemAdminSessionResponseSchema,
]);

export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

/** Meeting fields accepted by server createMeeting (SPEC.md 3.2). */
export const CreateMeetingInputSchema = z.object({
  name: z.string().min(1).max(200),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be a YYYY-MM-DD date"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be a YYYY-MM-DD date"),
  venue: z.string().min(1).max(200),
  trackLengthM: z.number().positive().max(1000),
  level: z.enum(["national", "provincial"]),
  province: z.string().min(1).max(100).nullable().optional(),
});

export type CreateMeetingInput = z.infer<typeof CreateMeetingInputSchema>;

/** Official + role assignments (SPEC.md 3.2, 5.1). */
export const CreateOfficialInputSchema = z.object({
  meetingId: z.string().uuid(),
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
  officialId: z.string().uuid(),
});

export type GenerateMeetingTokenBody = z.infer<typeof GenerateMeetingTokenBodySchema>;

export const MeetingResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  venue: z.string(),
  trackLengthM: z.number(),
  level: z.enum(["national", "provincial"]),
  province: z.string().nullable(),
  publishedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  version: z.number().int(),
});

export type MeetingResponse = z.infer<typeof MeetingResponseSchema>;

export const OfficialResponseSchema = z.object({
  id: z.string().uuid(),
  meetingId: z.string().uuid(),
  personName: z.string().nullable(),
  roles: z.array(OfficialRoleSchema),
});

export type OfficialResponse = z.infer<typeof OfficialResponseSchema>;

export const IssuedTokenResponseSchema = z.object({
  id: z.string().uuid(),
  officialId: z.string().uuid(),
  meetingId: z.string().uuid(),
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
});

export type AdminSetupStatus = z.infer<typeof AdminSetupStatusSchema>;
