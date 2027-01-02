import { DeviceProofError, registerDeviceProofBodyHash } from "./auth/device-proof.js";
import { registerPrivatePathGuard } from "./http/private-paths.js";
import { registerSetupBundleRoutes } from "./setup-bundle/index.js";
import { existsSync } from "node:fs";
import path from "node:path";
import type { KeyObject } from "node:crypto";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { APP_VERSION, HealthResponseSchema, apiErrorResponse } from "@tcs/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { registerAuditRoutes } from "./audit/index.js";
import {
  registerAdminRoutes,
  registerAuthRoutes,
  sessionOrIpKey,
  type ResolveAuth,
} from "./auth/index.js";
import type { SqliteDatabase } from "./db/open.js";
import type { BackupStatusTracker, DataPaths } from "./db/index.js";
import { registerEntryRoutes } from "./entries/index.js";
import { LiveHub, registerLiveRoutes } from "./live/index.js";
import { registerRecordRoutes } from "./records/index.js";
import { registerBrandingRoutes } from "./branding/index.js";
import { registerMeetingRoutes } from "./meetings/index.js";
import { registerRaceRoutes } from "./races/index.js";
import { registerOfficialRoutes } from "./officials/index.js";
import { registerStartListRoutes } from "./start-list/index.js";
import { registerFinishOrderRoutes, registerResultsRoutes } from "./results/index.js";
import { registerSignOffRoutes } from "./sign-off/index.js";
import { registerPointsRaceRoutes } from "./points-race/index.js";
import { logMissingAuthConfiguration } from "./app-auth-warnings.js";
import { registerSecurityHeaders } from "./security-headers.js";

export type BuildAppOptions = {
  /** Absolute path to the built PWA (`packages/web/dist`). */
  webDistPath?: string;
  /** Process start time used for uptime (ms since epoch). */
  startedAtMs?: number;
  /** Open SQLite connection; required for admin audit and auth routes. */
  db?: SqliteDatabase;
  /**
   * Resolve the caller for permission checks.
   * Defaults to unauthenticated when omitted.
   */
  resolveAuth?: ResolveAuth;
  /** HMAC secret for the signed session cookie. Required with `db` for auth. */
  sessionSecret?: string;
  /** Ed25519 public key for QR token verification. Required with `db` for auth. */
  qrPublicKey?: KeyObject;
  /** Ed25519 private key for issuing QR tokens (admin first-setup). */
  qrPrivateKey?: KeyObject;
  /** Secure flag for Set-Cookie (false for local HTTP / tests). */
  cookieSecure?: boolean;
  /**
   * Reverse proxy whose forwarded client IP is trusted (SPEC.md 5.4).
   * Unset means forwarded headers are ignored.
   */
  trustProxy?: string;
  /** TCS_ADMIN_PASSWORD; unset/undefined disables admin login. */
  adminPassword?: string | undefined;
  /** True only when TCS_DEMO_MODE === "true". */
  demoMode?: boolean;
  /** TCS_PUBLIC_URL for QR login links. */
  publicUrl?: string | undefined;
  /**
   * Data locations; enables POST /api/v1/admin/wipe and the backup taken
   * after each sign-off (SPEC.md 2.4). Unset skips both.
   */
  dataPaths?: DataPaths | undefined;
  /** Called after a wipe reply is sent (the server restarts to load new keys). */
  onWiped?: () => void;
  /** Live-update hub; a fresh one (new event-id prefix) is made per app start when omitted. */
  liveHub?: LiveHub;
  /** Test hook: SSE heartbeat period in ms (default 15 000). */
  liveHeartbeatIntervalMs?: number;
  /** Backup health for GET /api/v1/admin/backup/status. */
  /** Backup health for the System Admin; every backup the app takes reports to it. */
  backupStatus?: BackupStatusTracker;
};

const NOT_FOUND_BODY = apiErrorResponse("not_found", "Not found");

