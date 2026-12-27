import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  EntryOfficialResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  RaceResponseSchema,
  StartListResponseSchema,
  type RaceResponse,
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
import { utcNowIso } from "../db/time.js";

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
  const root = mkdtempSync(path.join(tmpdir(), "tcs-start-list-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "start-list-test-secret",
    },
  });
  return { db, sessionSecret: "start-list-test-secret", paths };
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

type OfficialRoleName = "race_secretary" | "judge" | "judge_referee" | "pc" | "live_screen";

async function officialCookie(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  meetingId: string,
  roles: OfficialRoleName[],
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

async function createRace(
  app: Awaited<ReturnType<typeof buildTestApp>>,
  meetingId: string,
  cookie: string,
  overrides: Record<string, unknown> = {},
): Promise<RaceResponse> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/races`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: `race-${Math.random()}` },
    payload: {
      eventNo: 1,
      discipline: "points",
      raceGroup: "Elite Men",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
      sprintIntervalLaps: 10,
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(201);
  return RaceResponseSchema.parse(response.json());
}

async function createEntry(
  app: Awaited<ReturnType<typeof buildTestApp>>,
  meetingId: string,
  cookie: string,
  raceNumber: string,
) {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/entries`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: `entry-${raceNumber}` },
    payload: {
      raceNumber,
      firstName: "Rider",
      lastName: raceNumber,
      gender: "M",
      categoryId: "elite-men",
      provinceOrClub: "Club A",
      events: ["points", "scratch"],
    },
  });
  expect(response.statusCode).toBe(201);
  return EntryOfficialResponseSchema.parse(response.json());
}

