import type { FastifyReply, FastifyRequest } from "fastify";
import type { RequestAuth } from "./types.js";

const UNAUTHORIZED = {
  error: {
    code: "unauthorized",
    message: "Authentication required",
  },
} as const;

const FORBIDDEN = {
  error: {
    code: "forbidden",
    message: "System Admin access required",
  },
} as const;

export function isSystemAdmin(auth: RequestAuth | null | undefined): boolean {
  return Boolean(auth?.roles.includes("system_admin"));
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