function requestPathname(url: string): string {
  return url.split("?")[0] ?? url;
}

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function looksLikeStaticAsset(pathname: string): boolean {
  return path.extname(pathname) !== "";
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const startedAtMs = options.startedAtMs ?? Date.now();
  const resolveAuth = options.resolveAuth ?? (() => null);
  const cookieSecure = options.cookieSecure ?? true;
  const app = Fastify({
    logger: false,
    ...(options.trustProxy ? { trustProxy: options.trustProxy } : {}),
  });

  // Before any route: routes registered earlier would keep the framework's own error reply.
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof DeviceProofError) {
      return reply.status(error.statusCode).send(apiErrorResponse(error.code, error.message));
    }

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "FST_ERR_CTP_BODY_TOO_LARGE"
    ) {
      return reply
        .status(413)
        .send(apiErrorResponse("payload_too_large", "Request body is too large"));
    }

    const statusCode =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : 500;

    if (statusCode >= 500) {
      return reply.status(500).send(apiErrorResponse("internal_error", "Internal server error"));
    }

    return reply
      .status(statusCode)
      .send(
        apiErrorResponse(
          statusCode === 404
            ? "not_found"
            : statusCode === 413
              ? "payload_too_large"
              : "bad_request",
          error instanceof Error ? error.message : "Request failed",
        ),
      );
  });

  registerSecurityHeaders(app);
  registerPrivatePathGuard(app);
  await app.register(cookie);
  registerDeviceProofBodyHash(app);

  app.get("/api/v1/health", async () => {
    const payload = HealthResponseSchema.parse({
      status: "ok",
      version: APP_VERSION,
      revision: process.env.TCS_REVISION?.trim() || undefined,
      uptime: (Date.now() - startedAtMs) / 1000,
    });
    return payload;
  });

  if (options.db) {
    const db = options.db;
    const sessionSecret = options.sessionSecret;
    const qrPublicKey = options.qrPublicKey;
    const qrPrivateKey = options.qrPrivateKey;
    const demoMode = options.demoMode === true;

    // First, so its onResponse hook sees every write route registered below.
    await registerLiveRoutes(app, {
      getDb: () => db,
      resolveAuth,
      hub: options.liveHub ?? new LiveHub(),
      demoMode,
      ...(options.liveHeartbeatIntervalMs !== undefined
        ? { heartbeatIntervalMs: options.liveHeartbeatIntervalMs }
        : {}),
    });

    logMissingAuthConfiguration({ db, sessionSecret, qrPublicKey });

    // Per-route only: SPEC.md 5.4 / 8.1 — never a global IP lockout on venue Wi-Fi.
    await app.register(rateLimit, {
      global: false,
      max: 120,
      timeWindow: "1 minute",
      keyGenerator: (request) =>
        sessionSecret ? sessionOrIpKey(request, sessionSecret) : request.ip,
    });

    if (sessionSecret && qrPublicKey) {
      await registerAuthRoutes(app, {
        getDb: () => db,
        publicKey: qrPublicKey,
        sessionSecret,
        cookieSecure,
        resolveAuth,
        demoMode,
      });
    }

    if (sessionSecret && qrPrivateKey) {
      await registerAdminRoutes(app, {
        getDb: () => db,
        resolveAuth,
        sessionSecret,
        cookieSecure,
        adminPassword: options.adminPassword,
        demoMode,
        publicUrl: options.publicUrl,
        qrPrivateKey,
        ...(options.dataPaths !== undefined ? { dataPaths: options.dataPaths } : {}),
        ...(options.onWiped !== undefined ? { onWiped: options.onWiped } : {}),
        backupStatus: options.backupStatus,
      });

      await registerOfficialRoutes(app, {
        getDb: () => db,
        resolveAuth,
        demoMode,
        publicUrl: options.publicUrl,
        qrPrivateKey,
      });
    }

    await registerAuditRoutes(app, {
      db,
      resolveAuth,
      ...(sessionSecret !== undefined ? { sessionSecret } : {}),
    });

    const routeOpts = { getDb: () => db, resolveAuth, demoMode };

    await registerMeetingRoutes(app, routeOpts);

    await registerBrandingRoutes(app, routeOpts);

    await registerEntryRoutes(app, routeOpts);

    await registerRaceRoutes(app, routeOpts);

    await registerStartListRoutes(app, routeOpts);

    await registerResultsRoutes(app, routeOpts);

    await registerFinishOrderRoutes(app, routeOpts);

    await registerPointsRaceRoutes(app, routeOpts);

    await registerSignOffRoutes(app, {
      ...routeOpts,
      dataPaths: options.dataPaths,
      backupStatus: options.backupStatus,
    });

    await registerRecordRoutes(app, routeOpts);

    await registerSetupBundleRoutes(app, routeOpts);
  }

  const webDistPath = options.webDistPath;
  const servingWeb = Boolean(webDistPath && existsSync(webDistPath));

  if (servingWeb && webDistPath) {
    await app.register(fastifyStatic, {
      root: webDistPath,
      wildcard: false,
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const pathname = requestPathname(request.url);
    const canSpaFallback =
      servingWeb &&
      (request.method === "GET" || request.method === "HEAD") &&
      !isApiPath(pathname) &&
      !looksLikeStaticAsset(pathname);

    if (canSpaFallback) {
      return reply.sendFile("index.html");
    }

    return reply.status(404).send(NOT_FOUND_BODY);
  });

  return app;
}

export function defaultWebDistPath(): string {
  return path.resolve(import.meta.dirname, "../../web/dist");
}
