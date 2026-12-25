import {
  AdminLoginRequestSchema,
  AdminSetupStatusSchema,
  AuthMeResponseSchema,
  CreateMeetingInputSchema,
  CreateMeetingOfficialBodySchema,
  DemoSwitchRoleRequestSchema,
  GenerateMeetingTokenBodySchema,
  IssuedTokenResponseSchema,
  MeetingResponseSchema,
  OfficialResponseSchema,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { KeyObject } from "node:crypto";
import type { SqliteDatabase } from "../db/open.js";
import { loginSystemAdmin } from "./admin-login.js";
import { setSessionCookie } from "./cookie.js";
import { switchDemoRole } from "./demo.js";
import { createFailOnlyRateLimiter } from "./fail-rate-limit.js";
import { createAdminPasswordVerifier } from "./password.js";
import { createMeeting, createOfficialWithRoles, type MeetingRow } from "./meetings.js";
import { renderQrSvg } from "./qr-svg.js";
import { isSystemAdmin, requireSystemAdmin } from "./require-system-admin.js";
import { buildAuthMeResponse } from "./sessions.js";
import { issueQrToken } from "./tokens.js";
import type { ResolveAuth } from "./types.js";

export type RegisterAdminRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  sessionSecret: string;
  cookieSecure: boolean;
  adminPassword: string | undefined;
  demoMode: boolean;
  publicUrl: string | undefined;
  qrPrivateKey: KeyObject;
};

