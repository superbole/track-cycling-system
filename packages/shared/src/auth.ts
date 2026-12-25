import { z } from "zod";
import { OFFICIAL_ROLES, SYSTEM_ADMIN_ROLE } from "./permissions.js";

const OfficialRoleSchema = z.enum(OFFICIAL_ROLES);

/** POST /api/v1/auth/qr body (SPEC.md 6.2). */
export const QrLoginRequestSchema = z.object({
  token: z.string().min(1).max(8192),
  deviceLabel: z.string().min(1).max(200).optional(),
});

export type QrLoginRequest = z.infer<typeof QrLoginRequestSchema>;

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
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Must be a YYYY-MM-DD date"),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Must be a YYYY-MM-DD date"),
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
