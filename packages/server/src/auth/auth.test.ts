import { createHmac, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SignJWT } from "jose";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { listAuditEntries } from "../audit/index.js";
import { buildApp } from "../app.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import {
  SESSION_COOKIE_NAME,
  buildQrLoginUrl,
  createFailOnlyRateLimiter,
  createMeeting,
  createOfficialWithRoles,
  createResolveAuth,
  createSystemAdminSession,
  extractTokenFromLoginUrl,
  isTokenOnlyInFragment,
  issueQrToken,
  loadQrSigningKey,
  reissueQrToken,
  revokeQrToken,
  setOfficialRoles,
  signSessionCookieValue,
  verifyQrTokenJws,
  countActiveSessionsForToken,
} from "./index.js";

const PUBLIC_URL = "https://tcs.example.local";
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tcs-auth-"));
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
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "test-session-secret" },
  });
  return { db, sessionSecret: "test-session-secret", paths };
}

function cookieHeader(sessionId: string, secret: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, secret)}`;
}

async function seedOfficialToken(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  options?: {
    roles?: Array<"race_secretary" | "judge" | "pc" | "live_screen">;
    name?: string | null;
    expiresAt?: Date;
  },
) {
  const keys = loadQrSigningKey(paths);
  const meeting = createMeeting(db, {
    name: "Pilot Meeting",
    startDate: "2026-12-25",
    endDate: "2026-12-26",
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  const official = createOfficialWithRoles(db, {
    meetingId: meeting.id,
    personName: options?.name === undefined ? "Official One" : options.name,
    roles: options?.roles ?? ["race_secretary", "judge"],
  });
  const token = await issueQrToken(db, keys.privateKey, {
    officialId: official.id,
    publicUrl: PUBLIC_URL,
    actor: { role: "system_admin" },
    ...(options?.expiresAt ? { expiresAt: options.expiresAt } : {}),
  });
  return { keys, meeting, official, token };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("meeting and official helpers", () => {
  it("creates a meeting and a multi-role official", async () => {
    const { db } = await openTestDb();
    try {
      const meeting = createMeeting(db, {
        name: "Pilot Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Official One",
        roles: ["race_secretary", "judge"],
      });
      expect(official.roles).toEqual(["race_secretary", "judge"]);
      expect(listAuditEntries(db, { action: "meeting.create" }).total).toBe(1);
      expect(listAuditEntries(db, { action: "official.create" }).total).toBe(2);
    } finally {
      db.close();
    }
  });

  it("does not audit meeting or live-screen creation when audit is disabled", async () => {
    const { db } = await openTestDb();
    try {
      const start = new Date();
      start.setUTCDate(start.getUTCDate() + 60);
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 1);
      createMeeting(
        db,
        {
          name: "No Audit Meeting",
          startDate: start.toISOString().slice(0, 10),
          endDate: end.toISOString().slice(0, 10),
          venue: "Synthetic Velodrome",
          trackLengthM: 250,
          level: "national",
        },
        { audit: false },
      );
      expect(listAuditEntries(db, { action: "meeting.create" }).total).toBe(0);
      expect(listAuditEntries(db, { action: "official.create" }).total).toBe(0);
      const live = db
        .prepare(
          `SELECT 1 AS ok FROM Official o
           JOIN OfficialAssignment a ON a.official_id = o.id AND a.role = 'live_screen'
           WHERE o.person_name IS NULL`,
        )
        .get() as { ok: number } | undefined;
      expect(live?.ok).toBe(1);
    } finally {
      db.close();
    }
  });
});

describe("QR URL fragment encoding", () => {
  it("puts the token only in the fragment", () => {
    const url = buildQrLoginUrl(PUBLIC_URL, "abc.def.ghi");
    expect(url).toBe(`${PUBLIC_URL}/login#t=abc.def.ghi`);
    expect(isTokenOnlyInFragment(url)).toBe(true);
    expect(extractTokenFromLoginUrl(url)).toBe("abc.def.ghi");
    expect(url.includes("?")).toBe(false);
  });
});

