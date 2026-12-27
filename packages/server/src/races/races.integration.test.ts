import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  MeetingResponseSchema,
  RaceResponseSchema,
  RacesListResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  issueQrToken,
  loadQrSigningKey,
  signSessionCookieValue,
} from "../auth/index.js";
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
  const root = mkdtempSync(path.join(tmpdir(), "tcs-races-http-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "races-test-secret",
    },
  });
  return { db, sessionSecret: "races-test-secret", paths };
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
  return buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
    sessionSecret,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: PUBLIC_URL,
  });
}

async function officialCookie(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  meetingId: string,
  roles: Array<"race_secretary" | "judge" | "pc" | "race_director">,
  personName: string,
): Promise<string> {
  const keys = loadQrSigningKey(paths);
  const official = createOfficialWithRoles(db, {
    meetingId,
    personName,
    roles,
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
  return cookieHeader(session.id, sessionSecret);
}

function sampleMeeting(db: SqliteDatabase) {
  return createMeeting(db, {
    name: "Programme Meeting",
    startDate: "2026-12-25",
    endDate: "2026-12-26",
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
}

function sampleRaceBody(overrides: Record<string, unknown> = {}) {
  return {
    eventNo: 1,
    discipline: "points",
    raceGroup: "Elite Men",
    categories: ["elite-men"],
    distanceValue: 10,
    distanceUnit: "km",
    sprintIntervalLaps: 10,
    ...overrides,
  };
}

describe("V0.2 programme and races", () => {
  it("creates a race with computed laps on a 250 m track", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "race-create-1",
        },
        payload: sampleRaceBody(),
      });
      expect(response.statusCode).toBe(201);
      const race = RaceResponseSchema.parse(response.json());
      expect(race.laps).toBe(40);
      expect(race.riddenDistanceM).toBe(10_000);
      expect(race.sprintIntervalLaps).toBe(10);
      expect(race.status).toBe("scheduled");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects distance changes after publication for every role", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "race-create-2" },
        payload: sampleRaceBody(),
      });
      const race = RaceResponseSchema.parse(created.json());

      const published = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/publish`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "publish-1",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { version: 0 },
      });
      expect(published.statusCode).toBe(200);
      expect(MeetingResponseSchema.parse(published.json()).publishedAt).toBeTruthy();

      const patch = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "race-dist-lock",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { distanceValue: 8, distanceUnit: "km", version: race.version },
      });
      expect(patch.statusCode).toBe(409);
      const body = ApiErrorResponseSchema.parse(patch.json());
      expect(body.error.code).toBe("distances_locked");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("requires cancelReason when cancelling via status", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "race-create-3" },
        payload: sampleRaceBody({ eventNo: 3 }),
      });
      const race = RaceResponseSchema.parse(created.json());

      const bad = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/status`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "cancel-bad" },
        payload: { status: "cancelled", version: race.version },
      });
      expect(bad.statusCode).toBe(400);

      const ok = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/status`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "cancel-ok",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          status: "cancelled",
          cancelReason: "Insufficient entries",
          version: race.version,
        },
      });
      expect(ok.statusCode).toBe(200);
      expect(RaceResponseSchema.parse(ok.json())).toMatchObject({
        status: "cancelled",
        cancelReason: "Insufficient entries",
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("has no delete race route", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "race-create-4" },
        payload: sampleRaceBody({ eventNo: 4 }),
      });
      const race = RaceResponseSchema.parse(created.json());
      const response = await app.inject({
        method: "DELETE",
        url: `/api/v1/races/${race.id}`,
        headers: { cookie },
      });
      expect(response.statusCode).toBe(404);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("lists races for a meeting", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge"],
        "Synthetic Judge",
      );
      const create = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: {
          cookie: await officialCookie(
            db,
            paths,
            sessionSecret,
            meeting.id,
            ["race_secretary"],
            "Sec",
          ),
          [IDEMPOTENCY_KEY_HEADER]: "race-list-5",
        },
        payload: sampleRaceBody({ eventNo: 5 }),
      });
      expect(create.statusCode).toBe(201);
      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: { cookie },
      });
      expect(listed.statusCode).toBe(200);
      const body = RacesListResponseSchema.parse(listed.json());
      expect(body.races).toHaveLength(1);
    } finally {
      await app.close();
      db.close();
    }
  });
});
