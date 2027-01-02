import path from "node:path";
import {
  AdminLoginRequestSchema,
  AdminSetupStatusSchema,
  AuthMeResponseSchema,
  BackupStatusResponseSchema,
  CreateMeetingInputSchema,
  DemoSwitchRoleRequestSchema,
  MeetingResponseSchema,
  MeetingsListResponseSchema,
  WipeRequestSchema,
  WipeResponseSchema,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { KeyObject } from "node:crypto";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import type { DataPaths } from "../db/paths.js";
import { createBackup, type BackupStatusTracker } from "../db/index.js";
import { isRestoreInterrupted } from "../db/interrupted-restore.js";
import { wipeLaptop } from "../db/wipe.js";
import {
  mapHttpClientError,
  parseWithSchema,
  sendApiError,
  validateRequest,
} from "../http/index.js";
import { MeetingUpdateError, PublishMeetingError } from "./meetings.js";
import { loginSystemAdmin } from "./admin-login.js";
import { setSessionCookie } from "./cookie.js";
import { switchDemoRole } from "./demo.js";
import { createFailOnlyRateLimiter } from "./fail-rate-limit.js";
import { createAdminPasswordVerifier } from "./password.js";
import { createMeeting, type MeetingRow } from "./meetings.js";
import { isSystemAdmin, requireSystemAdmin } from "./require-system-admin.js";
import { buildAuthMeResponse } from "./sessions.js";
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
  /** Data locations for POST /api/v1/admin/wipe. Wipe returns 503 when unset. */
  dataPaths?: DataPaths;
  /** Called after a wipe reply is sent; the real server shuts down to reload new keys. */
  onWiped?: () => void;
  /** Current backup health for the System Admin warning (SPEC.md 2.3, 2.4). */
  backupStatus?: BackupStatusTracker | undefined;
};

class AdminLoginBusyError extends Error {
  constructor() {
    super("admin login verify queue is full");
    this.name = "AdminLoginBusyError";
  }
}

type MappedAdminWriteError = {
  status: number;
  code: string;
  message: string;
  logMessage?: string;
};

