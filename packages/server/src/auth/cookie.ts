import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

export const SESSION_COOKIE_NAME = "tcs_session";

export type SessionCookieOptions = {
  secure: boolean;
  /** Max-Age in seconds; omitted when the cookie is cleared. */
  maxAgeSeconds?: number;
};

/** Sign a session id for the HttpOnly cookie (SPEC.md 2.3, 5.2). */
export function signSessionCookieValue(sessionId: string, secret: string): string {
  const signature = createHmac("sha256", secret).update(sessionId).digest("base64url");
  return `${sessionId}.${signature}`;
}

/**
 * Verify a signed session cookie value with a timing-safe compare.
 * Returns the session id or null when the value is missing/tampered.
 */
export function verifySessionCookieValue(
  value: string | undefined,
  secret: string,
): string | null {
  if (!value) {
    return null;
  }
  const dot = value.indexOf(".");
  if (dot <= 0 || dot === value.length - 1) {
    return null;
  }
  const sessionId = value.slice(0, dot);
  const provided = value.slice(dot + 1);
  if (!sessionId || !provided) {
    return null;
  }

  const expected = createHmac("sha256", secret).update(sessionId).digest("base64url");
  const providedBuf = Buffer.from(provided);
  const expectedBuf = Buffer.from(expected);
  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }
  return sessionId;
}

export function readSignedSessionId(
  request: FastifyRequest,
  secret: string,
): string | null {
  const raw = request.cookies?.[SESSION_COOKIE_NAME];
  return verifySessionCookieValue(raw, secret);
}

export function setSessionCookie(
  reply: FastifyReply,
  sessionId: string,
  secret: string,
  options: SessionCookieOptions,
): void {
  const value = signSessionCookieValue(sessionId, secret);
  void reply.setCookie(SESSION_COOKIE_NAME, value, {
    path: "/",
    httpOnly: true,
    secure: options.secure,
    sameSite: "strict",
    ...(options.maxAgeSeconds !== undefined ? { maxAge: options.maxAgeSeconds } : {}),
  });
}

export function clearSessionCookie(
  reply: FastifyReply,
  options: Pick<SessionCookieOptions, "secure">,
): void {
  void reply.clearCookie(SESSION_COOKIE_NAME, {
    path: "/",
    httpOnly: true,
    secure: options.secure,
    sameSite: "strict",
  });
}
