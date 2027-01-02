import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BackupStatusResponseSchema, IDEMPOTENCY_KEY_HEADER } from "@tcs/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as qrSvg from "./qr-svg.js";
import { listAuditEntries } from "../audit/index.js";
import { buildApp } from "../app.js";
import {
  createBackupStatusTracker,
  initDatabase,
  resolveDataPaths,
  type SqliteDatabase,
} from "../db/index.js";
import {
  SESSION_COOKIE_NAME,
  adminPasswordsEqual,
  createAdminPasswordVerifier,
  createOfficialSession,
  createResolveAuth,
  createSystemAdminSession,
  issueQrToken,
  loadQrSigningKey,
  loginSystemAdmin,
  setSessionDemoRole,
  signSessionCookieValue,
  switchDemoRole,
} from "./index.js";
import { createMeeting, createOfficialWithRoles } from "./meetings.js";

const PUBLIC_URL = "https://tcs.example.local";
const ADMIN_PASSWORD = "test-admin-password-not-real";
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tcs-admin-"));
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
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "admin-test-secret" },
  });
  return { db, sessionSecret: "admin-test-secret", paths };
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

describe("adminPasswordsEqual", () => {
  it("compares scrypt-derived keys in constant time", async () => {
    await expect(adminPasswordsEqual("same", "same")).resolves.toBe(true);
    await expect(adminPasswordsEqual("short", "longer-password")).resolves.toBe(false);
    await expect(adminPasswordsEqual("", "x")).resolves.toBe(false);
  });
});

describe("switchDemoRole guards", () => {
  it("rejects disabled demo mode, non-admin callers, and invalid targets", async () => {
    const { db } = await openTestDb();
    try {
      const session = createSystemAdminSession(db);
      expect(
        switchDemoRole(db, {
          sessionId: session.id,
          target: "judge",
          demoModeEnabled: false,
          isSystemAdmin: true,
        }),
      ).toMatchObject({ ok: false, status: 404, code: "demo_disabled" });

      expect(
        switchDemoRole(db, {
          sessionId: session.id,
          target: "judge",
          demoModeEnabled: true,
          isSystemAdmin: false,
        }),
      ).toMatchObject({ ok: false, status: 403, code: "forbidden" });

      expect(
        switchDemoRole(db, {
          sessionId: session.id,
          target: "not-a-role" as "judge",
          demoModeEnabled: true,
          isSystemAdmin: true,
        }),
      ).toMatchObject({ ok: false, status: 404, code: "not_found" });
    } finally {
      db.close();
    }
  });
});

