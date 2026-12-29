import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  AdminSetupStatusSchema,
  ApiErrorResponseSchema,
  AuditListResponseSchema,
  AuthMeResponseSchema,
  HealthResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IssuedTokenResponseSchema,
  MeetingResponseSchema,
  MeetingsListResponseSchema,
  OfficialResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import {
  SESSION_COOKIE_NAME,
  createResolveAuth,
  loadQrSigningKey,
  signSessionCookieValue,
} from "../auth/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";

const ADMIN_PASSWORD = "test-admin-password-not-real";
const PUBLIC_URL = "https://tcs.example.local";
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tcs-contracts-"));
  tempDirs.push(dir);
  return dir;
}

async function openTestDb(): Promise<{
  db: SqliteDatabase;
  sessionSecret: string;
  paths: ReturnType<typeof resolveDataPaths>;
}> {
  const root = makeTempDir();
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "contracts-test-secret" },
  });
  return { db, sessionSecret: "contracts-test-secret", paths };
}

function cookieHeader(sessionId: string, secret: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, secret)}`;
}

function readSetCookieSessionId(setCookie: string | string[] | undefined, secret: string): string {
  const header = Array.isArray(setCookie) ? setCookie.join(",") : String(setCookie ?? "");
  const match = /tcs_session=([^;]+)/.exec(header);
  expect(match).toBeTruthy();
  const value = match![1]!;
  const sessionId = value.slice(0, value.lastIndexOf("."));
  expect(signSessionCookieValue(sessionId, secret)).toBe(value);
  return sessionId;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("shared Zod contracts against live endpoints", () => {
  it("parses health success and API error envelopes", async () => {
    const app = await buildApp({ startedAtMs: Date.now() - 1000 });
    try {
      const health = await app.inject({ method: "GET", url: "/api/v1/health" });
      expect(health.statusCode).toBe(200);
      expect(() => HealthResponseSchema.parse(health.json())).not.toThrow();

      const missing = await app.inject({ method: "GET", url: "/api/v1/nope" });
      expect(missing.statusCode).toBe(404);
      expect(() => ApiErrorResponseSchema.parse(missing.json())).not.toThrow();
    } finally {
      await app.close();
    }
  });

  it("parses auth, admin bootstrap, audit, and validation error responses", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const resolveAuth = createResolveAuth({ getDb: () => db, sessionSecret });
    const app = await buildApp({
      db,
      resolveAuth,
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      adminPassword: ADMIN_PASSWORD,
      demoMode: true,
      publicUrl: PUBLIC_URL,
    });

    try {
      const badQr = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: {},
      });
      expect(badQr.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(badQr.json()).error.code).toBe("bad_request");

      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      expect(login.statusCode).toBe(200);
      const me = AuthMeResponseSchema.parse(login.json());
      expect(me.kind).toBe("system_admin");
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);
      const cookie = cookieHeader(sessionId, sessionSecret);

      const status = await app.inject({
        method: "GET",
        url: "/api/v1/admin/setup/status",
        headers: { cookie },
      });
      expect(status.statusCode).toBe(200);
      expect(() => AdminSetupStatusSchema.parse(status.json())).not.toThrow();

      const meetings = await app.inject({
        method: "GET",
        url: "/api/v1/meetings",
        headers: { cookie },
      });
      expect(meetings.statusCode).toBe(200);
      expect(() => MeetingsListResponseSchema.parse(meetings.json())).not.toThrow();

      const created = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { cookie },
        payload: {
          name: "Contract Meeting",
          startDate: "2026-12-25",
          endDate: "2026-12-26",
          venue: "Synthetic Velodrome",
          trackLengthM: 250,
          level: "national",
        },
      });
      expect(created.statusCode).toBe(201);
      const meeting = MeetingResponseSchema.parse(created.json());

      const badOfficial = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/officials`,
        headers: { cookie },
        payload: { roles: [] },
      });
      expect(badOfficial.statusCode).toBe(400);
      expect(() => ApiErrorResponseSchema.parse(badOfficial.json())).not.toThrow();

      const badMeetingId = await app.inject({
        method: "POST",
        url: "/api/v1/meetings/not-a-uuid/officials",
        headers: { cookie },
        payload: { roles: ["race_secretary"] },
      });
      expect(badMeetingId.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(badMeetingId.json()).error.code).toBe("bad_request");

      const official = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/officials`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "contract-official" },
        payload: { personName: "Synthetic Official", roles: ["race_secretary"] },
      });
      expect(official.statusCode).toBe(201);
      const officialBody = OfficialResponseSchema.parse(official.json());

      const token = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/tokens/generate`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "contract-token" },
        payload: { officialId: officialBody.id },
      });
      expect(token.statusCode).toBe(201);
      expect(() => IssuedTokenResponseSchema.parse(token.json())).not.toThrow();

      const switchRole = await app.inject({
        method: "POST",
        url: "/api/v1/admin/demo/switch-role",
        headers: { cookie },
        payload: { role: "judge" },
      });
      expect(switchRole.statusCode).toBe(200);
      expect(() => AuthMeResponseSchema.parse(switchRole.json())).not.toThrow();

      const audit = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit?limit=10",
        headers: { cookie },
      });
      expect(audit.statusCode).toBe(200);
      expect(() => AuditListResponseSchema.parse(audit.json())).not.toThrow();

      const badAudit = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit?limit=abc",
        headers: { cookie },
      });
      expect(badAudit.statusCode).toBe(400);
      expect(() => ApiErrorResponseSchema.parse(badAudit.json())).not.toThrow();

      const logout = await app.inject({
        method: "POST",
        url: "/api/v1/auth/logout",
        headers: { cookie },
      });
      expect(logout.statusCode).toBe(204);
      expect(logout.body).toBe("");
    } finally {
      await app.close();
      db.close();
    }
  });
});
