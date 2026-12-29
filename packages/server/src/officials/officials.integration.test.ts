import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  IDEMPOTENCY_KEY_HEADER,
  OfficialsListResponseSchema,
  OfficialResponseSchema,
  PrintableQrSheetResponseSchema,
  RevokeTokenResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { listAuditEntries } from "../audit/index.js";
import { buildApp } from "../app.js";
import { utcNowIso } from "../db/time.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  createSystemAdminSession,
  issueQrToken,
  loadQrSigningKey,
  patchOfficial,
  signSessionCookieValue,
} from "../auth/index.js";
import { isLiveScreenOfficial } from "../auth/meetings.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";

const PUBLIC_URL = "https://tcs.example.local";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function openTestDb() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-officials-http-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "officials-test-secret" },
  });
  return { db, sessionSecret: "officials-test-secret", paths };
}

function cookieHeader(sessionId: string, secret: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, secret)}`;
}

function meetingDatesFromNow(): { startDate: string; endDate: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

async function seedMeeting(db: SqliteDatabase) {
  return createMeeting(db, {
    name: "Officials Test Meeting",
    ...meetingDatesFromNow(),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
}

async function officialSessionCookie(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  meetingId: string,
  roles: Array<"race_secretary" | "race_director" | "judge" | "pc">,
) {
  const keys = loadQrSigningKey(paths);
  const official = createOfficialWithRoles(db, {
    meetingId,
    personName: "Synthetic Official",
    roles,
  });
  const token = await issueQrToken(db, keys.privateKey, {
    officialId: official.id,
    publicUrl: PUBLIC_URL,
    actor: { role: "system_admin" },
  });
  const session = createOfficialSession(db, { tokenId: token.id, expiresAt: token.expiresAt });
  return { cookie: cookieHeader(session.id, sessionSecret), official };
}

describe("officials and QR routes (SPEC.md 5.6)", () => {
  it("lets Race Secretary list, create, generate tokens, and patch no-op", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const { cookie: rsCookie, official: rs } = await officialSessionCookie(
      db,
      paths,
      sessionSecret,
      meeting.id,
      ["race_secretary"],
    );

    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });

    try {
      const list = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/officials`,
        headers: { cookie: rsCookie },
      });
      if (list.statusCode !== 200) {
        throw new Error(`list: ${list.statusCode} ${JSON.stringify(list.json())}`);
      }
      const listed = OfficialsListResponseSchema.parse(list.json());
      expect(listed.officials.some((o) => o.isLiveScreen)).toBe(true);

      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/officials`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "add-judge-1" },
        payload: { personName: "Synthetic Judge", roles: ["judge"] },
      });
      expect(created.statusCode).toBe(201);
      const judge = OfficialResponseSchema.parse(created.json());

      const generated = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/tokens/generate`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "gen-judge-1" },
        payload: { officialId: judge.id },
      });
      if (generated.statusCode !== 201) {
        throw new Error(`generate: ${generated.statusCode} ${JSON.stringify(generated.json())}`);
      }
      expect(generated.headers["cache-control"]).toBe("no-store");

      const noop = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/officials/${rs.id}`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "noop-rs" },
        payload: { personName: "Synthetic Official", roles: ["race_secretary"] },
      });
      expect(noop.statusCode).toBe(200);

      const judgeDenied = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/officials`,
        headers: {
          cookie: (await officialSessionCookie(db, paths, sessionSecret, meeting.id, ["judge"]))
            .cookie,
          [IDEMPOTENCY_KEY_HEADER]: "judge-denied",
        },
        payload: { personName: "Blocked", roles: ["judge"] },
      });
      expect(judgeDenied.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows Race Secretary to revoke and re-issue tokens", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const official = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: "Token Holder",
      roles: ["judge"],
    });
    const token = await issueQrToken(db, keys.privateKey, {
      officialId: official.id,
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
      "race_secretary",
    ]);

    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });

    try {
      const revoked = await app.inject({
        method: "POST",
        url: `/api/v1/tokens/${token.id}/revoke`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "revoke-1" },
        payload: { reissue: true, reason: "Leaked QR" },
      });
      expect(revoked.statusCode).toBe(200);
      const body = RevokeTokenResponseSchema.parse(revoked.json());
      expect(body.reissued?.qrSvg).toContain("<svg");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 409 when re-issuing an already-revoked token", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const official = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: "Revoked Holder",
      roles: ["judge"],
    });
    const token = await issueQrToken(db, keys.privateKey, {
      officialId: official.id,
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
      "race_secretary",
    ]);

    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });

    try {
      const first = await app.inject({
        method: "POST",
        url: `/api/v1/tokens/${token.id}/revoke`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "revoke-only" },
        payload: { reissue: false },
      });
      expect(first.statusCode).toBe(200);

      const second = await app.inject({
        method: "POST",
        url: `/api/v1/tokens/${token.id}/revoke`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "reissue-revoked" },
        payload: { reissue: true },
      });
      expect(second.statusCode).toBe(409);
      expect(second.json().error?.code).toBe("token_already_revoked");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("still allows System Admin through manage_officials_and_qr", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const adminSession = createSystemAdminSession(db, {});
    const cookie = cookieHeader(adminSession.id, sessionSecret);

    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      adminPassword: "test-admin-password",
      publicUrl: PUBLIC_URL,
    });

    try {
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/officials`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "admin-official" },
        payload: { personName: "Admin Added", roles: ["race_director"] },
      });
      expect(created.statusCode).toBe(201);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("PATCH official over HTTP accepts unchanged body (no-op)", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const { cookie: rsCookie, official: rs } = await officialSessionCookie(
      db,
      paths,
      sessionSecret,
      meeting.id,
      ["race_secretary"],
    );
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });
    try {
      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/officials/${rs.id}`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "noop-http-only" },
        payload: { personName: "Synthetic Official", roles: ["race_secretary"] },
      });
      expect(res.statusCode, JSON.stringify(res.json())).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("audits printable QR sheet views with live token count", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const judge = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: "Sheet Judge",
      roles: ["judge"],
    });
    await issueQrToken(db, keys.privateKey, {
      officialId: judge.id,
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
      "race_secretary",
    ]);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });
    try {
      const before = listAuditEntries(db, { action: "official.qr_sheet_view" }).total;
      const sheet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/officials/printable-qr-sheet`,
        headers: { cookie: rsCookie },
      });
      expect(sheet.statusCode).toBe(200);
      const parsed = PrintableQrSheetResponseSchema.parse(sheet.json());
      const withTokens = parsed.items.filter((item) => item.token !== null).length;
      expect(withTokens).toBeGreaterThan(0);
      const listed = listAuditEntries(db, { action: "official.qr_sheet_view" });
      expect(listed.total).toBe(before + 1);
      const entry = listed.entries[0];
      expect(entry?.actorRole).toBe("race_secretary");
      expect(entry?.after).toEqual({ tokensShown: withTokens });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("writes official.qr_sheet_view when the printable sheet exposes active login links", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const judge = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: "Audited Sheet Judge",
      roles: ["judge"],
    });
    await issueQrToken(db, keys.privateKey, {
      officialId: judge.id,
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
      "race_secretary",
    ]);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });
    try {
      const before = listAuditEntries(db, {
        meetingId: meeting.id,
        action: "official.qr_sheet_view",
      }).total;
      const sheet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/officials/printable-qr-sheet`,
        headers: { cookie: rsCookie },
      });
      expect(sheet.statusCode).toBe(200);
      const after = listAuditEntries(db, {
        meetingId: meeting.id,
        action: "official.qr_sheet_view",
      }).total;
      expect(after).toBe(before + 1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("omits expired tokens from the printable sheet", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const judge = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: "Expired Judge",
      roles: ["judge"],
    });
    const token = await issueQrToken(db, keys.privateKey, {
      officialId: judge.id,
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    db.prepare(`UPDATE QrToken SET expires_at = ? WHERE id = ?`).run(
      utcNowIso(new Date(Date.now() - 60_000)),
      token.id,
    );
    const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
      "race_secretary",
    ]);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });
    try {
      const auditBefore = listAuditEntries(db, {
        meetingId: meeting.id,
        action: "official.qr_sheet_view",
      }).total;
      const sheet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/officials/printable-qr-sheet`,
        headers: { cookie: rsCookie },
      });
      expect(sheet.statusCode).toBe(200);
      const parsed = PrintableQrSheetResponseSchema.parse(sheet.json());
      const judgeRow = parsed.items.find((item) => item.officialId === judge.id);
      expect(judgeRow?.token).toBeNull();
      const tokensOnSheet = parsed.items.filter((item) => item.token !== null).length;
      const auditAfter = listAuditEntries(db, {
        meetingId: meeting.id,
        action: "official.qr_sheet_view",
      }).total;
      if (tokensOnSheet === 0) {
        expect(auditAfter).toBe(auditBefore);
      } else {
        expect(auditAfter).toBe(auditBefore + 1);
      }
    } finally {
      await app.close();
      db.close();
    }
  });

  it("stores token generate idempotency in the same transaction as the issue", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const judge = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: "Idempotent Judge",
      roles: ["judge"],
    });
    const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
      "race_secretary",
    ]);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });
    try {
      const payload = { officialId: judge.id };
      const first = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/tokens/generate`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "gen-atomic-1" },
        payload,
      });
      const second = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/tokens/generate`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "gen-atomic-1" },
        payload,
      });
      expect(first.statusCode).toBe(201);
      expect(second.statusCode).toBe(201);
      const activeCount = db
        .prepare(`SELECT COUNT(*) AS c FROM QrToken WHERE official_id = ? AND revoked_at IS NULL`)
        .get(judge.id) as { c: number };
      expect(activeCount.c).toBe(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("creates the live-screen official when the meeting is created", async () => {
    const { db } = await openTestDb();
    try {
      const meeting = createMeeting(db, {
        name: "Live Screen At Create",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const row = db
        .prepare(
          `SELECT o.id AS id FROM Official o
           JOIN OfficialAssignment a ON a.official_id = o.id AND a.role = 'live_screen'
           WHERE o.meeting_id = ? AND o.person_name IS NULL`,
        )
        .get(meeting.id) as { id: string } | undefined;
      expect(row?.id).toBeDefined();
      expect(isLiveScreenOfficial(db, row!.id)).toBe(true);
    } finally {
      db.close();
    }
  });

  it("does not write when listing officials over HTTP", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
      "race_secretary",
    ]);

    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });

    try {
      const auditBefore = listAuditEntries(db, { meetingId: meeting.id }).total;
      const list = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/officials`,
        headers: { cookie: rsCookie },
      });
      expect(list.statusCode).toBe(200);
      OfficialsListResponseSchema.parse(list.json());
      const auditAfter = listAuditEntries(db, { meetingId: meeting.id }).total;
      expect(auditAfter).toBe(auditBefore);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects PATCH on the live-screen official over HTTP", async () => {
    const { db, sessionSecret, paths } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const meeting = await seedMeeting(db);
    const liveRow = db
      .prepare(
        `SELECT o.id AS id FROM Official o
         JOIN OfficialAssignment a ON a.official_id = o.id AND a.role = 'live_screen'
         WHERE o.meeting_id = ? AND o.person_name IS NULL`,
      )
      .get(meeting.id) as { id: string } | undefined;
    expect(liveRow?.id).toBeDefined();

    const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
      "race_secretary",
    ]);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });
    try {
      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/officials/${liveRow!.id}`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "live-screen-patch" },
        payload: { roles: ["live_screen", "judge"] },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error?.code).toBe("live_screen_immutable");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("patchOfficial no-ops unchanged values without audit rows", async () => {
    const { db } = await openTestDb();
    try {
      const meeting = await seedMeeting(db);
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Same Name",
        roles: ["race_secretary"],
      });
      const before = db
        .prepare(`SELECT COUNT(*) AS c FROM AuditLog WHERE entity_id = ?`)
        .get(official.id) as { c: number };

      patchOfficial(
        db,
        official.id,
        { personName: "Same Name", roles: ["race_secretary"] },
        {
          actor: { role: "race_secretary" },
        },
      );

      const after = db
        .prepare(`SELECT COUNT(*) AS c FROM AuditLog WHERE entity_id = ?`)
        .get(official.id) as { c: number };
      expect(after.c).toBe(before.c);
    } finally {
      db.close();
    }
  });
});
