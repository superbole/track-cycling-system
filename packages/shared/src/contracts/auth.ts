import { z } from "zod";
import { OFFICIAL_ROLES, SYSTEM_ADMIN_ROLE } from "../permissions.js";

const OfficialRoleSchema = z.enum(OFFICIAL_ROLES);

/**
 * Public half of the device key the browser creates at scan time (WebCrypto
 * ECDSA P-256, non-extractable private key). Registered when a single-use
 * code is claimed (SPEC.md 5.1).
 */
export const DevicePublicKeySchema = z.object({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: z.string().min(1).max(100),
  y: z.string().min(1).max(100),
});

export type DevicePublicKey = z.infer<typeof DevicePublicKeySchema>;

/** POST /api/v1/auth/qr body (SPEC.md 6.2). */
export const QrLoginRequestSchema = z.object({
  token: z.string().min(1).max(8192),
  deviceLabel: z.string().min(1).max(200).optional(),
  /** Required for single-use slot codes; ignored for other tokens. */
  devicePublicKey: DevicePublicKeySchema.optional(),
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

/**
 * POST /api/v1/auth/logout returns 204 No Content (no JSON body).
 * Kept as an explicit schema so clients and tests document the contract.
 */
export const LogoutResponseSchema = z.undefined();

export type LogoutResponse = z.infer<typeof LogoutResponseSchema>;
