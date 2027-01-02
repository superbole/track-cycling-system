import type { FastifyRequest } from "fastify";
import type { SqliteDatabase } from "../db/open.js";
import { readSignedSessionId } from "./cookie.js";
import { requireDeviceProof } from "./device-proof.js";
import { resolveAuthFromSessionId } from "./sessions.js";
import type { ResolveAuth } from "./types.js";

export type CreateResolveAuthOptions = {
  getDb: () => SqliteDatabase;
  sessionSecret: string;
  now?: () => Date;
};

/**
 * Resolve RequestAuth from the signed session cookie on every request.
 * Returns null when unauthenticated, expired, or revoked. Throws a 403 when a write on a
 * device-bound login is not signed by that device.
 */
export function createResolveAuth(options: CreateResolveAuthOptions): ResolveAuth {
  return (request: FastifyRequest) => {
    const sessionId = readSignedSessionId(request, options.sessionSecret);
    if (!sessionId) {
      return null;
    }
    const auth = resolveAuthFromSessionId(
      options.getDb(),
      sessionId,
      options.now ? options.now() : new Date(),
    );
    if (auth) {
      requireDeviceProof(options.getDb(), request, auth);
    }
    return auth;
  };
}

/**
 * Rate-limit key: prefer the verified session id so shared venue Wi-Fi
 * cannot exhaust one official's budget for another (SPEC.md 5.4).
 */
export function sessionOrIpKey(request: FastifyRequest, sessionSecret: string): string {
  const sessionId = readSignedSessionId(request, sessionSecret);
  if (sessionId) {
    return `session:${sessionId}`;
  }
  return `ip:${request.ip}`;
}
