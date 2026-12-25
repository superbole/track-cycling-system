import { apiErrorResponse } from "@tcs/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { RequestAuth } from "../rbac/types.js";

const UNAUTHORIZED = apiErrorResponse("unauthorized", "Authentication required");
const FORBIDDEN = apiErrorResponse("forbidden", "System Admin access required");

export function isSystemAdmin(auth: RequestAuth | null | undefined): boolean {
  return auth?.kind === "system_admin";
}

/** Reject unauthenticated (401) and non–System Admin (403) callers. */
export async function requireSystemAdmin(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> {
  if (!request.auth) {
    return reply.status(401).send(UNAUTHORIZED);
  }

  if (!isSystemAdmin(request.auth)) {
    return reply.status(403).send(FORBIDDEN);
  }
}