describe("Ed25519 QR tokens", () => {
  it("issues a verifiable JWS with meeting, roles, name, iat, exp, jti", async () => {
    const { db, paths } = await openTestDb();
    try {
      const { keys, meeting, official, token } = await seedOfficialToken(db, paths);
      const verified = await verifyQrTokenJws(keys.publicKey, token.compact);
      expect(verified.ok).toBe(true);
      if (!verified.ok) return;
      expect(verified.claims.jti).toBe(token.id);
      expect(verified.claims.mid).toBe(meeting.id);
      expect(verified.claims.roles).toEqual(["judge", "race_secretary"]);
      expect(verified.claims.name).toBe("Official One");
      expect(verified.claims.iss).toBe("tcs");
      expect(verified.claims.iat).toBeTypeOf("number");
      expect(verified.claims.exp).toBeTypeOf("number");
      expect(listAuditEntries(db, { action: "token.issue" }).total).toBe(1);
      expect(official.id).toBe(token.officialId);
    } finally {
      db.close();
    }
  });

  it("rejects tampered tokens", async () => {
    const { db, paths } = await openTestDb();
    try {
      const { keys, token } = await seedOfficialToken(db, paths);
      const parts = token.compact.split(".");
      const tampered = `${parts[0]}.${parts[1]}.aaaaaaaa`;
      const verified = await verifyQrTokenJws(keys.publicKey, tampered);
      expect(verified).toEqual({ ok: false, reason: "tampered" });
    } finally {
      db.close();
    }
  });
});

