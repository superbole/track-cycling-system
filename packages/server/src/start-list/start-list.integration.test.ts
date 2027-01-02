import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  EntryOfficialResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  MeetingResponseSchema,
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
import { listAuditEntries } from "../audit/index.js";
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
      expect(rsDns.statusCode).toBe(403);

      const refereeDns = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: refereeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-referee",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "DNS", version: row.version },
      });
      expect(refereeDns.statusCode).toBe(200);
      const afterDns = StartListResponseSchema.parse(refereeDns.json()).entries[0]!;
      expect(afterDns.status).toBe("DNS");

      const rsReplaceDns = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "wd-rs",
          [IF_MATCH_HEADER]: String(afterDns.version),
        },
        payload: { status: "WD", version: afterDns.version },
      });
      expect(rsReplaceDns.statusCode).toBe(403);

      const refereeClearDns = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: refereeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "clear-dns",
          [IF_MATCH_HEADER]: String(afterDns.version),
        },
        payload: { status: null, version: afterDns.version },
      });
      expect(refereeClearDns.statusCode).toBe(200);
      const cleared = StartListResponseSchema.parse(refereeClearDns.json()).entries[0]!;

      const rsWd = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "wd-rs-fresh",
          [IF_MATCH_HEADER]: String(cleared.version),
        },
        payload: { status: "WD", version: cleared.version },
      });
      expect(rsWd.statusCode).toBe(200);

      const jrReplaceWd = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: refereeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-over-wd",
          [IF_MATCH_HEADER]: String(StartListResponseSchema.parse(rsWd.json()).entries[0]!.version),
        },
        payload: {
          status: "DNS",
          version: StartListResponseSchema.parse(rsWd.json()).entries[0]!.version,
        },
      });
      expect(jrReplaceWd.statusCode).toBe(403);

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

      const wdRow = StartListResponseSchema.parse(rsWd.json()).entries[0]!;
      const rsClearWd = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "clear-wd-rs",
          [IF_MATCH_HEADER]: String(wdRow.version),
        },
        payload: { status: null, version: wdRow.version },
      });
      expect(rsClearWd.statusCode).toBe(200);

      const now = utcNowIso();
      db.prepare(`UPDATE Race SET status = 'racing', updated_at = ? WHERE id = ?`).run(
        now,
        race.id,
      );
      const listRow = StartListResponseSchema.parse(rsClearWd.json()).entries[0]!;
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

  it("lets PC replace a rider status when the primary role could not", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "PC overwrite meeting",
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
      const refereeCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge_referee"],
        "Synthetic Referee",
      );
      const pcCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const race = await createRace(app, meeting.id, rsCookie);
      const entry = await createEntry(app, meeting.id, rsCookie, "2201");
      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "pc-replace-setup",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: race.version,
        },
      });
      const row = StartListResponseSchema.parse(put.json()).entries[0]!;
      const refereeDns = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: refereeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "pc-replace-dns",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "DNS", version: row.version },
      });
      expect(refereeDns.statusCode).toBe(200);
      const dnsRow = StartListResponseSchema.parse(refereeDns.json()).entries[0]!;
      const pcWd = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "pc-replace-wd",
          [IF_MATCH_HEADER]: String(dnsRow.version),
        },
        payload: { status: "WD", version: dnsRow.version },
      });
      expect(pcWd.statusCode).toBe(200);
      expect(StartListResponseSchema.parse(pcWd.json()).entries[0]!.status).toBe("WD");

      // The read names who last changed the row: a status change or a save of the whole list (#485).
      const readRow = async () => {
        const list = await app.inject({
          method: "GET",
          url: `/api/v1/races/${race.id}/start-list`,
          headers: { cookie: pcCookie },
        });
        return StartListResponseSchema.parse(list.json()).entries[0]!;
      };
      const afterStatus = await readRow();
      expect(afterStatus.changedByRole).toBe("pc");
      const current = await app.inject({
        method: "GET",
        url: `/api/v1/races/${race.id}`,
        headers: { cookie: rsCookie },
      });
      const saved = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "list-after-status",
          [IF_MATCH_HEADER]: String((current.json() as { version: number }).version),
        },
        payload: { entries: [{ entryId: entry.id, startPosition: 1 }] },
      });
      expect(saved.statusCode).toBe(200);
      const afterList = await readRow();
      expect(afterList.version).toBe(afterStatus.version + 1);
      expect(afterList.changedByRole).toBe("race_secretary");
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

  it("lets Judge Referee set and clear DNS while closed until the race starts; RS denied", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "DNS closed meeting",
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
      const refereeCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge_referee"],
        "Synthetic Referee",
      );
      const race = await createRace(app, meeting.id, rsCookie);
      const entry = await createEntry(app, meeting.id, rsCookie, "501");
      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-closed-setup",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(200);
      let raceRow = RaceResponseSchema.parse(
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
          [IDEMPOTENCY_KEY_HEADER]: "dns-closed-close",
          [IF_MATCH_HEADER]: String(raceRow.version),
        },
        payload: { version: raceRow.version },
      });
      expect(close.statusCode).toBe(200);
      raceRow = RaceResponseSchema.parse(close.json());
      const row = StartListResponseSchema.parse(put.json()).entries[0]!;

      const rsDnsDenied = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-closed-rs",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "DNS", version: row.version },
      });
      expect(rsDnsDenied.statusCode).toBe(403);

      const dns = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: refereeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-closed-patch",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "DNS", version: row.version },
      });
      expect(dns.statusCode).toBe(200);
      const afterDns = StartListResponseSchema.parse(dns.json()).entries[0]!;
      expect(afterDns.status).toBe("DNS");

      const clear = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: refereeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-closed-clear",
          [IF_MATCH_HEADER]: String(afterDns.version),
        },
        payload: { status: null, version: afterDns.version },
      });
      expect(clear.statusCode).toBe(200);
      expect(StartListResponseSchema.parse(clear.json()).entries[0]!.status).toBeNull();

      const now = utcNowIso();
      db.prepare(`UPDATE Race SET status = 'racing', updated_at = ? WHERE id = ?`).run(
        now,
        race.id,
      );
      const rowAfterClear = StartListResponseSchema.parse(clear.json()).entries[0]!;
      const denied = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "dns-racing-denied",
          [IF_MATCH_HEADER]: String(rowAfterClear.version),
        },
        payload: { status: "DNS", version: rowAfterClear.version },
      });
      expect(denied.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(denied.json()).error.code).toBe("status_not_allowed");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("blocks Race Secretary close and reopen once the race is under way", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Close racing meeting",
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
      const pcCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const race = await createRace(app, meeting.id, rsCookie);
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
      const rsClose = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-racing-rs",
          [IF_MATCH_HEADER]: String(raceRow.version),
        },
        payload: { version: raceRow.version },
      });
      expect(rsClose.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(rsClose.json()).error.code).toBe(
        "start_list_race_underway",
      );

      const pcClose = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-racing-pc",
          [IF_MATCH_HEADER]: String(raceRow.version),
        },
        payload: { version: raceRow.version },
      });
      expect(pcClose.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("preserves statusNote on PATCH when omitted and clears start side with explicit null", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Patch partial meeting",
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
      const entry = await createEntry(app, meeting.id, rsCookie, "601");
      let raceRow = race;
      const putRail = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "side-rail",
          [IF_MATCH_HEADER]: String(raceRow.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1, startSide: "rail" }],
          version: raceRow.version,
        },
      });
      expect(putRail.statusCode).toBe(200);
      raceRow = RaceResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/races/${race.id}`,
            headers: { cookie: rsCookie },
          })
        ).json(),
      );
      const putClearSide = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "side-clear",
          [IF_MATCH_HEADER]: String(raceRow.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1, startSide: null }],
          version: raceRow.version,
        },
      });
      expect(putClearSide.statusCode).toBe(200);
      expect(StartListResponseSchema.parse(putClearSide.json()).entries[0]!.startSide).toBeNull();

      let row = StartListResponseSchema.parse(putClearSide.json()).entries[0]!;
      const withNote = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "note-set",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "WD", statusNote: "Synthetic note", version: row.version },
      });
      expect(withNote.statusCode).toBe(200);
      row = StartListResponseSchema.parse(withNote.json()).entries[0]!;
      expect(row.statusNote).toBe("Synthetic note");

      const noteKept = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "note-kept",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "WD", version: row.version },
      });
      expect(noteKept.statusCode).toBe(200);
      expect(StartListResponseSchema.parse(noteKept.json()).entries[0]!.statusNote).toBe(
        "Synthetic note",
      );

      const noteCleared = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "note-clear",
          [IF_MATCH_HEADER]: String(
            StartListResponseSchema.parse(noteKept.json()).entries[0]!.version,
          ),
        },
        payload: {
          status: "WD",
          statusNote: null,
          version: StartListResponseSchema.parse(noteKept.json()).entries[0]!.version,
        },
      });
      expect(noteCleared.statusCode).toBe(200);
      expect(StartListResponseSchema.parse(noteCleared.json()).entries[0]!.statusNote).toBeNull();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("treats malformed entry events as ineligible without failing the list", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Malformed events meeting",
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
      const good = await createEntry(app, meeting.id, rsCookie, "701");
      const bad = await createEntry(app, meeting.id, rsCookie, "702");
      db.prepare(`UPDATE Entry SET events = ? WHERE id = ?`).run("not-json", bad.id);

      const getList = await app.inject({
        method: "GET",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: { cookie: rsCookie },
      });
      expect(getList.statusCode).toBe(200);
      const listed = StartListResponseSchema.parse(getList.json());
      expect(listed.eligibleEntryCount).toBe(1);

      const seed = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "bad-events-seed",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { seed: true, entries: [], version: race.version },
      });
      expect(seed.statusCode).toBe(200);
      const seeded = StartListResponseSchema.parse(seed.json());
      expect(seeded.entries).toHaveLength(1);
      expect(seeded.entries[0]!.entryId).toBe(good.id);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("defaults start side to rail when the meeting enables rail and blue band", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Rail sides meeting",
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
      const patch = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rails-on",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { startListUseRailSides: true },
      });
      expect(patch.statusCode).toBe(200);
      expect(MeetingResponseSchema.parse(patch.json()).startListUseRailSides).toBe(true);

      const race = await createRace(app, meeting.id, rsCookie);
      const entry = await createEntry(app, meeting.id, rsCookie, "801");
      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rails-put",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(200);
      expect(StartListResponseSchema.parse(put.json()).entries[0]!.startSide).toBe("rail");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("denies Race Secretary PUT on a closed start list but allows WD", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Closed reorder meeting",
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
      const entry = await createEntry(app, meeting.id, rsCookie, "551");
      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "closed-put-setup",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(200);
      const raceRow = RaceResponseSchema.parse(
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
          [IDEMPOTENCY_KEY_HEADER]: "closed-put-close",
          [IF_MATCH_HEADER]: String(raceRow.version),
        },
        payload: { version: raceRow.version },
      });
      expect(close.statusCode).toBe(200);
      const raceAfterClose = RaceResponseSchema.parse(close.json());
      const row = StartListResponseSchema.parse(put.json()).entries[0]!;
      const deniedPut = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "closed-put-denied",
          [IF_MATCH_HEADER]: String(raceAfterClose.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: raceAfterClose.version,
        },
      });
      expect(deniedPut.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(deniedPut.json()).error.code).toBe("start_list_closed");
      const wd = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "closed-put-wd",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "WD", version: row.version },
      });
      expect(wd.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("lets Race Secretary set WD after the start list is closed", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "WD closed meeting",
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
      const entry = await createEntry(app, meeting.id, rsCookie, "601");
      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "wd-closed-setup",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(200);
      const raceRow = RaceResponseSchema.parse(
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
          [IDEMPOTENCY_KEY_HEADER]: "wd-closed-close",
          [IF_MATCH_HEADER]: String(raceRow.version),
        },
        payload: { version: raceRow.version },
      });
      expect(close.statusCode).toBe(200);
      const row = StartListResponseSchema.parse(put.json()).entries[0]!;
      const wd = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entry.id}/status`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "wd-closed-patch",
          [IF_MATCH_HEADER]: String(row.version),
        },
        payload: { status: "WD", version: row.version },
      });
      expect(wd.statusCode).toBe(200);
      expect(StartListResponseSchema.parse(wd.json()).entries[0]!.status).toBe("WD");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 403 forbidden when judge closes or opens the start list", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Close forbidden meeting",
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
      const judgeClose = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: judgeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "judge-close",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(judgeClose.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(judgeClose.json()).error.code).toBe("forbidden");

      const judgeOpen = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/open`,
        headers: {
          cookie: judgeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "judge-open",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(judgeOpen.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(judgeOpen.json()).error.code).toBe("forbidden");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("gives an official the same 403 for a missing race and another meeting's race on start-list PUT", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const mk = (name: string) =>
        createMeeting(db, {
          name,
          ...meetingDatesFromNow(),
          venue: "Synthetic Velodrome",
          trackLengthM: 250,
          level: "national",
        });
      const meeting = mk("Scope own meeting");
      const other = mk("Scope other meeting");
      const rsCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const otherCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        other.id,
        ["race_secretary"],
        "Synthetic Other Secretary",
      );
      const race = await createRace(app, meeting.id, rsCookie);
      const put = (raceId: string, key: string) =>
        app.inject({
          method: "PUT",
          url: `/api/v1/races/${raceId}/start-list`,
          headers: {
            cookie: otherCookie,
            [IDEMPOTENCY_KEY_HEADER]: key,
            [IF_MATCH_HEADER]: "1",
          },
          payload: { version: 1, riders: [] },
        });
      const cross = await put(race.id, "scope-cross");
      const missing = await put("00000000-0000-4000-8000-000000000000", "scope-missing");
      expect(cross.statusCode).toBe(403);
      expect(missing.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(missing.json())).toEqual(
        ApiErrorResponseSchema.parse(cross.json()),
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 200 without bumping version when close or open is repeated", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Idempotent close meeting",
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
      const firstClose = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-once",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(firstClose.statusCode).toBe(200);
      const closedRace = RaceResponseSchema.parse(firstClose.json());
      const closedAt = closedRace.startListClosedAt;
      expect(closedAt).toBeTruthy();

      const secondClose = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-twice",
          [IF_MATCH_HEADER]: String(closedRace.version),
        },
        payload: { version: closedRace.version },
      });
      expect(secondClose.statusCode).toBe(200);
      const afterRepeatClose = RaceResponseSchema.parse(secondClose.json());
      expect(afterRepeatClose.version).toBe(closedRace.version);
      expect(afterRepeatClose.startListClosedAt).toBe(closedAt);
      expect(listAuditEntries(db, { action: "start_list.close", raceId: race.id }).total).toBe(1);

      const firstOpen = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/open`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "open-once",
          [IF_MATCH_HEADER]: String(afterRepeatClose.version),
        },
        payload: { version: afterRepeatClose.version },
      });
      expect(firstOpen.statusCode).toBe(200);
      const openRace = RaceResponseSchema.parse(firstOpen.json());
      expect(openRace.startListClosedAt).toBeNull();

      const secondOpen = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/open`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "open-twice",
          [IF_MATCH_HEADER]: String(openRace.version),
        },
        payload: { version: openRace.version },
      });
      expect(secondOpen.statusCode).toBe(200);
      const afterRepeatOpen = RaceResponseSchema.parse(secondOpen.json());
      expect(afterRepeatOpen.version).toBe(openRace.version);
      expect(afterRepeatOpen.startListClosedAt).toBeNull();
      expect(listAuditEntries(db, { action: "start_list.open", raceId: race.id }).total).toBe(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 403 when an unpermitted role PUTs with a stale race version", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Forbidden PUT meeting",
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
      const entry = await createEntry(app, meeting.id, rsCookie, "701");
      const denied = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: judgeCookie,
          [IDEMPOTENCY_KEY_HEADER]: "judge-put-denied",
          [IF_MATCH_HEADER]: "0",
        },
        payload: {
          entries: [{ entryId: entry.id, startPosition: 1 }],
          version: 999,
        },
      });
      expect(denied.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(denied.json()).error.code).toBe("forbidden");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("locks rail setting after a race has started", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Sides lock meeting",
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
      const now = utcNowIso();
      db.prepare(
        `UPDATE Meeting SET published_at = ?, version = version + 1, updated_at = ? WHERE id = ?`,
      ).run(now, now, meeting.id);
      db.prepare(`UPDATE Race SET status = 'racing', updated_at = ? WHERE id = ?`).run(
        now,
        race.id,
      );
      const meetingRow = MeetingResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/meetings/${meeting.id}`,
            headers: { cookie: rsCookie },
          })
        ).json(),
      );
      const patch = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "sides-lock",
          [IF_MATCH_HEADER]: String(meetingRow.version),
        },
        payload: { startListUseRailSides: true },
      });
      expect(patch.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(patch.json()).error.code).toBe("start_list_sides_locked");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("writes audit when rail sides toggle after publication", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = meetingDatesFromNow();
      const meeting = createMeeting(db, {
        name: "Audit sides meeting",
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
      const now = utcNowIso();
      db.prepare(
        `UPDATE Meeting SET published_at = ?, version = version + 1, updated_at = ? WHERE id = ?`,
      ).run(now, now, meeting.id);
      const meetingRow = MeetingResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/meetings/${meeting.id}`,
            headers: { cookie: rsCookie },
          })
        ).json(),
      );
      const patch = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "audit-sides",
          [IF_MATCH_HEADER]: String(meetingRow.version),
        },
        payload: { startListUseRailSides: true },
      });
      expect(patch.statusCode).toBe(200);
      const audits = listAuditEntries(db, {
        meetingId: meeting.id,
        action: "meeting.update",
      });
      expect(audits.total).toBeGreaterThanOrEqual(1);
      const latest = audits.entries.find(
        (entry) =>
          entry.after &&
          typeof entry.after === "object" &&
          "startListUseRailSides" in entry.after &&
          (entry.after as { startListUseRailSides: boolean }).startListUseRailSides === true,
      );
      expect(latest).toBeDefined();
      expect(latest?.actorRole).toBe("race_secretary");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("records the order WBC was set and keeps it when the rider is re-applied", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "WBC order meeting",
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
      const refereeCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge_referee"],
        "Synthetic Referee",
      );
      const race = await createRace(app, meeting.id, rsCookie);
      const first = await createEntry(app, meeting.id, rsCookie, "3101");
      const second = await createEntry(app, meeting.id, rsCookie, "3102");
      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "wbc-order-setup",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [
            { entryId: first.id, startPosition: 1 },
            { entryId: second.id, startPosition: 2 },
          ],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(200);
      db.prepare(`UPDATE Race SET status = 'racing', updated_at = ? WHERE id = ?`).run(
        utcNowIso(),
        race.id,
      );
      const versionOf = (entryId: string) =>
        (
          db
            .prepare(`SELECT version FROM StartListEntry WHERE race_id = ? AND entry_id = ?`)
            .get(race.id, entryId) as { version: number }
        ).version;
      const sequenceOf = (entryId: string) =>
        (
          db
            .prepare(`SELECT wbc_sequence AS s FROM StartListEntry WHERE entry_id = ?`)
            .get(entryId) as { s: number | null }
        ).s;
      let key = 0;
      const patch = async (entryId: string, payload: Record<string, unknown>) => {
        key += 1;
        const version = versionOf(entryId);
        const response = await app.inject({
          method: "PATCH",
          url: `/api/v1/races/${race.id}/riders/${entryId}/status`,
          headers: {
            cookie: refereeCookie,
            [IDEMPOTENCY_KEY_HEADER]: `wbc-order-${key}`,
            [IF_MATCH_HEADER]: String(version),
          },
          payload: { ...payload, version },
        });
        expect(response.statusCode).toBe(200);
      };

      // The second rider on the list is withdrawn first.
      await patch(second.id, { status: "WBC" });
      await patch(first.id, { status: "WBC" });
      expect(sequenceOf(second.id)).toBe(1);
      expect(sequenceOf(first.id)).toBe(2);

      // Editing the note keeps the rider's slot.
      await patch(second.id, { status: "WBC", statusNote: "crash" });
      expect(sequenceOf(second.id)).toBe(1);

      // Clearing drops the sequence; setting again goes to the back of the queue.
      await patch(second.id, { status: null });
      expect(sequenceOf(second.id)).toBeNull();
      await patch(second.id, { status: "WBC" });
      expect(sequenceOf(second.id)).toBe(3);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("records the order of relegation, keeps it on a later edit and clears it with the status (#454)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "REL order meeting",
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
      const refereeCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge_referee"],
        "Synthetic Referee",
      );
      const race = await createRace(app, meeting.id, rsCookie);
      const first = await createEntry(app, meeting.id, rsCookie, "3201");
      const second = await createEntry(app, meeting.id, rsCookie, "3202");
      const put = await app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/start-list`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rel-order-setup",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: {
          entries: [
            { entryId: first.id, startPosition: 1 },
            { entryId: second.id, startPosition: 2 },
          ],
          version: race.version,
        },
      });
      expect(put.statusCode).toBe(200);
      db.prepare(`UPDATE Race SET status = 'racing', updated_at = ? WHERE id = ?`).run(
        utcNowIso(),
        race.id,
      );
      const versionOf = (entryId: string) =>
        (
          db
            .prepare(`SELECT version FROM StartListEntry WHERE race_id = ? AND entry_id = ?`)
            .get(race.id, entryId) as { version: number }
        ).version;
      const sequenceOf = (entryId: string) =>
        (
          db
            .prepare(`SELECT rel_sequence AS s FROM StartListEntry WHERE entry_id = ?`)
            .get(entryId) as { s: number | null }
        ).s;
      let key = 0;
      const patch = async (entryId: string, payload: Record<string, unknown>) => {
        key += 1;
        const version = versionOf(entryId);
        const response = await app.inject({
          method: "PATCH",
          url: `/api/v1/races/${race.id}/riders/${entryId}/status`,
          headers: {
            cookie: refereeCookie,
            [IDEMPOTENCY_KEY_HEADER]: `rel-order-${key}`,
            [IF_MATCH_HEADER]: String(version),
          },
          payload: { ...payload, version },
        });
        expect(response.statusCode).toBe(200);
      };

      // The second rider on the list is relegated first.
      await patch(second.id, { status: "REL", relToPlace: 5 });
      await patch(first.id, { status: "REL", relToPlace: 5 });
      expect(sequenceOf(second.id)).toBe(1);
      expect(sequenceOf(first.id)).toBe(2);

      // Editing the place keeps the rider's slot.
      await patch(second.id, { status: "REL", relToPlace: 4 });
      expect(sequenceOf(second.id)).toBe(1);

      // Another status, or none, drops the sequence; REL again takes the next one.
      await patch(second.id, { status: "DNF" });
      expect(sequenceOf(second.id)).toBeNull();
      await patch(second.id, { status: "REL", relToPlace: 5 });
      expect(sequenceOf(second.id)).toBe(3);
      await patch(first.id, { status: null });
      expect(sequenceOf(first.id)).toBeNull();
    } finally {
      await app.close();
      db.close();
    }
  });
});