class AdminLoginBusyError extends Error {
  constructor() {
    super("admin login verify queue is full");
    this.name = "AdminLoginBusyError";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function sendError(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
): FastifyReply {
  return reply.status(status).send({
    error: { code, message },
  });
}

function clientIp(request: FastifyRequest): string {
  return request.ip || "unknown";
}

function formatZodError(error: {
  issues: Array<{ path: PropertyKey[]; message: string }>;
}): string {
  const first = error.issues[0]!;
  const path = first.path.map(String).join(".") || "body";
  return `${path}: ${first.message}`;
}

async function attachAuth(
  request: FastifyRequest,
  reply: FastifyReply,
  resolveAuth: ResolveAuth,
): Promise<boolean> {
  const auth = await resolveAuth(request);
  if (auth) {
    request.auth = auth;
    return true;
  }
  delete request.auth;
  void reply.status(401).send({
    error: { code: "unauthorized", message: "Authentication required" },
  });
  return false;
}

function meetingToResponse(meeting: MeetingRow) {
  return MeetingResponseSchema.parse({
    id: meeting.id,
    name: meeting.name,
    startDate: meeting.startDate,
    endDate: meeting.endDate,
    venue: meeting.venue,
    trackLengthM: meeting.trackLengthM,
    level: meeting.level,
    province: meeting.province,
    publishedAt: meeting.publishedAt,
    closedAt: meeting.closedAt,
    version: meeting.version,
  });
}

function countMeetings(db: SqliteDatabase): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM Meeting`).get() as { n: number };
  return row.n;
}

function listMeetings(db: SqliteDatabase): MeetingRow[] {
  const rows = db
    .prepare(
      `SELECT id, name, start_date AS startDate, end_date AS endDate, venue,
              track_length_m AS trackLengthM, level, province,
              published_at AS publishedAt, closed_at AS closedAt, version
       FROM Meeting
       ORDER BY start_date ASC, name ASC`,
    )
    .all() as MeetingRow[];
  return rows;
}

/** Admin login, demo mode, and first-run setup routes (SPEC.md 5.1, 5.4, 5.5, 6.2). */
export async function registerAdminRoutes(
  app: FastifyInstance,
  options: RegisterAdminRoutesOptions,
): Promise<void> {
  const adminLoginLimiter = createFailOnlyRateLimiter({
    maxFailures: 10,
    windowMs: 60_000,
  });
  const verifyAdminPassword =
    options.adminPassword !== undefined && options.adminPassword !== ""
      ? createAdminPasswordVerifier(options.adminPassword)
      : undefined;
  // One in-flight scrypt at a time so a password flood cannot stall SSE.
  // Cap the waiting queue so a flood cannot grow memory or delay a real login forever.
  const MAX_PENDING_VERIFIES = 8;
  const LIMITED_SLOWDOWN_MS = 1000;
  let pendingVerifies = 0;
  let verifyChain: Promise<void> = Promise.resolve();
  const verifyOnce = (password: string): Promise<boolean> => {
    if (!verifyAdminPassword) {
      return Promise.resolve(false);
    }
    if (pendingVerifies >= MAX_PENDING_VERIFIES) {
      return Promise.reject(new AdminLoginBusyError());
    }
    pendingVerifies += 1;
    const run = verifyChain.then(() => verifyAdminPassword(password));
    verifyChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      pendingVerifies -= 1;
    });
  };

  app.post("/api/v1/admin/login", async (request, reply) => {
    const ip = clientIp(request);
    const limited = adminLoginLimiter.isLimited(ip);

    const parsed = AdminLoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      if (limited) {
        return sendError(
          reply,
          429,
          "rate_limited",
          "Too many failed login attempts; try again shortly",
        );
      }
      // Do not spend the failure budget on malformed bodies when login is disabled.
      if (options.adminPassword === undefined || options.adminPassword === "") {
        return sendError(
          reply,
          503,
          "admin_login_disabled",
          "System Admin login is not configured",
        );
      }
      adminLoginLimiter.recordFailure(ip);
      return sendError(reply, 400, "bad_request", formatZodError(parsed.error));
    }

    if (!verifyAdminPassword) {
      return sendError(reply, 503, "admin_login_disabled", "System Admin login is not configured");
    }

    // Fail-only limit (SPEC.md 5.4): slow down after the failure budget, but a
    // correct password still signs in so shared venue Wi-Fi cannot lock out
    // System Admin.
    if (limited) {
      await sleep(LIMITED_SLOWDOWN_MS);
    }

    let result;
    try {
      result = await loginSystemAdmin(options.getDb(), verifyOnce, {
        password: parsed.data.password,
        ...(parsed.data.deviceLabel !== undefined ? { deviceLabel: parsed.data.deviceLabel } : {}),
        auditFailures: !limited,
      });
    } catch (error) {
      if (error instanceof AdminLoginBusyError) {
        return sendError(
          reply,
          429,
          "rate_limited",
          "Too many failed login attempts; try again shortly",
        );
      }
      throw error;
    }

    if (!result.ok) {
      if (limited) {
        return sendError(
          reply,
          429,
          "rate_limited",
          "Too many failed login attempts; try again shortly",
        );
      }
      adminLoginLimiter.recordFailure(ip);
      return sendError(reply, result.status, result.code, result.message);
    }

    adminLoginLimiter.clear(ip);

    setSessionCookie(reply, result.session.id, options.sessionSecret, {
      secure: options.cookieSecure,
      maxAgeSeconds: result.maxAgeSeconds,
    });

    return AuthMeResponseSchema.parse(
      buildAuthMeResponse(
        options.getDb(),
        { kind: "system_admin", sessionId: result.session.id, demoRole: null },
        { demoMode: options.demoMode },
      ),
    );
  });

  app.post("/api/v1/admin/demo/switch-role", async (request, reply) => {
    if (!options.demoMode) {
      return sendError(reply, 404, "demo_disabled", "Not found");
    }

    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }

    if (!isSystemAdmin(request.auth)) {
      return sendError(reply, 403, "forbidden", "System Admin access required");
    }

    const parsed = DemoSwitchRoleRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendError(reply, 400, "bad_request", formatZodError(parsed.error));
    }

    const auth = request.auth!;
    const result = switchDemoRole(options.getDb(), {
      sessionId: auth.sessionId,
      target: parsed.data.role,
      demoModeEnabled: options.demoMode,
      isSystemAdmin: true,
    });

    if (!result.ok) {
      return sendError(reply, result.status, result.code, result.message);
    }

    return AuthMeResponseSchema.parse(
      buildAuthMeResponse(
        options.getDb(),
        { kind: "system_admin", sessionId: auth.sessionId, demoRole: result.demoRole },
        { demoMode: options.demoMode },
      ),
    );
  });

  app.get("/api/v1/admin/setup/status", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    const meetingCount = countMeetings(options.getDb());
    return AdminSetupStatusSchema.parse({
      empty: meetingCount === 0,
      meetingCount,
      demoMode: options.demoMode,
      publicUrlConfigured: Boolean(options.publicUrl),
    });
  });

  app.get("/api/v1/meetings", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    return {
      meetings: listMeetings(options.getDb()).map(meetingToResponse),
    };
  });

  app.post("/api/v1/meetings", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    const parsed = CreateMeetingInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendError(reply, 400, "bad_request", formatZodError(parsed.error));
    }

    try {
      const meeting = createMeeting(options.getDb(), parsed.data, {
        actor: { role: "system_admin" },
      });
      return reply.status(201).send(meetingToResponse(meeting));
    } catch (error) {
      return sendError(
        reply,
        400,
        "bad_request",
        error instanceof Error ? error.message : "Unable to create meeting",
      );
    }
  });

  app.post("/api/v1/meetings/:meetingId/officials", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    const meetingId = (request.params as { meetingId: string }).meetingId;
    const parsed = CreateMeetingOfficialBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return sendError(reply, 400, "bad_request", formatZodError(parsed.error));
    }

    try {
      const official = createOfficialWithRoles(
        options.getDb(),
        {
          meetingId,
          roles: parsed.data.roles,
          ...(parsed.data.personName !== undefined ? { personName: parsed.data.personName } : {}),
        },
        { actor: { role: "system_admin" } },
      );
      return reply.status(201).send(
        OfficialResponseSchema.parse({
          id: official.id,
          meetingId: official.meetingId,
          personName: official.personName,
          roles: official.roles,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to create official";
      const status = message === "Meeting not found" ? 404 : 400;
      return sendError(reply, status, status === 404 ? "not_found" : "bad_request", message);
    }
  });

  app.post("/api/v1/meetings/:meetingId/tokens/generate", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    if (!options.publicUrl) {
      return sendError(
        reply,
        503,
        "public_url_required",
        "TCS_PUBLIC_URL must be set to generate QR login links",
      );
    }

    const meetingId = (request.params as { meetingId: string }).meetingId;
    const parsed = GenerateMeetingTokenBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return sendError(reply, 400, "bad_request", formatZodError(parsed.error));
    }

    const official = options
      .getDb()
      .prepare(`SELECT id, meeting_id FROM Official WHERE id = ?`)
      .get(parsed.data.officialId) as { id: string; meeting_id: string } | undefined;

    if (!official || official.meeting_id !== meetingId) {
      return sendError(reply, 404, "not_found", "Official not found in this meeting");
    }

    try {
      const token = await issueQrToken(options.getDb(), options.qrPrivateKey, {
        officialId: official.id,
        publicUrl: options.publicUrl,
        actor: { role: "system_admin" },
      });
      const qrSvg = await renderQrSvg(token.loginUrl);
      return reply.status(201).send(
        IssuedTokenResponseSchema.parse({
          id: token.id,
          officialId: token.officialId,
          meetingId: token.meetingId,
          issuedAt: token.issuedAt,
          expiresAt: token.expiresAt,
          loginUrl: token.loginUrl,
          roles: token.roles,
          name: token.name,
          qrSvg,
        }),
      );
    } catch (error) {
      return sendError(
        reply,
        400,
        "bad_request",
        error instanceof Error ? error.message : "Unable to generate token",
      );
    }
  });
}
