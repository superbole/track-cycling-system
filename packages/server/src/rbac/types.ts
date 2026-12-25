import type { OfficialRole, Role } from "@tcs/shared";

/**
 * Authenticated principal attached to a request by session resolution.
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
