import type { FastifyRequest } from "fastify";
import type { RequestAuth } from "../rbac/types.js";

export type { RequestAuth } from "../rbac/types.js";

/**
 * Resolve the caller for a request from the signed session cookie.
 * Returns null/undefined when unauthenticated, expired, or revoked.
 */
export type ResolveAuth = (
  request: FastifyRequest,
) => RequestAuth | null | undefined | Promise<RequestAuth | null | undefined>;
