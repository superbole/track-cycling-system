import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  OFFICIAL_ROLES,
  WIPE_CONFIRMATION_PHRASE,
  WipeResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import { listAuditEntries } from "../audit/index.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  createSystemAdminSession,
  issueQrToken,
  loadQrSigningKey,
  signSessionCookieValue,
} from "../auth/index.js";
import { createBackup, initDatabase, resolveDataPaths, type SqliteDatabase } from "./index.js";

const SECRET = "wipe-test-secret";
const ADMIN_PASSWORD = "synthetic-admin-password";
const PUBLIC_URL = "https://tcs.example.local";
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tcs-wipe-"));
  tempDirs.push(dir);
  return dir;
}

function dayFromNow(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function cookie(sessionId: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, SECRET)}`;
}

async function setup(options: { secondary?: boolean } = {}) {
  const root = makeTempDir();
  const secondary = options.secondary ? makeTempDir() : undefined;
  const env = {
    TCS_DATA_DIR: root,
    TCS_MODE: "local",
    TCS_SESSION_SECRET: SECRET,
    ...(secondary ? { TCS_BACKUP_DIR: secondary } : {}),
  };
  const paths = resolveDataPaths(env);
  const { db } = await initDatabase({ paths, env });
  const keys = loadQrSigningKey(paths);
  const onWiped = vi.fn();
  const app = await buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret: SECRET }),
    sessionSecret: SECRET,
    adminPassword: ADMIN_PASSWORD,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: PUBLIC_URL,
    dataPaths: paths,
    onWiped,
  });
  return { db, paths, keys, app, onWiped, secondary };
}

async function seed(db: SqliteDatabase, keys: ReturnType<typeof loadQrSigningKey>) {
  const meeting = createMeeting(db, {
    name: "Synthetic Meeting",
    startDate: dayFromNow(30),
    endDate: dayFromNow(31),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  const official = createOfficialWithRoles(db, {
    meetingId: meeting.id,
    personName: "Synthetic Official",
    roles: ["judge"],
  });
  const token = await issueQrToken(db, keys.privateKey, {
    officialId: official.id,
    publicUrl: PUBLIC_URL,
    actor: { role: "system_admin" },
  });
  const officialSession = createOfficialSession(db, {
    tokenId: token.id,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  return { meeting, official, token, officialSession };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("POST /api/v1/admin/wipe permissions", () => {
  it("returns 401 without a session and leaves data alone", async () => {
    const { db, app, keys, onWiped } = await setup();
    try {
      await seed(db, keys);
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/wipe",
        payload: { confirm: WIPE_CONFIRMATION_PHRASE, password: ADMIN_PASSWORD },
      });
      expect(response.statusCode).toBe(401);
      expect(ApiErrorResponseSchema.safeParse(response.json()).success).toBe(true);
      expect(db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 1 });
      expect(onWiped).not.toHaveBeenCalled();
    } finally {
      await app.close();
      db.close();
    }
  });

  it.each(OFFICIAL_ROLES)("returns 403 for an official with role %s", async (role) => {
    const { db, app, keys, onWiped } = await setup();
    try {
      const meeting = createMeeting(db, {
        name: "Synthetic Meeting",
        startDate: dayFromNow(30),
        endDate: dayFromNow(31),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Synthetic Official",
        roles: [role],
      });
      const token = await issueQrToken(db, keys.privateKey, {
        officialId: official.id,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      });
      const session = createOfficialSession(db, {
        tokenId: token.id,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/wipe",
        headers: { cookie: cookie(session.id) },
        payload: { confirm: WIPE_CONFIRMATION_PHRASE, password: ADMIN_PASSWORD },
      });
      expect(response.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(response.json()).error.code).toBe("forbidden");
      expect(db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 1 });
      expect(db.prepare("SELECT COUNT(*) AS n FROM QrToken").get()).toEqual({ n: 1 });
      expect(onWiped).not.toHaveBeenCalled();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("still returns 403 to an official who sends no confirmation", async () => {
    const { db, app, keys } = await setup();
    try {
      const { officialSession } = await seed(db, keys);
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/wipe",
        headers: { cookie: cookie(officialSession.id) },
        payload: {},
      });
      expect(response.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("POST /api/v1/admin/wipe confirmation", () => {
  it.each([
    ["no body", undefined],
    ["empty object", {}],
    ["wrong phrase", { confirm: "yes" }],
    ["lower-case phrase", { confirm: WIPE_CONFIRMATION_PHRASE.toLowerCase() }],
    ["boolean", { confirm: true }],
    ["no password", { confirm: WIPE_CONFIRMATION_PHRASE }],
    ["empty password", { confirm: WIPE_CONFIRMATION_PHRASE, password: "" }],
  ])("returns 400 and wipes nothing with %s", async (_label, payload) => {
    const { db, app, keys, paths, onWiped } = await setup();
    try {
      await seed(db, keys);
      await createBackup({ paths, db });
      const admin = createSystemAdminSession(db);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/wipe",
        headers: { cookie: cookie(admin.id) },
        ...(payload === undefined ? {} : { payload }),
      });
      expect(response.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(response.json()).error.code).toBe("bad_request");
      expect(db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 1 });
      expect(existsSync(paths.backupsDir)).toBe(true);
      expect(existsSync(paths.qrSigningKeyPath)).toBe(true);
      expect(onWiped).not.toHaveBeenCalled();
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("POST /api/v1/admin/wipe password re-entry", () => {
  it("rejects a wrong password, audit-logs it and wipes nothing", async () => {
    const { db, app, keys, paths, onWiped } = await setup();
    try {
      await seed(db, keys);
      await createBackup({ paths, db });
      const admin = createSystemAdminSession(db);
      const auditBefore = listAuditEntries(db, {}).total;

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/wipe",
        headers: { cookie: cookie(admin.id) },
        payload: { confirm: WIPE_CONFIRMATION_PHRASE, password: "wrong-password" },
      });
      expect(response.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(response.json()).error.code).toBe("invalid_password");
      expect(db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 1 });
      expect(existsSync(paths.backupsDir)).toBe(true);
      expect(existsSync(paths.qrSigningKeyPath)).toBe(true);
      expect(onWiped).not.toHaveBeenCalled();

      const audit = listAuditEntries(db, { action: "admin.wipe_failed" });
      expect(audit.total).toBe(1);
      expect(audit.entries[0]).toMatchObject({ actorRole: "system_admin" });
      expect(listAuditEntries(db, {}).total).toBe(auditBefore + 1);
      expect(JSON.stringify(audit.entries)).not.toContain("wrong-password");

      // The session still works and a correct password then wipes.
      const ok = await app.inject({
        method: "POST",
        url: "/api/v1/admin/wipe",
        headers: { cookie: cookie(admin.id) },
        payload: { confirm: WIPE_CONFIRMATION_PHRASE, password: ADMIN_PASSWORD },
      });
      expect(ok.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("slows down after the failure budget, refuses a wrong password and accepts the right one", async () => {
    const { db, app, keys, onWiped } = await setup();
    try {
      await seed(db, keys);
      const admin = createSystemAdminSession(db);
      const wipe = (password: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/admin/wipe",
          headers: { cookie: cookie(admin.id) },
          payload: { confirm: WIPE_CONFIRMATION_PHRASE, password },
        });
      const codes: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        codes.push((await wipe(`wrong-${i}`)).statusCode);
      }
      expect(codes.slice(0, 10).every((c) => c === 403)).toBe(true);
      expect(codes[10]).toBe(429);
      expect(db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 1 });
      expect(onWiped).not.toHaveBeenCalled();
      expect(listAuditEntries(db, { action: "admin.wipe_failed" }).total).toBe(10);

      const startedAt = performance.now();
      const ok = await wipe(ADMIN_PASSWORD);
      expect(ok.statusCode, ok.body).toBe(200);
      expect(performance.now() - startedAt).toBeGreaterThan(900);
      expect(db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 0 });
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("POST /api/v1/admin/wipe", () => {
  it("removes data, backups, sessions and keys, and restarts the audit log with a wipe entry", async () => {
    const { db, app, keys, paths, onWiped, secondary } = await setup({ secondary: true });
    try {
      const { token, officialSession } = await seed(db, keys);
      await createBackup({ paths, db });
      writeFileSync(path.join(paths.dataDir, "tcs.sqlite.damaged-20260101T000000Z"), "old");
      writeFileSync(path.join(paths.dataDir, "tcs.sqlite.replaced-20260101T000000Z"), "old");
      mkdirSync(path.join(paths.dataDir, ".restore-staging-x"));
      expect(readdirSync(paths.backupsDir).length).toBeGreaterThan(0);
      const secondaryBefore = readdirSync(secondary!);
      expect(secondaryBefore.length).toBeGreaterThan(0);
      const auditBefore = listAuditEntries(db, {}).total;
      expect(auditBefore).toBeGreaterThan(1);
      const admin = createSystemAdminSession(db);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/wipe",
        headers: { cookie: cookie(admin.id) },
        payload: { confirm: WIPE_CONFIRMATION_PHRASE, password: ADMIN_PASSWORD },
      });
      expect(response.statusCode).toBe(200);
      const body = WipeResponseSchema.parse(response.json());
      expect(body.restartRequired).toBe(true);
      expect(body.removed).toEqual(
        expect.arrayContaining(["database", "audit_log", "backups", "sessions", "signing_keys"]),
      );

      // What the app cannot reach is listed, and really was left alone.
      const kinds = body.cannotReach.map((c) => c.kind);
      expect(kinds).toEqual(["backup_dir", "cloud_copy"]);
      expect(body.cannotReach[0]?.location).toBe(secondary);
      expect(readdirSync(secondary!)).toEqual(secondaryBefore);

      // Database emptied, schema rebuilt, audit restarts with only the wipe entry.
      expect(db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT COUNT(*) AS n FROM Official").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT COUNT(*) AS n FROM QrToken").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT COUNT(*) AS n FROM Session").get()).toEqual({ n: 0 });
      const audit = listAuditEntries(db, {});
      expect(audit.total).toBe(1);
      expect(audit.entries[0]).toMatchObject({
        action: "admin.wipe",
        actorRole: "system_admin",
        at: body.wipedAt,
      });

      // Audit stays append-only after the rebuild.
      expect(() => db.prepare("DELETE FROM AuditLog").run()).toThrow(/append-only/);

      // Files: backups, keys, leftovers gone; the database file stays.
      expect(existsSync(paths.backupsDir)).toBe(false);
      expect(existsSync(paths.qrSigningKeyPath)).toBe(false);
      expect(existsSync(paths.sessionSecretPath)).toBe(false);
      expect(existsSync(path.join(paths.dataDir, "tcs.sqlite.damaged-20260101T000000Z"))).toBe(
        false,
      );
      expect(existsSync(path.join(paths.dataDir, "tcs.sqlite.replaced-20260101T000000Z"))).toBe(
        false,
      );
      expect(existsSync(path.join(paths.dataDir, ".restore-staging-x"))).toBe(false);
      expect(existsSync(paths.dbPath)).toBe(true);

      // Sessions end: the admin and official cookies no longer authenticate.
      for (const id of [admin.id, officialSession.id]) {
        const me = await app.inject({
          method: "GET",
          url: "/api/v1/admin/audit",
          headers: { cookie: cookie(id) },
        });
        expect(me.statusCode).toBe(401);
      }

      // Previously issued QR codes no longer work.
      const qr = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: token.compact },
      });
      expect(qr.statusCode).toBe(401);

      // The server is asked to restart once the reply is out.
      await vi.waitFor(() => expect(onWiped).toHaveBeenCalledTimes(1));
    } finally {
      await app.close();
      db.close();
    }
  });

  it("says TCS_BACKUP_DIR is unset when no second location is configured", async () => {
    const { db, app, paths } = await setup();
    try {
      const admin = createSystemAdminSession(db);
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/admin/wipe",
        headers: { cookie: cookie(admin.id) },
        payload: { confirm: WIPE_CONFIRMATION_PHRASE, password: ADMIN_PASSWORD },
      });
      expect(response.statusCode).toBe(200);
      const body = WipeResponseSchema.parse(response.json());
      expect(body.cannotReach[0]).toMatchObject({ kind: "backup_dir", location: null });
      expect(existsSync(paths.dbPath)).toBe(true);
    } finally {
      await app.close();
      db.close();
    }
  });
});