function mapAdminWriteError(error: unknown): MappedAdminWriteError | undefined {
  if (error instanceof MeetingUpdateError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  if (error instanceof PublishMeetingError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  return mapHttpClientError(error);
}

function handleAdminWriteFailure(
  reply: FastifyReply,
  error: unknown,
  log: (message: string, cause: unknown) => void,
): FastifyReply {
  const mapped = mapAdminWriteError(error);
  if (mapped) {
    return sendApiError(reply, mapped.status, mapped.code, mapped.message);
  }
  log("Unexpected System Admin write failure", error);
  return sendApiError(reply, 500, "internal_error", "Internal server error");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function clientIp(request: FastifyRequest): string {
  return request.ip || "unknown";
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
  sendApiError(reply, 401, "unauthorized", "Authentication required");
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
    startListUseRailSides: Boolean(meeting.startListUseRailSides),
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

    const parsed = parseWithSchema(AdminLoginRequestSchema, request.body);
    if (!parsed.ok) {
      if (limited) {
        return sendApiError(
          reply,
          429,
          "rate_limited",
          "Too many failed login attempts; try again shortly",
        );
      }
      // Do not spend the failure budget on malformed bodies when login is disabled.
      if (options.adminPassword === undefined || options.adminPassword === "") {
        return sendApiError(
          reply,
          503,
          "admin_login_disabled",
          "System Admin login is not configured",
        );
      }
      adminLoginLimiter.recordFailure(ip);
      return sendApiError(reply, 400, "bad_request", parsed.message);
    }

    if (!verifyAdminPassword) {
      return sendApiError(
        reply,
        503,
        "admin_login_disabled",
        "System Admin login is not configured",
      );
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
        return sendApiError(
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
        return sendApiError(
          reply,
          429,
          "rate_limited",
          "Too many failed login attempts; try again shortly",
        );
      }
      adminLoginLimiter.recordFailure(ip);
      return sendApiError(reply, result.status, result.code, result.message);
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
      return sendApiError(reply, 404, "demo_disabled", "Not found");
    }

    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }

    if (!isSystemAdmin(request.auth)) {
      return sendApiError(reply, 403, "forbidden", "System Admin access required");
    }

    const parsed = validateRequest(DemoSwitchRoleRequestSchema, request.body, reply);
    if (!parsed.ok) {
      return parsed.response;
    }

    const auth = request.auth!;
    const result = switchDemoRole(options.getDb(), {
      sessionId: auth.sessionId,
      target: parsed.data.role,
      demoModeEnabled: options.demoMode,
      isSystemAdmin: true,
    });

    if (!result.ok) {
      return sendApiError(reply, result.status, result.code, result.message);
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
      restoreInterrupted: options.dataPaths
        ? isRestoreInterrupted(options.dataPaths, options.getDb())
        : false,
    });
  });

  app.get("/api/v1/admin/backup/status", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    return BackupStatusResponseSchema.parse(
      options.backupStatus?.get() ?? {
        warnings: [],
        lastBackupAt: null,
        lastSecondaryCopyAt: null,
      },
    );
  });

  // Back up now (SPEC.md 6.2), so the admin can clear a warning without waiting for the timer.
  app.post("/api/v1/admin/backup", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }
    const { dataPaths, backupStatus } = options;
    if (!dataPaths || !backupStatus) {
      return sendApiError(reply, 503, "backup_unavailable", "Backup is not available here");
    }

    const audit = (after: Record<string, unknown>) =>
      writeAuditEntry(options.getDb(), {
        meetingId: null,
        actor: { role: "system_admin" },
        action: "admin.backup",
        entity: "database",
        entityId: "backup",
        after,
      });
    try {
      const result = await createBackup({ paths: dataPaths, db: options.getDb() });
      backupStatus.recordBackup(result);
      audit({
        bundle: path.basename(result.bundlePath),
        secondDisk: result.secondaryPath !== undefined,
        ...(result.secondaryWarningCode ? { warning: result.secondaryWarningCode } : {}),
      });
    } catch (error) {
      request.log.error({ err: error }, "Manual backup failed");
      backupStatus.recordFailure(error);
      audit({ failed: true });
      return sendApiError(reply, 500, "backup_failed", "The backup failed. Check free space.");
    }
    return BackupStatusResponseSchema.parse(backupStatus.get());
  });

  app.get("/api/v1/meetings", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    return MeetingsListResponseSchema.parse({
      meetings: listMeetings(options.getDb()).map(meetingToResponse),
    });
  });

  app.post("/api/v1/meetings", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    const parsed = validateRequest(CreateMeetingInputSchema, request.body, reply);
    if (!parsed.ok) {
      return parsed.response;
    }

    try {
      const meeting = createMeeting(options.getDb(), parsed.data, {
        actor: { role: "system_admin" },
      });
      return reply.status(201).send(meetingToResponse(meeting));
    } catch (error) {
      return handleAdminWriteFailure(reply, error, (_message, cause) => {
        console.error(_message, cause);
      });
    }
  });

  // SPEC.md 5.6, 6.2, 8.3: System Admin only; the body must carry the confirmation phrase and the admin password.
  app.post("/api/v1/admin/wipe", async (request, reply) => {
    if (!(await attachAuth(request, reply, options.resolveAuth))) {
      return;
    }
    await requireSystemAdmin(request, reply);
    if (reply.sent) {
      return;
    }

    const parsed = validateRequest(WipeRequestSchema, request.body, reply);
    if (!parsed.ok) {
      return parsed.response;
    }

    if (!options.dataPaths || !verifyAdminPassword) {
      return sendApiError(reply, 503, "wipe_unavailable", "Wipe is not available on this server");
    }

    // SPEC.md 5.6: re-enter the System Admin password. Failures share the login
    // failure budget (by IP); nothing is wiped. Like admin login (5.4), a spent budget
    // slows the check down but still accepts the correct password.
    const ip = clientIp(request);
    const limited = adminLoginLimiter.isLimited(ip);
    if (limited) {
      await sleep(LIMITED_SLOWDOWN_MS);
    }
    let passwordOk: boolean;
    try {
      passwordOk = await verifyOnce(parsed.data.password);
    } catch (error) {
      if (error instanceof AdminLoginBusyError) {
        return sendApiError(
          reply,
          429,
          "rate_limited",
          "Too many failed password attempts; try again shortly",
        );
      }
      throw error;
    }
    if (!passwordOk) {
      // Not recorded again once limited, so the audit log cannot be flooded.
      if (limited) {
        return sendApiError(
          reply,
          429,
          "rate_limited",
          "Password is incorrect; nothing was wiped. Too many failed attempts; try again shortly",
        );
      }
      adminLoginLimiter.recordFailure(ip);
      writeAuditEntry(options.getDb(), {
        meetingId: null,
        actor: { role: "system_admin" },
        action: "admin.wipe_failed",
        entity: "database",
        entityId: "wipe",
        after: { code: "invalid_password" },
      });
      return sendApiError(
        reply,
        403,
        "invalid_password",
        "Password is incorrect; nothing was wiped",
      );
    }
    adminLoginLimiter.clear(ip);

    let result;
    try {
      result = wipeLaptop({ paths: options.dataPaths, db: options.getDb() });
    } catch (error) {
      console.error("Laptop wipe failed", error);
      return sendApiError(reply, 500, "internal_error", "Internal server error");
    }

    const onWiped = options.onWiped;
    const body = WipeResponseSchema.parse({
      wiped: true,
      ...result,
      restartRequired: onWiped !== undefined,
    });
    if (onWiped) {
      reply.raw.once("finish", () => {
        setImmediate(onWiped);
      });
    }
    return reply.send(body);
  });
}