describe("start lists (issue #14)", () => {
  it("builds, seeds, closes and reopens a start list with permission checks", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Start List Meeting",
        ...dates,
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
      const judgeCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge"],
        "Synthetic Judge",
      );
      const race = await createRace(app, meeting.id, rsCookie);
      const entryA = await createEntry(app, meeting.id, rsCookie, "101");
      await createEntry(app, meeting.id, rsCookie, "102");

      const denied = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: judgeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "put-denied",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entryA.id, startPosition: 1 }],
          version: race.version,
        },
      });
      expect(denied.statusCode).toBe(403);

      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "put-rs",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          seed: true,
          entries: [{ entryId: entryA.id, startPosition: 2 }],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(200);
      const list = StartListResponseSchema.parse(put.json());
      expect(list.entries).toHaveLength(2);
      expect(list.entries.map((row) => row.startPosition).sort()).toEqual([2, 3]);

      const raceAfterPut = RaceResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/races/${race.id}`,
            headers: { cookie: rsCookie },
          })
        ).json(),
      );

      const close = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-rs",
          [IF_MATCH_HEADER]: String(raceAfterPut.version),
        },
        payload: { version: raceAfterPut.version },
      });
      expect(close.statusCode).toBe(200);
      const closedRace = RaceResponseSchema.parse(close.json());
      expect(closedRace.startListClosedAt).toBeTruthy();

      const reorderWhenClosed = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "put-closed",
          [IF_MATCH_HEADER]: String(closedRace.version),
        },
        payload: {
          entries: list.entries.map((row, index) => ({
            entryId: row.entryId,
            startPosition: list.entries.length - index,
            version: row.version,
          })),
          version: closedRace.version,
        },
      });
      expect(reorderWhenClosed.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(reorderWhenClosed.json()).error.code).toBe(
        "start_list_closed",
      );

      const pcCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const pcReorder = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "put-pc",
          [IF_MATCH_HEADER]: String(closedRace.version),
        },
        payload: {
          entries: list.entries.map((row, index) => ({
            entryId: row.entryId,
            startPosition: index + 1,
            version: row.version,
          })),
          version: closedRace.version,
        },
      });
      expect(pcReorder.statusCode).toBe(200);

      const raceForOpen = RaceResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/races/${race.id}`,
            headers: { cookie: rsCookie },
          })
        ).json(),
      );

      const open = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/open`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "open-rs",
          [IF_MATCH_HEADER]: String(raceForOpen.version),
        },
        payload: { version: raceForOpen.version },
      });
      expect(open.statusCode).toBe(200);
      expect(RaceResponseSchema.parse(open.json()).startListClosedAt).toBeNull();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("enforces rider status permissions including denied roles", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Status Meeting",
        ...dates,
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
      const judgeCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge"],
        "Synthetic Judge",
      );
      const refereeCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge_referee"],
        "Synthetic Referee",
      );
      const race = await createRace(app, meeting.id, rsCookie);
      const entry = await createEntry(app, meeting.id, rsCookie, "201");

      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "status-setup",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: race.version,
        },
      });
      const list = StartListResponseSchema.parse(put.json());
      const row = list.entries[0]!;

      const judgeDns = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: judgeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-judge",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "DNS", version: row.version },
      });
      expect(judgeDns.statusCode).toBe(403);

      const rsDns = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-rs",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "DNS", version: row.version },
      });
      expect(rsDns.statusCode).toBe(200);
      const afterDns = StartListResponseSchema.parse(rsDns.json()).entries[0]!;
      expect(afterDns.status).toBe("DNS");

      const rsWd = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "wd-rs",
          [IF_MATCH_HEADER]: String(afterDns.version),
        },
        payload: { status: "WD", version: afterDns.version },
      });
      expect(rsWd.statusCode).toBe(200);

      const rsDnfDenied = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dnf-rs",
          [IF_MATCH_HEADER]: String(StartListResponseSchema.parse(rsWd.json()).entries[0]!.version),
        },
        payload: {
          status: "DNF",
          version: StartListResponseSchema.parse(rsWd.json()).entries[0]!.version,
        },
      });
      expect(rsDnfDenied.statusCode).toBe(403);

      const now = utcNowIso();
      db.prepare(`UPDATE Race SET status = 'racing', updated_at = ? WHERE id = ?`).run(
        now,
        race.id,
      );
      const listRow = StartListResponseSchema.parse(rsWd.json()).entries[0]!;
      const refereeDnf = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: refereeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dnf-referee",
          [IF_MATCH_HEADER]: String(listRow.version),
        },
        payload: { status: "DNF", version: listRow.version },
      });
      expect(refereeDnf.statusCode).toBe(200);
      const dnfRow = StartListResponseSchema.parse(refereeDnf.json()).entries[0]!;

      const rsNoteOnDnf = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dnf-note-rs",
          [IF_MATCH_HEADER]: String(dnfRow.version),
        },
        payload: { status: "DNF", statusNote: "should not stick", version: dnfRow.version },
      });
      expect(rsNoteOnDnf.statusCode).toBe(403);

      const rsRelDenied = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rel-rs",
          [IF_MATCH_HEADER]: String(dnfRow.version),
        },
        payload: { status: "REL", relToPlace: 2, version: dnfRow.version },
      });
      expect(rsRelDenied.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("denies start-list PUT while the race is racing", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Racing Meeting",
        ...dates,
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
      const race = await createRace(app, meeting.id, rsCookie);
      const entry = await createEntry(app, meeting.id, rsCookie, "401");
      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "racing-setup",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(200);
      const now = utcNowIso();
      db.prepare(`UPDATE Race SET status = 'racing', updated_at = ? WHERE id = ?`).run(
        now,
        race.id,
      );
      const raceRow = RaceResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/races/${race.id}`,
            headers: { cookie: rsCookie },
          })
        ).json(),
      );
      const denied = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "racing-put",
          [IF_MATCH_HEADER]: String(raceRow.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 2 }],
          version: raceRow.version,
        },
      });
      expect(denied.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(denied.json()).error.code).toBe(
        "start_list_race_underway",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects start-list writes on locked races", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Locked Meeting",
        ...dates,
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
      const race = await createRace(app, meeting.id, rsCookie);
      const entry = await createEntry(app, meeting.id, rsCookie, "301");
      const now = utcNowIso();
      db.prepare(`UPDATE Race SET status = 'official', updated_at = ? WHERE id = ?`).run(
        now,
        race.id,
      );

      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "locked",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(put.json()).error.code).toBe("race_locked");
    } finally {
      await app.close();
      db.close();
    }
  });
});
