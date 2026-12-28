import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  EntryOfficialResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  RaceResponseSchema,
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

async function openTestDb() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-entry-guards-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "entry-guards-test",
    },
  });
  return { db, sessionSecret: "entry-guards-test", paths };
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
  roles: Array<"race_secretary" | "pc">,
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

async function createRaceAndEntry(
  app: Awaited<ReturnType<typeof buildTestApp>>,
  meetingId: string,
  rsCookie: string,
) {
  const raceRes = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/races`,
    headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "prog-race-1" },
    payload: {
      eventNo: 1,
      discipline: "points",
      raceGroup: "Elite Men",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
      sprintIntervalLaps: 10,
    },
  });
  expect(raceRes.statusCode).toBe(201);
  const race = RaceResponseSchema.parse(raceRes.json());

  const entryRes = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/entries`,
    headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "entry-201" },
    payload: {
      raceNumber: "201",
      firstName: "Guard",
      lastName: "Rider",
      gender: "M",
      categoryId: "elite-men",
      provinceOrClub: "Club",
      events: ["points"],
    },
  });
  expect(entryRes.statusCode).toBe(201);
  const entry = EntryOfficialResponseSchema.parse(entryRes.json());
  return { race, entry };
}

describe("entry write guards (#103, #147)", () => {
  it("rejects Race Secretary entry writes after start list close and allows PC", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Close Split Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const rsCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const pcCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const { race, entry } = await createRaceAndEntry(app, meeting.id, rsCookie);

      const close = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-1",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(close.statusCode).toBe(200);
      const closedRace = RaceResponseSchema.parse(close.json());

      const denied = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rs-after-close",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { provinceOrClub: "Other", version: entry.version },
      });
      expect(denied.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(denied.json()).error.code).toBe("entry_write_forbidden");

      const allowed = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "pc-after-close",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { provinceOrClub: "PC Club", version: entry.version },
      });
      expect(allowed.statusCode).toBe(200);

      expect(closedRace.startListClosedAt).toBeTruthy();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects category change after racing starts except for PC", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Category Lock Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const rsCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const pcCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const { race, entry } = await createRaceAndEntry(app, meeting.id, rsCookie);

      const beforeRacing = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "cat-before-racing",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: {
          categoryId: "junior-men",
          version: entry.version,
          riderVersion: entry.riderVersion,
        },
      });
      expect(beforeRacing.statusCode).toBe(200);

      const racing = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/status`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "to-racing",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { status: "racing", version: race.version },
      });
      expect(racing.statusCode).toBe(200);

      const current = EntryOfficialResponseSchema.parse(beforeRacing.json());

      const rsDenied = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${current.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "cat-rs-denied",
          [IF_MATCH_HEADER]: String(current.version),
        },
        payload: {
          categoryId: "elite-men",
          version: current.version,
          riderVersion: current.riderVersion,
        },
      });
      expect(rsDenied.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(rsDenied.json()).error.code).toBe(
        "category_change_forbidden",
      );

      const pcAllowed = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${current.id}`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "cat-pc-ok",
          [IF_MATCH_HEADER]: String(current.version),
        },
        payload: {
          categoryId: "elite-men",
          version: current.version,
          riderVersion: current.riderVersion,
        },
      });
      expect(pcAllowed.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });
});
