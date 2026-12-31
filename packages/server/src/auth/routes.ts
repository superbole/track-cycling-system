import { AuthMeResponseSchema, QrLoginRequestSchema } from "@tcs/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { KeyObject } from "node:crypto";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { parseWithSchema, sendApiError } from "../http/index.js";
import { clearSessionCookie, readSignedSessionId, setSessionCookie } from "./cookie.js";
import { createFailOnlyRateLimiter } from "./fail-rate-limit.js";
import { loginWithQrToken } from "./login.js";
import { buildAuthMeResponse, endSession, resolveAuthFromSessionId } from "./sessions.js";
import type { ResolveAuth } from "./types.js";

export type RegisterAuthRoutesOptions = {
  getDb: () => SqliteDatabase;
  publicKey: KeyObject;
  sessionSecret: string;
  cookieSecure: boolean;
  resolveAuth: ResolveAuth;
  /** Whether TCS_DEMO_MODE=true (surfaced on System Admin /me). */
  demoMode?: boolean;
};

function clientIp(request: FastifyRequest): string {
  return request.ip || "unknown";
}

/** Auth routes: QR login, logout, me (SPEC.md 6.2). */
export async function registerAuthRoutes(
  app: FastifyInstance,
  options: RegisterAuthRoutesOptions,
): Promise<void> {
  const loginLimiter = createFailOnlyRateLimiter({
    maxFailures: 30,
    windowMs: 60_000,
  });

  app.post("/api/v1/auth/qr", async (request, reply) => {
    const ip = clientIp(request);
    const limited = loginLimiter.isLimited(ip);

    const validated = parseWithSchema(QrLoginRequestSchema, request.body);
    if (!validated.ok) {
      if (limited) {
        return sendApiError(
          reply,
          429,
          "rate_limited",
          "Too many failed login attempts; try again shortly",
        );
      }
      loginLimiter.recordFailure(ip);
      return sendApiError(reply, 400, "bad_request", validated.message);
    }

    // Always verify first: a valid token must never be locked out by shared-IP
    // failures from other devices (SPEC.md 5.4). After the IP is limited, still
    // verify so a valid token succeeds, but skip failure audit writes.
    const result = await loginWithQrToken(options.getDb(), options.publicKey, {
      token: validated.data.token,
      ...(validated.data.deviceLabel !== undefined
        ? { deviceLabel: validated.data.deviceLabel }
        : {}),
      ...(validated.data.devicePublicKey !== undefined
        ? { devicePublicKey: validated.data.devicePublicKey }
        : {}),
      auditFailures: !limited,
    });

    if (!result.ok) {
      if (limited) {
        return sendApiError(
          reply,
          429,
          "rate_limited",
          "Too many failed login attempts; try again shortly",
        );
      }
      loginLimiter.recordFailure(ip);
      return sendApiError(reply, result.status, result.code, result.message);
    }

    // Valid tokens never consume the fail-only IP budget (SPEC.md 5.4).
    loginLimiter.clear(ip);

    setSessionCookie(reply, result.session.id, options.sessionSecret, {
      secure: options.cookieSecure,
      maxAgeSeconds: result.maxAgeSeconds,
    });

    const body = buildAuthMeResponse(
      options.getDb(),
      {
        kind: "official",
        sessionId: result.session.id,
        officialId: result.officialId,
        meetingId: result.meetingId,
        tokenId: result.tokenId,
      },
      { tokenRoles: result.tokenRoles, demoMode: options.demoMode === true },
    );

    return AuthMeResponseSchema.parse(body);
  });

  app.post("/api/v1/auth/logout", async (request, reply) => {
    const db = options.getDb();
    const sessionId = readSignedSessionId(request, options.sessionSecret);
    if (sessionId) {
      const auth = resolveAuthFromSessionId(db, sessionId);
      endSession(db, sessionId);
      if (auth) {
        writeAuditEntry(db, {
          meetingId: auth.kind === "official" ? auth.meetingId : null,
          actor:
            auth.kind === "official"
              ? { tokenId: auth.tokenId, role: "official" }
              : { role: "system_admin" },
          action: "auth.logout",
          entity: "session",
          entityId: sessionId,
        });
      }
    }

    clearSessionCookie(reply, { secure: options.cookieSecure });
    return reply.status(204).send();
  });

  app.get("/api/v1/auth/me", async (request, reply) => {
    const auth = await options.resolveAuth(request);
    if (!auth) {
      return sendApiError(reply, 401, "unauthorized", "Authentication required");
    }
    request.auth = auth;
    return AuthMeResponseSchema.parse(
      buildAuthMeResponse(options.getDb(), auth, { demoMode: options.demoMode === true }),
    );
  });
}