describe("loginSystemAdmin", () => {
  it("fails closed when password is unset", async () => {
    const { db } = await openTestDb();
    try {
      const result = await loginSystemAdmin(db, undefined, { password: "anything" });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(503);
        expect(result.code).toBe("admin_login_disabled");
      }
      expect(listAuditEntries(db, { action: "auth.login" }).total).toBe(0);
    } finally {
      db.close();
    }
  });

  it("rejects wrong passwords and audits the failure", async () => {
    const { db } = await openTestDb();
    try {
      const result = await loginSystemAdmin(db, createAdminPasswordVerifier(ADMIN_PASSWORD), {
        password: "wrong",
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(401);
      }
      expect(listAuditEntries(db, { action: "auth.login_failed" }).total).toBe(1);
      expect(listAuditEntries(db, { action: "auth.login" }).total).toBe(0);
    } finally {
      db.close();
    }
  });

  it("skips failure audit when auditFailures is false", async () => {
    const { db } = await openTestDb();
    try {
      const result = await loginSystemAdmin(db, createAdminPasswordVerifier(ADMIN_PASSWORD), {
        password: "wrong",
        auditFailures: false,
      });
      expect(result.ok).toBe(false);
      expect(listAuditEntries(db, { action: "auth.login_failed" }).total).toBe(0);
    } finally {
      db.close();
    }
  });

  it("creates a System Admin session and audits success", async () => {
    const { db } = await openTestDb();
    try {
      const result = await loginSystemAdmin(db, createAdminPasswordVerifier(ADMIN_PASSWORD), {
        password: ADMIN_PASSWORD,
        deviceLabel: "Laptop",
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.session.token_id).toBeNull();
      expect(listAuditEntries(db, { action: "auth.login" }).total).toBe(1);
      expect(listAuditEntries(db, { action: "auth.login" }).entries[0]?.actorRole).toBe(
        "system_admin",
      );
    } finally {
      db.close();
    }
  });
});

describe("POST /api/v1/admin/login", () => {
  it("returns 503 when admin password is unset", async () => {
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
    });
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: "anything" },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe("admin_login_disabled");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("sets a session cookie and returns system_admin me payload", async () => {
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
      demoMode: false,
    });
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.kind).toBe("system_admin");
      expect(body.demoMode).toBe(false);
      expect(body.demoRole).toBeNull();
      const sessionId = readSetCookieSessionId(response.headers["set-cookie"], sessionSecret);

      const me = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: cookieHeader(sessionId, sessionSecret) },
      });
      expect(me.statusCode).toBe(200);
      expect(me.json().kind).toBe("system_admin");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rate-limits failed attempts without writing further login_failed audits", async () => {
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
    });
    try {
      for (let i = 0; i < 10; i += 1) {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/admin/login",
          remoteAddress: "10.1.2.3",
          payload: { password: "wrong" },
        });
        expect(response.statusCode).toBe(401);
      }
      expect(listAuditEntries(db, { action: "auth.login_failed" }).total).toBe(10);

      const limitedStarted = Date.now();
      const limited = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        remoteAddress: "10.1.2.3",
        payload: { password: "wrong" },
      });
      expect(limited.statusCode).toBe(429);
      expect(Date.now() - limitedStarted).toBeGreaterThanOrEqual(900);
      expect(listAuditEntries(db, { action: "auth.login_failed" }).total).toBe(10);

      const otherIp = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        remoteAddress: "10.1.2.4",
        payload: { password: ADMIN_PASSWORD },
      });
      expect(otherIp.statusCode).toBe(200);

      // SPEC.md 5.4: count failures only; a correct password is not locked out.
      const correctWhileLimited = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        remoteAddress: "10.1.2.3",
        payload: { password: ADMIN_PASSWORD },
      });
      expect(correctWhileLimited.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  }, 15_000);

  it("does not block QR login while the admin limiter is tripped", async () => {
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
      publicUrl: PUBLIC_URL,
    });
    try {
      for (let i = 0; i < 10; i += 1) {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/admin/login",
          remoteAddress: "10.4.5.6",
          payload: { password: "wrong" },
        });
        expect(response.statusCode).toBe(401);
      }

      const meeting = createMeeting(db, {
        name: "QR Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Official One",
        roles: ["judge"],
      });
      const token = await issueQrToken(db, keys.privateKey, {
        officialId: official.id,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      });
      const qrLogin = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        remoteAddress: "10.4.5.6",
        payload: { token: token.compact },
      });
      expect(qrLogin.statusCode).toBe(200);
      expect(qrLogin.json().kind).toBe("official");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects admin login floods once the verify queue is full", async () => {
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
    });
    try {
      const responses = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          app.inject({
            method: "POST",
            url: "/api/v1/admin/login",
            remoteAddress: `10.8.0.${index + 1}`,
            payload: { password: "wrong" },
          }),
        ),
      );
      expect(responses.some((response) => response.statusCode === 429)).toBe(true);
      expect(responses.some((response) => response.statusCode === 401)).toBe(true);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("demo mode switch-role", () => {
  it("returns 404 when demo mode is disabled", async () => {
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
      demoMode: false,
    });
    try {
      const admin = createSystemAdminSession(db);
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/demo/switch-role",
        headers: { cookie: cookieHeader(admin.id, sessionSecret) },
        payload: { role: "judge" },
      });
      expect(response.statusCode).toBe(404);
      expect(listAuditEntries(db, { action: "demo.switch_role" }).total).toBe(0);

      setSessionDemoRole(db, admin.id, "judge");
      const me = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: cookieHeader(admin.id, sessionSecret) },
      });
      expect(me.statusCode).toBe(200);
      expect(me.json().demoMode).toBe(false);
      expect(me.json().demoRole).toBeNull();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("forbids non-admin sessions when demo mode is on", async () => {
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
      const meeting = createMeeting(db, {
        name: "Demo Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Official One",
        roles: ["judge"],
      });
      const token = await issueQrToken(db, keys.privateKey, {
        officialId: official.id,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      });
      const session = createOfficialSession(db, {
        tokenId: token.id,
        expiresAt: token.expiresAt,
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/demo/switch-role",
        headers: { cookie: cookieHeader(session.id, sessionSecret) },
        payload: { role: "pc" },
      });
      expect(response.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("lets System Admin switch roles and back with audit rows", async () => {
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
    });
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);
      const cookie = cookieHeader(sessionId, sessionSecret);

      const intoJudge = await app.inject({
        method: "POST",
        url: "/api/v1/admin/demo/switch-role",
        headers: { cookie },
        payload: { role: "judge" },
      });
      expect(intoJudge.statusCode).toBe(200);
      expect(intoJudge.json()).toMatchObject({
        kind: "system_admin",
        demoMode: true,
        demoRole: "judge",
      });

      const me = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie },
      });
      expect(me.json().demoRole).toBe("judge");

      const back = await app.inject({
        method: "POST",
        url: "/api/v1/admin/demo/switch-role",
        headers: { cookie },
        payload: { role: "system_admin" },
      });
      expect(back.statusCode).toBe(200);
      expect(back.json().demoRole).toBeNull();

      const audits = listAuditEntries(db, { action: "demo.switch_role" });
      expect(audits.total).toBe(2);
      expect(audits.entries.every((entry) => entry.actorRole === "system_admin")).toBe(true);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("first-run bootstrap", () => {
  it("serves backup warnings to System Admin only", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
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
      publicUrl: PUBLIC_URL,
      demoMode: false,
      backupStatus: createBackupStatusTracker(paths),
    });
    try {
      const anonymous = await app.inject({ method: "GET", url: "/api/v1/admin/backup/status" });
      expect(anonymous.statusCode).toBe(401);

      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/admin/backup/status",
        headers: { cookie: cookieHeader(sessionId, sessionSecret) },
      });
      expect(res.statusCode).toBe(200);
      expect(BackupStatusResponseSchema.parse(res.json()).warnings[0]?.code).toBe(
        "secondary_unset",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("backs up on request: clears a fixed warning, audits it, and refuses everyone else (#43)", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const secondDisk = mkdtempSync(path.join(tmpdir(), "tcs-second-disk-"));
    const keys = loadQrSigningKey(paths);
    const dataPaths = { ...paths, secondaryBackupDir: path.join(secondDisk, "usb") };
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      adminPassword: ADMIN_PASSWORD,
      publicUrl: PUBLIC_URL,
      demoMode: false,
      dataPaths,
      backupStatus: createBackupStatusTracker(dataPaths),
    });
    const url = "/api/v1/admin/backup";
    try {
      expect((await app.inject({ method: "POST", url })).statusCode).toBe(401);
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      const cookie = cookieHeader(
        readSetCookieSessionId(login.headers["set-cookie"], sessionSecret),
        sessionSecret,
      );
      const backUp = async () => {
        const res = await app.inject({ method: "POST", url, headers: { cookie } });
        expect(res.statusCode).toBe(200);
        return BackupStatusResponseSchema.parse(res.json());
      };
      // USB drive not plugged in: the local backup is made, and the warning says what is missing.
      const unplugged = await backUp();
      expect(unplugged.warnings.map((w) => w.code)).toEqual(["secondary_missing"]);
      expect(unplugged.lastBackupAt).not.toBeNull();
      expect(unplugged.lastSecondaryCopyAt).toBeNull();

      mkdirSync(dataPaths.secondaryBackupDir);
      const plugged = await backUp();
      // The test folder is on the same disk, which is a warning of its own; the copy was made.
      expect(plugged.warnings.map((w) => w.code)).not.toContain("secondary_missing");
      expect(plugged.lastSecondaryCopyAt).not.toBeNull();
      expect(readdirSync(dataPaths.secondaryBackupDir)).toHaveLength(1);

      const audit = db
        .prepare(`SELECT after FROM AuditLog WHERE action = 'admin.backup' ORDER BY id`)
        .all() as Array<{ after: string }>;
      expect(
        audit.map((row) => (JSON.parse(row.after) as { secondDisk: boolean }).secondDisk),
      ).toEqual([false, true]);
    } finally {
      await app.close();
      db.close();
      rmSync(secondDisk, { recursive: true, force: true });
    }
  });

  it("returns an empty backup status when no tracker is wired, and 403 for officials", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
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
      publicUrl: PUBLIC_URL,
      demoMode: false,
    });
    try {
      const meeting = createMeeting(db, {
        name: "Backup Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Official One",
        roles: ["judge"],
      });
      const token = await issueQrToken(db, keys.privateKey, {
        officialId: official.id,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      });
      const officialSession = createOfficialSession(db, {
        tokenId: token.id,
        expiresAt: token.expiresAt,
      });
      const forbidden = await app.inject({
        method: "GET",
        url: "/api/v1/admin/backup/status",
        headers: { cookie: cookieHeader(officialSession.id, sessionSecret) },
      });
      expect(forbidden.statusCode).toBe(403);
      const forbiddenBackup = await app.inject({
        method: "POST",
        url: "/api/v1/admin/backup",
        headers: { cookie: cookieHeader(officialSession.id, sessionSecret) },
      });
      expect(forbiddenBackup.statusCode).toBe(403);

      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/admin/backup/status",
        headers: { cookie: cookieHeader(sessionId, sessionSecret) },
      });
      expect(res.statusCode).toBe(200);
      expect(BackupStatusResponseSchema.parse(res.json())).toEqual({
        warnings: [],
        lastBackupAt: null,
        lastSecondaryCopyAt: null,
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("lets System Admin create a meeting, official, and printable QR", async () => {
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
      publicUrl: PUBLIC_URL,
      demoMode: false,
    });
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);
      const cookie = cookieHeader(sessionId, sessionSecret);

      const statusEmpty = await app.inject({
        method: "GET",
        url: "/api/v1/admin/setup/status",
        headers: { cookie },
      });
      expect(statusEmpty.statusCode).toBe(200);
      expect(statusEmpty.json()).toMatchObject({
        empty: true,
        meetingCount: 0,
        publicUrlConfigured: true,
      });

      const meeting = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { cookie },
        payload: {
          name: "Pilot Meeting",
          startDate: "2026-12-25",
          endDate: "2026-12-26",
          venue: "Synthetic Velodrome",
          trackLengthM: 250,
          level: "national",
        },
      });
      expect(meeting.statusCode).toBe(201);
      const meetingId = meeting.json().id as string;

      const official = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingId}/officials`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "bootstrap-official" },
        payload: {
          personName: "Race Secretary One",
          roles: ["race_secretary"],
        },
      });
      expect(official.statusCode).toBe(201);
      const officialId = official.json().id as string;

      const token = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingId}/tokens/generate`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "bootstrap-token" },
        payload: { officialId },
      });
      expect(token.statusCode).toBe(201);
      expect(token.json().loginUrl).toContain("/login#t=");
      expect(token.json().qrSvg).toContain("<svg");

      const statusReady = await app.inject({
        method: "GET",
        url: "/api/v1/admin/setup/status",
        headers: { cookie },
      });
      expect(statusReady.json().empty).toBe(false);
      expect(statusReady.json().meetingCount).toBe(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("reports an interrupted restore to the System Admin only, until the data is back (#577)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      adminPassword: ADMIN_PASSWORD,
      demoMode: false,
      dataPaths: paths,
    });
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      const cookie = cookieHeader(
        readSetCookieSessionId(login.headers["set-cookie"], sessionSecret),
        sessionSecret,
      );
      const status = () => app.inject({ url: "/api/v1/admin/setup/status", headers: { cookie } });
      expect((await status()).json().restoreInterrupted).toBe(false);

      // What a restore leaves behind when the power goes halfway.
      writeFileSync(`${paths.dbPath}.replaced-synthetic`, "earlier data");
      const interrupted = await status();
      expect(interrupted.json().restoreInterrupted).toBe(true);
      expect(interrupted.body).not.toContain("replaced-synthetic");
      expect(interrupted.body).not.toContain(paths.dataDir);

      for (const url of ["/api/v1/admin/setup/status", "/api/v1/health"]) {
        expect((await app.inject(url)).body).not.toContain("restoreInterrupted");
      }

      // With the data back, a left-over file is no longer a warning.
      createMeeting(db, {
        name: "Synthetic Meeting",
        startDate: "2001-01-01",
        endDate: "2001-01-01",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      expect((await status()).json().restoreInterrupted).toBe(false);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects bootstrap writes from non-admin sessions", async () => {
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
      publicUrl: PUBLIC_URL,
    });
    try {
      const meeting = createMeeting(db, {
        name: "Existing",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Official One",
        roles: ["pc"],
      });
      const token = await issueQrToken(db, keys.privateKey, {
        officialId: official.id,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      });
      const session = createOfficialSession(db, {
        tokenId: token.id,
        expiresAt: token.expiresAt,
      });
      const cookie = cookieHeader(session.id, sessionSecret);

      const create = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { cookie },
        payload: {
          name: "Blocked",
          startDate: "2026-12-25",
          endDate: "2026-12-26",
          venue: "X",
          trackLengthM: 250,
          level: "national",
        },
      });
      expect(create.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("GET /api/v1/admin/audit via real admin login", () => {
  it("returns 200 for System Admin, 403 for officials, 401 when anonymous", async () => {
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
      publicUrl: PUBLIC_URL,
    });
    try {
      const unauth = await app.inject({ method: "GET", url: "/api/v1/admin/audit" });
      expect(unauth.statusCode).toBe(401);

      const meeting = createMeeting(db, {
        name: "Audit Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Official One",
        roles: ["race_secretary"],
      });
      const token = await issueQrToken(db, keys.privateKey, {
        officialId: official.id,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      });
      const officialSession = createOfficialSession(db, {
        tokenId: token.id,
        expiresAt: token.expiresAt,
      });

      const forbidden = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit",
        headers: { cookie: cookieHeader(officialSession.id, sessionSecret) },
      });
      expect(forbidden.statusCode).toBe(403);

      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      expect(login.statusCode).toBe(200);
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);

      const admin = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit",
        headers: { cookie: cookieHeader(sessionId, sessionSecret) },
      });
      expect(admin.statusCode).toBe(200);
      expect(admin.json().total).toBeGreaterThanOrEqual(1);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("admin route edge cases", () => {
  it("covers login validation, demo auth, and bootstrap error paths", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const resolveAuth = createResolveAuth({ getDb: () => db, sessionSecret });
    const disabledApp = await buildApp({
      db,
      resolveAuth,
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
    });
    try {
      const malformedDisabled = await disabledApp.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: {},
      });
      expect(malformedDisabled.statusCode).toBe(503);
    } finally {
      await disabledApp.close();
    }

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
    const noPublicUrlApp = await buildApp({
      db,
      resolveAuth,
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      adminPassword: ADMIN_PASSWORD,
      demoMode: true,
    });
    try {
      const malformed = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: "" },
      });
      expect(malformed.statusCode).toBe(400);

      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD, deviceLabel: "Laptop" },
      });
      expect(login.statusCode).toBe(200);
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);
      const cookie = cookieHeader(sessionId, sessionSecret);

      const unauthSwitch = await app.inject({
        method: "POST",
        url: "/api/v1/admin/demo/switch-role",
        payload: { role: "judge" },
      });
      expect(unauthSwitch.statusCode).toBe(401);

      const badSwitch = await app.inject({
        method: "POST",
        url: "/api/v1/admin/demo/switch-role",
        headers: { cookie },
        payload: { role: "starter" },
      });
      expect(badSwitch.statusCode).toBe(400);

      const unauthSetup = await app.inject({
        method: "GET",
        url: "/api/v1/admin/setup/status",
      });
      expect(unauthSetup.statusCode).toBe(401);

      const list = await app.inject({
        method: "GET",
        url: "/api/v1/meetings",
        headers: { cookie },
      });
      expect(list.statusCode).toBe(200);
      expect(list.json().meetings).toEqual([]);

      const badMeeting = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { cookie },
        payload: { name: "x" },
      });
      expect(badMeeting.statusCode).toBe(400);

      const provincialMissing = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { cookie },
        payload: {
          name: "Provincial",
          startDate: "2026-12-25",
          endDate: "2026-12-26",
          venue: "Synthetic Velodrome",
          trackLengthM: 250,
          level: "provincial",
        },
      });
      expect(provincialMissing.statusCode).toBe(400);

      const meeting = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { cookie },
        payload: {
          name: "Pilot Meeting",
          startDate: "2026-12-25",
          endDate: "2026-12-26",
          venue: "Synthetic Velodrome",
          trackLengthM: 250,
          level: "national",
        },
      });
      expect(meeting.statusCode).toBe(201);
      const meetingId = meeting.json().id as string;

      const listAfter = await app.inject({
        method: "GET",
        url: "/api/v1/meetings",
        headers: { cookie },
      });
      expect(listAfter.json().meetings).toHaveLength(1);

      const badOfficial = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingId}/officials`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "bad-official" },
        payload: { roles: [] },
      });
      expect(badOfficial.statusCode).toBe(400);

      const missingMeeting = await app.inject({
        method: "POST",
        url: "/api/v1/meetings/11111111-1111-4111-8111-111111111111/officials",
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "missing-meeting" },
        payload: { personName: "Official One", roles: ["judge"] },
      });
      expect(missingMeeting.statusCode).toBe(404);

      const official = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingId}/officials`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "live-screen-official" },
        payload: { roles: ["live_screen"] },
      });
      expect(official.statusCode).toBe(201);
      const officialId = official.json().id as string;

      const noUrl = await noPublicUrlApp.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingId}/tokens/generate`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "no-url-token" },
        payload: { officialId },
      });
      expect(noUrl.statusCode).toBe(503);

      const badTokenBody = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingId}/tokens/generate`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "bad-token-body" },
        payload: {},
      });
      expect(badTokenBody.statusCode).toBe(400);

      const wrongOfficial = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingId}/tokens/generate`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "wrong-official" },
        payload: { officialId: "22222222-2222-4222-8222-222222222222" },
      });
      expect(wrongOfficial.statusCode).toBe(404);

      const logout = await app.inject({
        method: "POST",
        url: "/api/v1/auth/logout",
        headers: { cookie },
      });
      expect(logout.statusCode).toBe(204);
      expect(listAuditEntries(db, { action: "auth.logout" }).total).toBe(1);
    } finally {
      await app.close();
      await noPublicUrlApp.close();
      db.close();
    }
  });

  it("maps known meeting validation failures to fixed admin error messages", async () => {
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
    });
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      const cookie = cookieHeader(
        readSetCookieSessionId(login.headers["set-cookie"], sessionSecret),
        sessionSecret,
      );

      const invalid = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { cookie },
        payload: {
          name: "Bad Dates",
          startDate: "2026-12-27",
          endDate: "2026-12-26",
          venue: "Synthetic Velodrome",
          trackLengthM: 250,
          level: "national",
        },
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json()).toEqual({
        error: {
          code: "invalid_dates",
          message: "End date must be on or after start date",
        },
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns a generic 500 for unexpected admin token generation failures", async () => {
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
      publicUrl: PUBLIC_URL,
    });
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: ADMIN_PASSWORD },
      });
      const cookie = cookieHeader(
        readSetCookieSessionId(login.headers["set-cookie"], sessionSecret),
        sessionSecret,
      );
      const meeting = createMeeting(db, {
        name: "Token Error Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Official One",
        roles: ["judge"],
      });

      vi.spyOn(qrSvg, "renderQrSvg").mockRejectedValueOnce(
        new Error("synthetic qr renderer failure"),
      );

      const response = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/tokens/generate`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "qr-render-fail" },
        payload: { officialId: official.id },
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({
        error: {
          code: "internal_error",
          message: "Internal server error",
        },
      });
      expect(String(response.body)).not.toContain("synthetic qr renderer failure");
    } finally {
      vi.restoreAllMocks();
      await app.close();
      db.close();
    }
  });

  it("rate-limits malformed login bodies after the failure budget", async () => {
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
    });
    try {
      for (let i = 0; i < 10; i += 1) {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/admin/login",
          remoteAddress: "10.9.8.7",
          payload: { password: "wrong" },
        });
        expect(response.statusCode).toBe(401);
      }
      const limitedMalformed = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        remoteAddress: "10.9.8.7",
        payload: {},
      });
      expect(limitedMalformed.statusCode).toBe(429);
    } finally {
      await app.close();
      db.close();
    }
  });
});
