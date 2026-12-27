import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  MeetingVersionConflictResponseSchema,
  MeetingResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { listAuditEntries } from "../audit/index.js";
import { buildApp } from "../app.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  createSystemAdminSession,
  endSession,
  issueQrToken,
  loadQrSigningKey,
  setOfficialRoles,
  signSessionCookieValue,
} from "../auth/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { utcNowIso } from "../db/time.js";
import {
  findIdempotencyRecord,
  insertIdempotencyRecord,
  purgeExpiredIdempotencyKeys,
} from "./index.js";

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

async function openTestDb(): Promise<{
  db: SqliteDatabase;
  sessionSecret: string;
  paths: ReturnType<typeof resolveDataPaths>;
}> {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-safe-write-http-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "safe-write-test-secret",
    },
  });
  return { db, sessionSecret: "safe-write-test-secret", paths };
}

function cookieHeader(sessionId: string, secret: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, secret)}`;
}

async function buildTestApp(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
) {
  const keys = loadQrSigningKey(paths);
  const resolveAuth = createResolveAuth({ getDb: () => db, sessionSecret });
  return buildApp({
    db,
    resolveAuth,
    sessionSecret,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: PUBLIC_URL,
  });
}

describe("PATCH /api/v1/meetings/:id safe writes", () => {
  it("returns 409 with the current server copy on a stale version", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Version Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const admin = createSystemAdminSession(db);
      const cookie = cookieHeader(admin.id, sessionSecret);

      const first = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "stale-v1",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { name: "Version Meeting Updated" },
      });
      expect(first.statusCode).toBe(200);
      expect(MeetingResponseSchema.parse(first.json()).version).toBe(1);

      const stale = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "stale-v2",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { name: "Should Fail" },
      });
      expect(stale.statusCode).toBe(409);
      const conflict = MeetingVersionConflictResponseSchema.parse(stale.json());
      expect(conflict.error.code).toBe("version_conflict");
      expect(conflict.current).toMatchObject({
        name: "Version Meeting Updated",
        version: 1,
      });
      expect(findIdempotencyRecord(db, admin.id, "stale-v2")).toBeUndefined();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("replays the original response on retry of a successful save (not 409)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Retry Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const admin = createSystemAdminSession(db);
      const cookie = cookieHeader(admin.id, sessionSecret);
      const headers = {
        cookie,
        [IDEMPOTENCY_KEY_HEADER]: "retry-same",
        [IF_MATCH_HEADER]: "0",
      };
      const payload = { name: "Retry Meeting Saved" };

      const first = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers,
        payload,
      });
      expect(first.statusCode).toBe(200);
      const firstBody = MeetingResponseSchema.parse(first.json());
      expect(firstBody.version).toBe(1);

      const retry = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers,
        payload,
      });
      expect(retry.statusCode).toBe(200);
      expect(retry.json()).toEqual(first.json());

      // Version stayed at 1 — the retry did not apply again.
      const get = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: { cookie },
      });
      expect(MeetingResponseSchema.parse(get.json()).version).toBe(1);
      expect(listAuditEntries(db, { action: "meeting.update" }).total).toBe(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 422 when the same idempotency key is reused with a different body", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Reuse Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const admin = createSystemAdminSession(db);
      const cookie = cookieHeader(admin.id, sessionSecret);

      const first = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "reuse-key",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { name: "First Body" },
      });
      expect(first.statusCode).toBe(200);

      const reuse = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "reuse-key",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { name: "Different Body" },
      });
      expect(reuse.statusCode).toBe(422);
      expect(reuse.json()).toEqual({
        error: {
          code: "idempotency_key_reuse",
          message: "Idempotency-Key was already used with a different request",
        },
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 422 when the same key is reused with a different method", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Method Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const admin = createSystemAdminSession(db);
      insertIdempotencyRecord(db, {
        sessionId: admin.id,
        key: "method-key",
        requestHash: "not-matching-hash",
        responseStatus: 200,
        responseBody: { planted: true },
      });

      const response = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie: cookieHeader(admin.id, sessionSecret),
          [IDEMPOTENCY_KEY_HEADER]: "method-key",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { name: "Anything" },
      });
      expect(response.statusCode).toBe(422);
      expect(response.json().error.code).toBe("idempotency_key_reuse");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("replays a successful save when only If-Match changes on retry", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "If-Match Replay Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const admin = createSystemAdminSession(db);
      const cookie = cookieHeader(admin.id, sessionSecret);
      const payload = { name: "Saved Once" };

      const first = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "if-match-replay",
          [IF_MATCH_HEADER]: "0",
        },
        payload,
      });
      expect(first.statusCode).toBe(200);
      const saved = MeetingResponseSchema.parse(first.json());

      const staleMatchRetry = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "if-match-replay",
          [IF_MATCH_HEADER]: "0",
        },
        payload,
      });
      expect(staleMatchRetry.statusCode).toBe(200);
      expect(staleMatchRetry.json()).toEqual(first.json());
      expect(MeetingResponseSchema.parse(staleMatchRetry.json()).version).toBe(saved.version);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects idempotent replay after the official session is revoked (401)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Revoked Session Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Synthetic Secretary",
        roles: ["race_secretary"],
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
      const payload = { venue: "Saved Venue" };

      const saved = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "revoked-session-key",
          [IF_MATCH_HEADER]: "0",
        },
        payload,
      });
      expect(saved.statusCode).toBe(200);
      expect(findIdempotencyRecord(db, session.id, "revoked-session-key")).toBeTruthy();

      endSession(db, session.id);

      const retry = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "revoked-session-key",
          [IF_MATCH_HEADER]: "0",
        },
        payload,
      });
      expect(retry.statusCode).toBe(401);
      expect(retry.json()).toEqual({
        error: {
          code: "unauthorized",
          message: "Authentication required",
        },
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("checks RBAC before idempotency replay (403, not a cached response)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Rbac Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meeting.id,
        personName: "Synthetic Secretary",
        roles: ["race_secretary"],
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

      const saved = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "rbac-key",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { venue: "Updated Venue" },
      });
      expect(saved.statusCode).toBe(200);
      expect(findIdempotencyRecord(db, session.id, "rbac-key")).toBeTruthy();

      // Strip edit permission; session cookie and idempotency row remain.
      setOfficialRoles(db, official.id, ["live_screen"], {
        actor: { role: "system_admin" },
      });

      const retry = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "rbac-key",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { venue: "Updated Venue" },
      });
      expect(retry.statusCode).toBe(403);
      expect(retry.json()).toEqual({
        error: {
          code: "forbidden",
          message: "You do not have permission to perform this action",
        },
      });
      expect(retry.json()).not.toMatchObject({ venue: "Updated Venue" });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("accepts version from the body when If-Match is omitted", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Body Version Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const admin = createSystemAdminSession(db);

      const response = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie: cookieHeader(admin.id, sessionSecret),
          [IDEMPOTENCY_KEY_HEADER]: "body-version-key",
        },
        payload: { version: 0, name: "Named Via Body Version" },
      });
      expect(response.statusCode).toBe(200);
      expect(MeetingResponseSchema.parse(response.json())).toMatchObject({
        name: "Named Via Body Version",
        version: 1,
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("requires Idempotency-Key and a version", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Required Headers Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const admin = createSystemAdminSession(db);
      const cookie = cookieHeader(admin.id, sessionSecret);

      const missingKey = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: { cookie, [IF_MATCH_HEADER]: "0" },
        payload: { name: "X" },
      });
      expect(missingKey.statusCode).toBe(400);
      expect(missingKey.json().error.code).toBe("idempotency_key_required");

      const missingVersion = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "needs-version" },
        payload: { name: "X" },
      });
      expect(missingVersion.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(missingVersion.json()).error.code).toBe(
        "version_required",
      );

      const badKey = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "has space",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { name: "X" },
      });
      expect(badKey.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(badKey.json()).error.code).toBe("bad_request");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 403 when an official reads or writes another meeting", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meetingA = createMeeting(db, {
        name: "Meeting A",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const meetingB = createMeeting(db, {
        name: "Meeting B",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome B",
        trackLengthM: 250,
        level: "national",
      });
      const official = createOfficialWithRoles(db, {
        meetingId: meetingA.id,
        personName: "Synthetic Secretary",
        roles: ["race_secretary"],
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

      const readOther = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meetingB.id}`,
        headers: { cookie },
      });
      expect(readOther.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(readOther.json()).error.code).toBe("forbidden");

      const writeOther = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meetingB.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "cross-meeting",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { name: "Hijacked" },
      });
      expect(writeOther.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(writeOther.json()).error.code).toBe("forbidden");

      const own = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meetingA.id}`,
        headers: { cookie },
      });
      expect(own.statusCode).toBe(200);
      expect(MeetingResponseSchema.parse(own.json()).id).toBe(meetingA.id);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 409 meeting_published with a stable error code", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Published Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      db.prepare(`UPDATE Meeting SET published_at = ? WHERE id = ?`).run(
        "2026-12-25T10:00:00.000Z",
        meeting.id,
      );
      const admin = createSystemAdminSession(db);
      const response = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie: cookieHeader(admin.id, sessionSecret),
          [IDEMPOTENCY_KEY_HEADER]: "published-key",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { name: "After Publish" },
      });
      expect(response.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(response.json())).toEqual({
        error: {
          code: "meeting_published",
          message: "Meeting details cannot be edited after publication",
        },
      });
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("IdempotencyKey 24-hour cleanup", () => {
  it("purges keys older than 24 hours via the shared helper", async () => {
    const { db } = await openTestDb();
    try {
      const session = createSystemAdminSession(db);
      const now = new Date("2026-12-26T18:00:00.000Z");
      insertIdempotencyRecord(db, {
        sessionId: session.id,
        key: "old",
        requestHash: "h1",
        responseStatus: 200,
        responseBody: { ok: 1 },
        createdAt: utcNowIso(new Date(now.getTime() - 24 * 60 * 60 * 1000 - 1)),
      });
      insertIdempotencyRecord(db, {
        sessionId: session.id,
        key: "new",
        requestHash: "h2",
        responseStatus: 200,
        responseBody: { ok: 2 },
        createdAt: utcNowIso(now),
      });

      expect(purgeExpiredIdempotencyKeys(db, { now })).toBe(1);
      expect(findIdempotencyRecord(db, session.id, "old")).toBeUndefined();
      expect(findIdempotencyRecord(db, session.id, "new")).toBeTruthy();
    } finally {
      db.close();
    }
  });
});
