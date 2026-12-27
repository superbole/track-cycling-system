import { decidePermission, type PermissionAction } from "@tcs/shared";
import type { FastifyRequest } from "fastify";

export class AuditActorUnavailableError extends Error {
  constructor() {
    super("Audit actor role is not available for this request");
    this.name = "AuditActorUnavailableError";
  }
}

/**
 * Audit actor for official routes where RBAC already allowed `action`.
 * Fails closed when the granting role cannot be determined.
 */
export function auditActorFromOfficialRequest(
  request: FastifyRequest,
  action: PermissionAction,
): {
  tokenId?: string | null;
  role: string;
  name?: string | null;
} {
  const auth = request.auth;
  const rbac = request.rbac;
  if (!auth) {
    throw new AuditActorUnavailableError();
  }
  if (auth.kind === "system_admin") {
    return { role: "system_admin", tokenId: null };
  }
  const decision = rbac ? decidePermission(rbac.roles, action) : { allowed: false as const };
  if (!decision.allowed) {
    throw new AuditActorUnavailableError();
  }
  return { role: decision.via, tokenId: auth.tokenId };
}
