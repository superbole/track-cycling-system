import type { FastifyRequest } from "fastify";
import type { RequestAuth } from "../rbac/types.js";

export type { RequestAuth } from "../rbac/types.js";

/**
 * Resolve the caller for a request.
 * Returns null/undefined when unauthenticated until #5 / #6 wire sessions.
 */
export type ResolveAuth = (
  request: FastifyRequest,
) => RequestAuth | null | undefined | Promise<RequestAuth | null | undefined>;
