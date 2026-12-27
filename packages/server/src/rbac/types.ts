import type { OfficialRole, Role } from "@tcs/shared";

/**
 * Authenticated principal attached to a request after session resolution.
 * Token and session revocation/expiry are enforced by the auth layer before
 * `request.auth` is set (`resolveAuthFromSessionId` in `../auth/sessions.ts`,
 * called from `createResolveAuth` in `../auth/resolve.ts`). When resolution
 * returns null, routes respond 401 before RBAC runs.
 * Official roles are never taken from the token; load them from OfficialAssignment.
 */
export type RequestAuth =
  | {
      kind: "system_admin";
      sessionId: string;
      /** Demo-mode overlay role; null/undefined when on the System Admin screen. */
      demoRole?: OfficialRole | null;
    }
  | {
      kind: "official";
      sessionId: string;
      officialId: string;
      meetingId: string;
      tokenId: string;
    };

/** Roles resolved for the current request (from DB or system-admin session). */
export type ResolvedRoles = {
  roles: readonly Role[];
  /** OfficialAssignment roles only; empty for System Admin. */
  officialRoles: readonly OfficialRole[];
};

declare module "fastify" {
  interface FastifyRequest {
    /** Set by auth resolution from the signed session cookie. */
    auth?: RequestAuth;
    /** Set by RBAC guards after loading roles from the database. */
    rbac?: ResolvedRoles;
  }
}