describe("POST /api/v1/auth/qr and session lifecycle", () => {
  async function buildAuthApp(
    db: SqliteDatabase,
    paths: ReturnType<typeof resolveDataPaths>,
    sessionSecret: string,
  ): Promise<FastifyInstance> {
    const keys = loadQrSigningKey(paths);
    const resolveAuth = createResolveAuth({ getDb: () => db, sessionSecret });
    return buildApp({
      db,
      resolveAuth,
      sessionSecret,
      qrPublicKey: keys.publicKey,
      cookieSecure: false,
    });
  }

  function readSetCookieSessionId(
    setCookie: string | string[] | undefined,
    secret: string,
  ): string {
    const header = Array.isArray(setCookie) ? setCookie.join(",") : (setCookie ?? "");
    const match = /tcs_session=([^;]+)/.exec(header);
    expect(match).toBeTruthy();
    const value = decodeURIComponent(match![1]!);
    const sessionId = value.slice(0, value.indexOf("."));
    const expected = signSessionCookieValue(sessionId, secret);
    expect(value).toBe(expected);
    return sessionId;
  }

  it("logs in, sets HttpOnly SameSite=Strict cookie, and returns multi-role me", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildAuthApp(db, paths, sessionSecret);
    try {
      const { token } = await seedOfficialToken(db, paths, {
        roles: ["race_secretary", "judge", "pc"],
      });

      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: token.compact, deviceLabel: "Android, Chrome" },
      });
      expect(login.statusCode).toBe(200);
      const setCookie = login.headers["set-cookie"];
      const cookieValue = Array.isArray(setCookie) ? setCookie.join(";") : String(setCookie);
      expect(cookieValue.toLowerCase()).toContain("httponly");
      expect(cookieValue.toLowerCase()).toContain("samesite=strict");
      expect(cookieValue.toLowerCase()).not.toContain("secure");

      const body = login.json();
      expect(body.kind).toBe("official");
      expect(body.roles).toEqual(["judge", "pc", "race_secretary"]);
      expect(body.tokenRoles).toEqual(["judge", "pc", "race_secretary"]);
      expect(listAuditEntries(db, { action: "auth.login" }).total).toBe(1);

      const sessionId = readSetCookieSessionId(setCookie, sessionSecret);
      const me = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: cookieHeader(sessionId, sessionSecret) },
      });
      expect(me.statusCode).toBe(200);
      expect(me.json().roles).toEqual(["judge", "pc", "race_secretary"]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects expired, revoked, wrong-meeting, malformed and tampered tokens", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildAuthApp(db, paths, sessionSecret);
    try {
      const { keys, meeting, token } = await seedOfficialToken(db, paths);

      // issueQrToken rejects expiresAt in the past — craft an expired JWS against a DB row.
      const past = new Date(Date.now() - 120_000);
      const soonPast = new Date(Date.now() - 60_000);
      db.prepare(
        `INSERT INTO QrToken (
          id, official_id, meeting_id, issued_at, expires_at,
          revoked_at, revoked_by, replaced_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
      ).run(
        "aaaaaaaa-bbbb-4ccc-8ddd-000000000001",
        token.officialId,
        meeting.id,
        past.toISOString(),
        soonPast.toISOString(),
        past.toISOString(),
        past.toISOString(),
      );
      const expiredCompact = await new SignJWT({
        mid: meeting.id,
        roles: ["judge"],
        name: "Official One",
      })
        .setProtectedHeader({ alg: "EdDSA" })
        .setIssuer("tcs")
        .setJti("aaaaaaaa-bbbb-4ccc-8ddd-000000000001")
        .setIssuedAt(past)
        .setExpirationTime(soonPast)
        .sign(keys.privateKey);

      const expiredRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: expiredCompact },
      });
      expect(expiredRes.statusCode).toBe(401);
      expect(expiredRes.json().error.code).toBe("token_expired");

      revokeQrToken(db, {
        tokenId: token.id,
        actor: { role: "system_admin" },
        reason: "Lost phone",
      });
      const revokedRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: token.compact },
      });
      expect(revokedRes.statusCode).toBe(401);
      expect(revokedRes.json().error.code).toBe("token_revoked");

      const otherMeeting = createMeeting(db, {
        name: "Other Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Other Venue",
        trackLengthM: 250,
        level: "national",
      });
      // Fresh token with a mid claim that does not match the DB row.
      const fresh = await issueQrToken(db, keys.privateKey, {
        officialId: token.officialId,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      });
      const wrongMidFresh = await new SignJWT({
        mid: otherMeeting.id,
        roles: ["judge"],
        name: "Official One",
      })
        .setProtectedHeader({ alg: "EdDSA" })
        .setIssuer("tcs")
        .setJti(fresh.id)
        .setIssuedAt()
        .setExpirationTime("2h")
        .sign(keys.privateKey);
      const wrongMeetingRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: wrongMidFresh },
      });
      expect(wrongMeetingRes.statusCode).toBe(403);
      expect(wrongMeetingRes.json().error.code).toBe("wrong_meeting");

      const malformed = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: "not-a-jws" },
      });
      expect(malformed.statusCode).toBe(401);
      expect(malformed.json().error.code).toBe("invalid_token");

      const parts = fresh.compact.split(".");
      const tampered = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: `${parts[0]}.${parts[1]}.deadbeef` },
      });
      expect(tampered.statusCode).toBe(401);

      // Failures are audited without leaking token material.
      const failures = listAuditEntries(db, { action: "auth.login_failed" });
      expect(failures.total).toBeGreaterThanOrEqual(4);
      for (const entry of failures.entries) {
        expect(JSON.stringify(entry)).not.toContain(fresh.compact);
        expect(JSON.stringify(entry)).not.toContain(wrongMidFresh);
      }
    } finally {
      await app.close();
      db.close();
    }
  });

  it("reads roles from the database on every request, not from the token", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildAuthApp(db, paths, sessionSecret);
    try {
      const { official, token } = await seedOfficialToken(db, paths, {
        roles: ["judge"],
      });
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: token.compact },
      });
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);

      setOfficialRoles(db, official.id, ["pc", "judge_referee"], {
        actor: { role: "system_admin" },
      });
      const me = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: cookieHeader(sessionId, sessionSecret) },
      });
      expect(me.statusCode).toBe(200);
      expect(me.json().roles).toEqual(["judge_referee", "pc"]);
      // /me does not re-parse the QR token; tokenRoles are display-only at login.
      expect(me.json().tokenRoles).toEqual([]);
      expect(token.roles).toEqual(["judge"]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("audits setOfficialRoles with before/after roles", async () => {
    const { db, paths } = await openTestDb();
    try {
      const { official } = await seedOfficialToken(db, paths, {
        roles: ["judge"],
      });

      setOfficialRoles(db, official.id, ["pc", "race_secretary"], {
        actor: { role: "system_admin", name: "Admin One" },
      });

      const listed = listAuditEntries(db, { action: "official.roles_change" });
      expect(listed.total).toBe(1);
      expect(listed.entries[0]?.entity).toBe("official");
      expect(listed.entries[0]?.entityId).toBe(official.id);
      expect(listed.entries[0]?.before).toEqual({ roles: ["judge"] });
      expect(listed.entries[0]?.after).toEqual({ roles: ["pc", "race_secretary"] });
      expect(listed.entries[0]?.actorRole).toBe("system_admin");
    } finally {
      db.close();
    }
  });

  it("records DB roles on successful login audit, not token display roles", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildAuthApp(db, paths, sessionSecret);
    try {
      const { official, token } = await seedOfficialToken(db, paths, {
        roles: ["judge"],
      });
      setOfficialRoles(db, official.id, ["pc"], { actor: { role: "system_admin" } });

      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: token.compact },
      });
      expect(login.statusCode).toBe(200);
      expect(login.json().roles).toEqual(["pc"]);
      expect(login.json().tokenRoles).toEqual(["judge"]);

      const loginAudit = listAuditEntries(db, { action: "auth.login" });
      expect(loginAudit.total).toBe(1);
      expect(loginAudit.entries[0]?.actorRole).toBe("pc");
      expect(loginAudit.entries[0]?.after).toMatchObject({
        roles: ["pc"],
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("ends sessions on revoke and re-issue", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildAuthApp(db, paths, sessionSecret);
    try {
      const { keys, token } = await seedOfficialToken(db, paths);
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: token.compact },
      });
      const sessionId = readSetCookieSessionId(login.headers["set-cookie"], sessionSecret);
      expect(countActiveSessionsForToken(db, token.id)).toBe(1);

      revokeQrToken(db, {
        tokenId: token.id,
        actor: { role: "system_admin" },
        reason: "Leaked QR",
      });
      expect(countActiveSessionsForToken(db, token.id)).toBe(0);
      expect(listAuditEntries(db, { action: "token.revoke" }).total).toBe(1);

      const meAfterRevoke = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: cookieHeader(sessionId, sessionSecret) },
      });
      expect(meAfterRevoke.statusCode).toBe(401);

      const replacement = await reissueQrToken(db, keys.privateKey, {
        officialId: token.officialId,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
        reason: "Re-issue after leak",
      });
      const login2 = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: replacement.compact },
      });
      expect(login2.statusCode).toBe(200);
      const session2 = readSetCookieSessionId(login2.headers["set-cookie"], sessionSecret);

      await reissueQrToken(db, keys.privateKey, {
        officialId: token.officialId,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      });
      const meAfterReissue = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: cookieHeader(session2, sessionSecret) },
      });
      expect(meAfterReissue.statusCode).toBe(401);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("keeps the old token when re-issue fails validation", async () => {
    const { db, paths } = await openTestDb();
    try {
      const { keys, official, token } = await seedOfficialToken(db, paths);
      setOfficialRoles(db, official.id, [], { actor: { role: "system_admin" } });

      await expect(
        reissueQrToken(db, keys.privateKey, {
          officialId: official.id,
          publicUrl: PUBLIC_URL,
          actor: { role: "system_admin" },
        }),
      ).rejects.toThrow(/no assigned roles/);

      const row = db.prepare(`SELECT revoked_at FROM QrToken WHERE id = ?`).get(token.id) as {
        revoked_at: string | null;
      };
      expect(row.revoked_at).toBeNull();
    } finally {
      db.close();
    }
  });

  it("never rate-limits a valid token because of shared-IP failures", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildAuthApp(db, paths, sessionSecret);
    try {
      const { token } = await seedOfficialToken(db, paths);

      for (let i = 0; i < 30; i += 1) {
        const failed = await app.inject({
          method: "POST",
          url: "/api/v1/auth/qr",
          remoteAddress: "10.0.0.50",
          payload: { token: "not-a-valid-token" },
        });
        expect(failed.statusCode).toBe(401);
      }

      const limited = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        remoteAddress: "10.0.0.50",
        payload: { token: "still-bad" },
      });
      expect(limited.statusCode).toBe(429);

      const ok = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        remoteAddress: "10.0.0.50",
        payload: { token: token.compact },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().kind).toBe("official");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("does not grow the audit log for junk attempts after the IP is limited", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildAuthApp(db, paths, sessionSecret);
    try {
      for (let i = 0; i < 30; i += 1) {
        const failed = await app.inject({
          method: "POST",
          url: "/api/v1/auth/qr",
          remoteAddress: "10.0.0.77",
          payload: { token: "not-a-valid-token" },
        });
        expect(failed.statusCode).toBe(401);
      }

      const afterLimit = listAuditEntries(db, { action: "auth.login_failed" }).total;
      expect(afterLimit).toBe(30);

      for (let i = 0; i < 5; i += 1) {
        const limited = await app.inject({
          method: "POST",
          url: "/api/v1/auth/qr",
          remoteAddress: "10.0.0.77",
          payload: { token: "still-bad" },
        });
        expect(limited.statusCode).toBe(429);
      }

      expect(listAuditEntries(db, { action: "auth.login_failed" }).total).toBe(afterLimit);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects a token whose DB expires_at is shorter than the JWS exp claim", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildAuthApp(db, paths, sessionSecret);
    try {
      const { token } = await seedOfficialToken(db, paths);
      const past = new Date(Date.now() - 60_000).toISOString();
      db.prepare(`UPDATE QrToken SET expires_at = ?, updated_at = ? WHERE id = ?`).run(
        past,
        past,
        token.id,
      );

      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: token.compact },
      });
      expect(login.statusCode).toBe(401);
      expect(login.json().error.code).toBe("token_expired");
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("fail-only rate limiter", () => {
  it("limits only after failures and clears on success path", () => {
    let now = 1_000;
    const limiter = createFailOnlyRateLimiter({
      maxFailures: 3,
      windowMs: 1_000,
      now: () => now,
    });
    expect(limiter.isLimited("ip")).toBe(false);
    limiter.recordFailure("ip");
    limiter.recordFailure("ip");
    expect(limiter.isLimited("ip")).toBe(false);
    limiter.recordFailure("ip");
    expect(limiter.isLimited("ip")).toBe(true);
    limiter.clear("ip");
    expect(limiter.isLimited("ip")).toBe(false);
    now += 2_000;
    limiter.recordFailure("ip");
    expect(limiter.isLimited("ip")).toBe(false);
  });

  it("evicts expired IP buckets so the map stays bounded", () => {
    let now = 1_000;
    const limiter = createFailOnlyRateLimiter({
      maxFailures: 3,
      windowMs: 1_000,
      now: () => now,
    });
    limiter.recordFailure("a");
    limiter.recordFailure("b");
    expect(limiter.size()).toBe(2);
    now += 2_000;
    expect(limiter.size()).toBe(0);
  });
});

describe("TCS_TRUST_PROXY client IP resolution", () => {
  async function exhaustFailures(
    app: FastifyInstance,
    headers: Record<string, string> | undefined,
  ): Promise<void> {
    for (let i = 0; i < 30; i += 1) {
      const failed = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        remoteAddress: "10.0.0.1",
        ...(headers ? { headers } : {}),
        payload: { token: "not-a-valid-token" },
      });
      expect(failed.statusCode).toBe(401);
    }
  }

  it("uses the forwarded client IP when trustProxy names the proxy", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      cookieSecure: false,
      trustProxy: "10.0.0.1",
    });
    try {
      await seedOfficialToken(db, paths);
      await exhaustFailures(app, { "x-forwarded-for": "198.51.100.10" });

      const otherClient = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        remoteAddress: "10.0.0.1",
        headers: { "x-forwarded-for": "198.51.100.11" },
        payload: { token: "still-bad" },
      });
      expect(otherClient.statusCode).toBe(401);

      const sameClient = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        remoteAddress: "10.0.0.1",
        headers: { "x-forwarded-for": "198.51.100.10" },
        payload: { token: "still-bad" },
      });
      expect(sameClient.statusCode).toBe(429);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("ignores forwarded headers when trustProxy is unset", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      cookieSecure: false,
    });
    try {
      await seedOfficialToken(db, paths);
      await exhaustFailures(app, { "x-forwarded-for": "198.51.100.10" });

      const spoofed = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        remoteAddress: "10.0.0.1",
        headers: { "x-forwarded-for": "198.51.100.11" },
        payload: { token: "still-bad" },
      });
      expect(spoofed.statusCode).toBe(429);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("GET /api/v1/admin/audit with real session auth", () => {
  it("returns 401 unauthenticated, 403 official, 200 System Admin", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const resolveAuth = createResolveAuth({ getDb: () => db, sessionSecret });
    const app = await buildApp({
      db,
      resolveAuth,
      sessionSecret,
      qrPublicKey: keys.publicKey,
      cookieSecure: false,
    });
    try {
      const unauth = await app.inject({ method: "GET", url: "/api/v1/admin/audit" });
      expect(unauth.statusCode).toBe(401);

      const { token } = await seedOfficialToken(db, paths, { roles: ["pc"] });
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/qr",
        payload: { token: token.compact },
      });
      const setCookie = login.headers["set-cookie"];
      const header = Array.isArray(setCookie) ? setCookie.join(",") : String(setCookie);
      const match = /tcs_session=([^;]+)/.exec(header);
      const officialCookie = `${SESSION_COOKIE_NAME}=${match![1]}`;

      const forbidden = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit",
        headers: { cookie: officialCookie },
      });
      expect(forbidden.statusCode).toBe(403);

      const adminSession = createSystemAdminSession(db);
      const admin = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit",
        headers: { cookie: cookieHeader(adminSession.id, sessionSecret) },
      });
      expect(admin.statusCode).toBe(200);
      expect(admin.json().total).toBeGreaterThanOrEqual(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("keys audit rate limits on session id so shared IP does not cross-lock", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const resolveAuth = createResolveAuth({ getDb: () => db, sessionSecret });
    const app = await buildApp({
      db,
      resolveAuth,
      sessionSecret,
      qrPublicKey: keys.publicKey,
      cookieSecure: false,
    });
    try {
      const adminA = createSystemAdminSession(db);
      const adminB = createSystemAdminSession(db);
      const cookieA = cookieHeader(adminA.id, sessionSecret);
      const cookieB = cookieHeader(adminB.id, sessionSecret);

      let limitedA = false;
      for (let i = 0; i < 121; i += 1) {
        const response = await app.inject({
          method: "GET",
          url: "/api/v1/admin/audit",
          remoteAddress: "10.0.0.99",
          headers: { cookie: cookieA },
        });
        if (response.statusCode === 429) {
          limitedA = true;
          break;
        }
        expect(response.statusCode).toBe(200);
      }
      expect(limitedA).toBe(true);

      const other = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit",
        remoteAddress: "10.0.0.99",
        headers: { cookie: cookieB },
      });
      expect(other.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("session cookie signing", () => {
  it("rejects tampered cookies with a timing-safe compare", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const resolveAuth = createResolveAuth({ getDb: () => db, sessionSecret });
    const app = await buildApp({
      db,
      resolveAuth,
      sessionSecret,
      qrPublicKey: keys.publicKey,
    });
    try {
      const admin = createSystemAdminSession(db);
      const good = signSessionCookieValue(admin.id, sessionSecret);
      const badSig = `${admin.id}.${createHmac("sha256", "wrong").update(admin.id).digest("base64url")}`;

      const ok = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${good}` },
      });
      expect(ok.statusCode).toBe(200);

      const bad = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${badSig}` },
      });
      expect(bad.statusCode).toBe(401);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("foreign key / wrong key signatures", () => {
  it("rejects tokens signed with a different Ed25519 key", async () => {
    const { db, paths } = await openTestDb();
    try {
      const { token } = await seedOfficialToken(db, paths);
      const other = generateKeyPairSync("ed25519");
      const verified = await verifyQrTokenJws(other.publicKey, token.compact);
      expect(verified.ok).toBe(false);
    } finally {
      db.close();
    }
  });
});
