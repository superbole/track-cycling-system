import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  MeetingResponseSchema,
  CreateRacesBatchResponseSchema,
  RaceResponseSchema,
  RacesListResponseSchema,
  type RaceStatus,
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
  issueQrToken,
  loadQrSigningKey,
  signSessionCookieValue,
  type MeetingRow,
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

type OfficialRoleName = "race_secretary" | "judge" | "pc" | "race_director";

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

function sampleMeeting(db: SqliteDatabase): MeetingRow {
  const dates = meetingDatesFromNow();
  return createMeeting(db, {
    name: "Programme Meeting",
    startDate: dates.startDate,
    endDate: dates.endDate,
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

function setRaceStatus(db: SqliteDatabase, raceId: string, status: RaceStatus): void {
  const now = utcNowIso();
  db.prepare(`UPDATE Race SET status = ?, updated_at = ? WHERE id = ?`).run(status, now, raceId);
}

function publishMeetingInDb(db: SqliteDatabase, meetingId: string): void {
  const now = utcNowIso();
  db.prepare(
    `UPDATE Meeting SET published_at = ?, version = version + 1, updated_at = ? WHERE id = ?`,
  ).run(now, now, meetingId);
}

async function createRaceHttp(
  app: Awaited<ReturnType<typeof buildTestApp>>,
  meetingId: string,
  cookie: string,
  idempotencyKey: string,
  overrides: Record<string, unknown> = {},
): Promise<RaceResponse> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/races`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    payload: sampleRaceBody(overrides),
  });
  expect(response.statusCode).toBe(201);
  return RaceResponseSchema.parse(response.json());
}

async function cancelRaceHttp(
  app: Awaited<ReturnType<typeof buildTestApp>>,
  race: RaceResponse,
  cookie: string,
  idempotencyKey: string,
  cancelReason: string,
) {
  return updateRaceStatusHttp(app, race, cookie, idempotencyKey, {
    status: "cancelled",
    cancelReason,
  });
}

async function updateRaceStatusHttp(
  app: Awaited<ReturnType<typeof buildTestApp>>,
  race: RaceResponse,
  cookie: string,
  idempotencyKey: string,
  body: { status: RaceStatus; cancelReason?: string },
) {
  return app.inject({
    method: "PATCH",
    url: `/api/v1/races/${race.id}/status`,
    headers: {
      cookie,
      [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
      [IF_MATCH_HEADER]: String(race.version),
    },
    payload: {
      ...body,
      version: race.version,
    },
  });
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
      const race = await createRaceHttp(app, meeting.id, cookie, "race-create-1");
      expect(race.laps).toBe(40);
      expect(race.riddenDistanceM).toBe(10_000);
      expect(race.sprintIntervalLaps).toBe(10);
      expect(race.status).toBe("scheduled");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("keeps the day of a race within the meeting's dates (#516)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    const meeting = sampleMeeting(db);
    db.prepare(`UPDATE Meeting SET end_date = date(start_date, '+1 day') WHERE id = ?`).run(
      meeting.id,
    );
    const cookie = await officialCookie(
      db,
      paths,
      sessionSecret,
      meeting.id,
      ["race_secretary"],
      "Synthetic Secretary",
    );
    const headers = (key: string) => ({ cookie, [IDEMPOTENCY_KEY_HEADER]: key });
    const create = (key: string, day: number) =>
      app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: headers(key),
        payload: sampleRaceBody({ day }),
      });
    const refused = await create("day-3", 3);
    expect(refused.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(refused.json()).error.code).toBe("day_outside_meeting");

    const created = await create("day-2", 2);
    expect(created.statusCode, created.body).toBe(201);
    const race = RaceResponseSchema.parse(created.json());
    expect(race.day).toBe(2);
    const patch = (key: string, body: object) =>
      app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}`,
        headers: headers(key),
        payload: { version: race.version, ...body },
      });
    expect((await patch("to-5", { day: 5 })).statusCode).toBe(400);
    const cleared = await patch("clear", { day: null });
    expect(RaceResponseSchema.parse(cleared.json()).day).toBeNull();

    // A race left on a day the shortened meeting no longer has can still be edited.
    const second = RaceResponseSchema.parse(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/meetings/${meeting.id}/races`,
          headers: headers("second"),
          payload: sampleRaceBody({ day: 2, eventNo: 2 }),
        })
      ).json(),
    );
    db.prepare(`UPDATE Meeting SET end_date = start_date WHERE id = ?`).run(meeting.id);
    const edited = await app.inject({
      method: "PATCH",
      url: `/api/v1/races/${second.id}`,
      headers: headers("edit-second"),
      payload: { version: second.version, startTime: "10:30" },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(RaceResponseSchema.parse(edited.json()).day).toBe(2);
    await app.close();
    db.close();
  });

  it("refuses to shorten a meeting past a race's day, and names the races (#578)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    const meeting = sampleMeeting(db);
    db.prepare(`UPDATE Meeting SET end_date = date(start_date, '+2 days') WHERE id = ?`).run(
      meeting.id,
    );
    const cookie = await officialCookie(
      db,
      paths,
      sessionSecret,
      meeting.id,
      ["race_secretary"],
      "Synthetic Secretary",
    );
    let n = 0;
    const send = (method: "POST" | "PATCH", url: string, payload: object) =>
      app.inject({
        method,
        url,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: `shorten-${(n += 1)}` },
        payload,
      });
    const addRace = async (eventNo: number, day: number | null) => {
      const created = await send(
        "POST",
        `/api/v1/meetings/${meeting.id}/races`,
        sampleRaceBody({ eventNo, day }),
      );
      expect(created.statusCode, created.body).toBe(201);
      return RaceResponseSchema.parse(created.json());
    };
    const onDay3 = await addRace(1, 3);
    const onDay2 = await addRace(2, 2);
    await addRace(3, null);
    const cancelled = await addRace(4, 3);
    db.prepare(`UPDATE Race SET status = 'cancelled', cancel_reason = 'Rain' WHERE id = ?`).run(
      cancelled.id,
    );

    const readMeeting = () =>
      db
        .prepare(
          `SELECT start_date AS startDate, end_date AS endDate, version FROM Meeting WHERE id = ?`,
        )
        .get(meeting.id) as { startDate: string; endDate: string; version: number };
    const patchMeeting = (body: object) =>
      send("PATCH", `/api/v1/meetings/${meeting.id}`, { version: readMeeting().version, ...body });
    const before = readMeeting();
    const oneDay = { endDate: before.startDate };

    const refused = await patchMeeting(oneDay);
    expect(refused.statusCode, refused.body).toBe(409);
    const { error } = ApiErrorResponseSchema.parse(refused.json());
    expect(error.code).toBe("races_outside_meeting");
    expect(error.message).toContain("event 1 (day 3), event 2 (day 2).");
    expect(readMeeting()).toEqual(before);
    // A later first day removes days as well.
    expect((await patchMeeting({ startDate: before.endDate })).statusCode).toBe(409);
    // Other details, and a longer meeting, are not affected.
    expect((await patchMeeting({ venue: "Synthetic Track" })).statusCode).toBe(200);

    // Move one race, clear the other, and the dates can change.
    const move = (race: { id: string; version: number }, day: number | null) =>
      send("PATCH", `/api/v1/races/${race.id}`, { version: race.version, day });
    expect((await move(onDay3, 1)).statusCode).toBe(200);
    expect((await move(onDay2, null)).statusCode).toBe(200);
    const shortened = await patchMeeting(oneDay);
    expect(shortened.statusCode, shortened.body).toBe(200);

    // A race left outside by an older version can still be edited, and moved back in.
    db.prepare(`UPDATE Race SET day = 3 WHERE id = ?`).run(onDay3.id);
    const edited = await send("PATCH", `/api/v1/races/${onDay3.id}`, {
      version: onDay3.version + 1,
      startTime: "10:30",
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect((await patchMeeting({ venue: "Synthetic Velodrome" })).statusCode).toBe(200);
    const left = RaceResponseSchema.parse(edited.json());
    const worse = await move(left, 2);
    expect(ApiErrorResponseSchema.parse(worse.json()).error.code).toBe("day_outside_meeting");
    expect((await move(left, 1)).statusCode).toBe(200);
    await app.close();
    db.close();
  });

  it("rejects ridden distance outside the one-lap band on create", async () => {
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
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "ridden-bounds" },
        payload: {
          ...sampleRaceBody({ eventNo: 99 }),
          riddenDistanceM: 9000,
        },
      });
      expect(response.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(response.json()).error.code).toBe(
        "ridden_distance_out_of_bounds",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects PATCH distance changes after publication (including PC via PATCH)", async () => {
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
      const race = await createRaceHttp(app, meeting.id, cookie, "race-create-2");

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

      const pcCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const pcPatch = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "pc-dist-lock",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { distanceValue: 8, distanceUnit: "km", version: race.version },
      });
      expect(pcPatch.statusCode).toBe(409);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("locks sprintIntervalLaps after publication", async () => {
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
      const race = await createRaceHttp(app, meeting.id, cookie, "sprint-lock-1", { eventNo: 98 });
      publishMeetingInDb(db, meeting.id);

      const patch = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "sprint-lock-patch",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { sprintIntervalLaps: 5, version: race.version },
      });
      expect(patch.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(patch.json()).error.code).toBe("distances_locked");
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
      const race = await createRaceHttp(app, meeting.id, cookie, "race-create-3", { eventNo: 3 });

      const bad = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/status`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "cancel-bad" },
        payload: { status: "cancelled", version: race.version },
      });
      expect(bad.statusCode).toBe(400);

      const ok = await cancelRaceHttp(app, race, cookie, "cancel-ok", "Insufficient entries");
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

  it("gives an official the same forbidden response for a missing race and another meeting's race", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const otherMeeting = sampleMeeting(db);
      const secretary = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const otherSecretary = await officialCookie(
        db,
        paths,
        sessionSecret,
        otherMeeting.id,
        ["race_secretary"],
        "Synthetic Other Secretary",
      );
      const race = await createRaceHttp(app, meeting.id, secretary, "scope-own-create", {
        eventNo: 5,
      });

      // Own meeting still works.
      const own = await app.inject({
        method: "GET",
        url: `/api/v1/races/${race.id}`,
        headers: { cookie: secretary },
      });
      expect(own.statusCode).toBe(200);

      const crossMeeting = await app.inject({
        method: "GET",
        url: `/api/v1/races/${race.id}`,
        headers: { cookie: otherSecretary },
      });
      const missing = await app.inject({
        method: "GET",
        url: "/api/v1/races/00000000-0000-4000-8000-000000000000",
        headers: { cookie: otherSecretary },
      });
      expect(crossMeeting.statusCode).toBe(403);
      expect(missing.statusCode).toBe(crossMeeting.statusCode);
      expect(ApiErrorResponseSchema.parse(missing.json())).toEqual(
        ApiErrorResponseSchema.parse(crossMeeting.json()),
      );
      expect(ApiErrorResponseSchema.parse(missing.json()).error.code).toBe("forbidden");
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
      const race = await createRaceHttp(app, meeting.id, cookie, "race-create-4", { eventNo: 4 });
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
      await createRaceHttp(
        app,
        meeting.id,
        await officialCookie(db, paths, sessionSecret, meeting.id, ["race_secretary"], "Sec"),
        "race-list-5",
        { eventNo: 5 },
      );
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

describe("race lock (SPEC.md 4.7 rule 4)", () => {
  it("rejects PATCH setup on a cancelled race with race_locked", async () => {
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
      let race = await createRaceHttp(app, meeting.id, cookie, "lock-cancel-1", { eventNo: 10 });
      const cancelled = await cancelRaceHttp(
        app,
        race,
        cookie,
        "lock-cancel-1b",
        "Insufficient entries",
      );
      race = RaceResponseSchema.parse(cancelled.json());

      const patch = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "lock-cancel-patch",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { raceGroup: "New name", version: race.version },
      });
      expect(patch.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(patch.json()).error.code).toBe("race_locked");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects PATCH setup on an official race with race_locked", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const race = await createRaceHttp(app, meeting.id, cookie, "lock-official-1", {
        eventNo: 11,
      });
      setRaceStatus(db, race.id, "official");
      const locked = getRaceVersion(db, race.id);

      const patch = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "lock-official-patch",
          [IF_MATCH_HEADER]: String(locked),
        },
        payload: { raceGroup: "New name", version: locked },
      });
      expect(patch.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(patch.json()).error.code).toBe("race_locked");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects repeat cancel on an already-cancelled race with race_locked", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      let race = await createRaceHttp(app, meeting.id, cookie, "repeat-cancel-1", { eventNo: 12 });
      const first = await cancelRaceHttp(app, race, cookie, "repeat-cancel-1b", "First reason");
      race = RaceResponseSchema.parse(first.json());

      const second = await cancelRaceHttp(app, race, cookie, "repeat-cancel-2", "New reason");
      expect(second.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(second.json()).error.code).toBe("race_locked");
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("cancel permissions (SPEC.md 5.6)", () => {
  it("allows Race Secretary before racing and denies after racing starts", async () => {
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
      let race = await createRaceHttp(app, meeting.id, cookie, "rs-cancel-1", { eventNo: 20 });
      const before = await cancelRaceHttp(app, race, cookie, "rs-cancel-before", "Before racing");
      expect(before.statusCode).toBe(200);

      race = await createRaceHttp(app, meeting.id, cookie, "rs-cancel-2", { eventNo: 21 });
      setRaceStatus(db, race.id, "racing");
      race = { ...race, status: "racing", version: getRaceVersion(db, race.id) };

      const after = await cancelRaceHttp(app, race, cookie, "rs-cancel-after", "After racing");
      expect(after.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(after.json()).error.code).toBe("cancel_not_allowed");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows Race Director before publication and denies after publication", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_director"],
        "Synthetic Director",
      );
      let race = await createRaceHttp(app, meeting.id, cookie, "rd-cancel-1", { eventNo: 22 });
      const before = await cancelRaceHttp(app, race, cookie, "rd-cancel-before", "Before publish");
      expect(before.statusCode).toBe(200);

      race = await createRaceHttp(app, meeting.id, cookie, "rd-cancel-2", { eventNo: 23 });
      publishMeetingInDb(db, meeting.id);

      const after = await cancelRaceHttp(app, race, cookie, "rd-cancel-after", "After publish");
      expect(after.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(after.json()).error.code).toBe("cancel_not_allowed");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows PC to cancel in any race state", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const secretaryCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      let race = await createRaceHttp(app, meeting.id, secretaryCookie, "pc-cancel-1", {
        eventNo: 24,
      });
      publishMeetingInDb(db, meeting.id);
      setRaceStatus(db, race.id, "racing");
      race = { ...race, status: "racing", version: getRaceVersion(db, race.id) };

      const pcCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const ok = await cancelRaceHttp(app, race, pcCookie, "pc-cancel-racing", "PC override");
      expect(ok.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("denies judge cancel with forbidden", async () => {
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
      const race = await createRaceHttp(
        app,
        meeting.id,
        await officialCookie(db, paths, sessionSecret, meeting.id, ["race_secretary"], "Sec"),
        "judge-cancel-create",
        { eventNo: 25 },
      );

      const response = await cancelRaceHttp(app, race, cookie, "judge-cancel", "Should fail");
      expect(response.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(response.json()).error.code).toBe("forbidden");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("denies Race Secretary rolling racing or provisional back to scheduled or start_list", async () => {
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
      const race = await createRaceHttp(app, meeting.id, cookie, "rollback-rs-1", {
        eventNo: 30,
      });

      setRaceStatus(db, race.id, "racing");
      let version = getRaceVersion(db, race.id);
      const fromRacing = await updateRaceStatusHttp(
        app,
        { ...race, version },
        cookie,
        "rs-racing-scheduled",
        {
          status: "scheduled",
        },
      );
      expect(fromRacing.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(fromRacing.json()).error.code).toBe("status_not_allowed");

      setRaceStatus(db, race.id, "provisional");
      version = getRaceVersion(db, race.id);
      const fromProvisional = await updateRaceStatusHttp(
        app,
        { ...race, status: "provisional", version },
        cookie,
        "rs-prov-start-list",
        { status: "start_list" },
      );
      expect(fromProvisional.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(fromProvisional.json()).error.code).toBe(
        "status_not_allowed",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows Race Secretary to move between scheduled and start_list", async () => {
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
      const race = await createRaceHttp(app, meeting.id, cookie, "rs-sched-list-1", {
        eventNo: 31,
      });

      const toStartList = await updateRaceStatusHttp(app, race, cookie, "rs-to-start-list", {
        status: "start_list",
      });
      expect(toStartList.statusCode).toBe(200);
      const onStartList = RaceResponseSchema.parse(toStartList.json());

      const backToScheduled = await updateRaceStatusHttp(
        app,
        onStartList,
        cookie,
        "rs-to-scheduled",
        { status: "scheduled" },
      );
      expect(backToScheduled.statusCode).toBe(200);
      expect(RaceResponseSchema.parse(backToScheduled.json()).status).toBe("scheduled");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows PC to roll racing or provisional back to scheduled or start_list", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const race = await createRaceHttp(app, meeting.id, cookie, "pc-rollback-1", { eventNo: 32 });

      setRaceStatus(db, race.id, "racing");
      const versionRacing = getRaceVersion(db, race.id);
      const rollback = await updateRaceStatusHttp(
        app,
        { ...race, status: "racing", version: versionRacing },
        cookie,
        "pc-racing-scheduled",
        { status: "scheduled" },
      );
      expect(rollback.statusCode).toBe(200);
      expect(RaceResponseSchema.parse(rollback.json()).status).toBe("scheduled");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows cancel when any held role permits it (director + secretary after publication)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_director", "race_secretary"],
        "Synthetic Dual Role",
      );
      const race = await createRaceHttp(app, meeting.id, cookie, "dual-cancel-1", { eventNo: 26 });
      publishMeetingInDb(db, meeting.id);

      const ok = await cancelRaceHttp(
        app,
        race,
        cookie,
        "dual-cancel-ok",
        "Secretary role still valid",
      );
      expect(ok.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("publish programme (SPEC.md 5.6)", () => {
  async function publishHttp(
    app: Awaited<ReturnType<typeof buildTestApp>>,
    meeting: MeetingRow,
    cookie: string,
    key: string,
  ) {
    return app.inject({
      method: "POST",
      url: `/api/v1/meetings/${meeting.id}/publish`,
      headers: {
        cookie,
        [IDEMPOTENCY_KEY_HEADER]: key,
        [IF_MATCH_HEADER]: "0",
      },
      payload: { version: 0 },
    });
  }

  it("allows Race Secretary, Race Director and PC; denies judge", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      for (const role of ["race_secretary", "race_director", "pc"] as const) {
        const meeting = sampleMeeting(db);
        const cookie = await officialCookie(
          db,
          paths,
          sessionSecret,
          meeting.id,
          [role],
          `Synthetic ${role}`,
        );
        await createRaceHttp(
          app,
          meeting.id,
          await officialCookie(db, paths, sessionSecret, meeting.id, ["race_secretary"], "Sec"),
          `pub-race-${role}`,
          { eventNo: 1 },
        );
        const res = await publishHttp(app, meeting, cookie, `publish-${role}`);
        expect(res.statusCode, role).toBe(200);
      }

      const meeting = sampleMeeting(db);
      const judgeCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge"],
        "Synthetic Judge",
      );
      const denied = await publishHttp(app, meeting, judgeCookie, "publish-judge");
      expect(denied.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("race programme audit log (#173)", () => {
  it("writes audit rows for race create, update, cancel, status change, and meeting publish", async () => {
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

      const race = await createRaceHttp(app, meeting.id, cookie, "audit-create-1", {
        eventNo: 88,
      });
      expect(listAuditEntries(db, { action: "race.create", entityId: race.id }).total).toBe(1);

      const patched = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "audit-patch-1",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { raceGroup: "Elite Men revised", version: race.version },
      });
      expect(patched.statusCode).toBe(200);
      const updated = RaceResponseSchema.parse(patched.json());
      expect(listAuditEntries(db, { action: "race.update", entityId: race.id }).total).toBe(1);

      const startList = await updateRaceStatusHttp(app, updated, cookie, "audit-status-1", {
        status: "start_list",
      });
      expect(startList.statusCode).toBe(200);
      const statusAudits = listAuditEntries(db, { action: "race.status", entityId: race.id });
      expect(statusAudits.entries.some((entry) => entry.after?.status === "start_list")).toBe(true);

      const cancelled = await cancelRaceHttp(
        app,
        RaceResponseSchema.parse(startList.json()),
        cookie,
        "audit-cancel-1",
        "Weather",
      );
      expect(cancelled.statusCode).toBe(200);
      const cancelAudit = listAuditEntries(db, {
        action: "race.status",
        entityId: race.id,
      }).entries.find((entry) => entry.after?.status === "cancelled");
      expect(cancelAudit?.reason).toBe("Weather");

      const publish = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/publish`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "audit-publish-1",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { version: 0 },
      });
      expect(publish.statusCode).toBe(200);
      expect(listAuditEntries(db, { action: "meeting.publish", entityId: meeting.id }).total).toBe(
        1,
      );
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("PC shorten published race (#215)", () => {
  async function shortenRaceHttp(
    app: Awaited<ReturnType<typeof buildTestApp>>,
    race: RaceResponse,
    cookie: string,
    key: string,
    body: { distanceValue: number; distanceUnit: "m" | "km" | "laps"; reason: string },
  ) {
    return app.inject({
      method: "POST",
      url: `/api/v1/races/${race.id}/shorten`,
      headers: {
        cookie,
        [IDEMPOTENCY_KEY_HEADER]: key,
        [IF_MATCH_HEADER]: String(race.version),
      },
      payload: { ...body, version: race.version },
    });
  }

  it("allows PC before start, denies others, missing reason, and after racing starts", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const secretaryCookie = await officialCookie(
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
      let race = await createRaceHttp(app, meeting.id, secretaryCookie, "shorten-1", {
        eventNo: 40,
      });
      publishMeetingInDb(db, meeting.id);

      const rsDenied = await shortenRaceHttp(app, race, secretaryCookie, "shorten-rs", {
        distanceValue: 8,
        distanceUnit: "km",
        reason: "Weather",
      });
      expect(rsDenied.statusCode).toBe(403);

      const noReason = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/shorten`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "shorten-no-reason",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { distanceValue: 8, distanceUnit: "km", reason: "  ", version: race.version },
      });
      expect(noReason.statusCode).toBe(400);

      const ok = await shortenRaceHttp(app, race, pcCookie, "shorten-ok", {
        distanceValue: 8,
        distanceUnit: "km",
        reason: "Programme running late",
      });
      expect(ok.statusCode).toBe(200);
      const shortened = RaceResponseSchema.parse(ok.json());
      expect(shortened.laps).toBe(32);
      expect(shortened.riddenDistanceM).toBe(8000);

      const audits = listAuditEntries(db, { action: "race.shorten", entityId: race.id });
      expect(audits.total).toBe(1);
      expect(audits.entries[0]?.reason).toBe("Programme running late");

      setRaceStatus(db, race.id, "racing");
      race = { ...shortened, status: "racing", version: getRaceVersion(db, race.id) };
      const afterStart = await shortenRaceHttp(app, race, pcCookie, "shorten-racing", {
        distanceValue: 6,
        distanceUnit: "km",
        reason: "Too late",
      });
      expect(afterStart.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(afterStart.json()).error.code).toBe(
        "shorten_race_started",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 422 when shortening a Points Race below its sprint interval (#230)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = sampleMeeting(db);
      const secretaryCookie = await officialCookie(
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
      const race = await createRaceHttp(app, meeting.id, secretaryCookie, "shorten-sprint-1", {
        eventNo: 41,
        sprintIntervalLaps: 10,
        distanceValue: 10,
        distanceUnit: "km",
      });
      publishMeetingInDb(db, meeting.id);

      const belowInterval = await shortenRaceHttp(app, race, pcCookie, "shorten-sprint-bad", {
        distanceValue: 2,
        distanceUnit: "km",
        reason: "Would break sprint spacing",
      });
      expect(belowInterval.statusCode).toBe(422);
      expect(ApiErrorResponseSchema.parse(belowInterval.json()).error.code).toBe(
        "shorten_below_sprint_interval",
      );
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("race PATCH idempotency (#171)", () => {
  it("returns 400 idempotency_key_required on race PATCH when Idempotency-Key is missing", async () => {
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
      const race = await createRaceHttp(app, meeting.id, cookie, "idem-race-1", { eventNo: 50 });

      const patchMissing = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}`,
        headers: { cookie, [IF_MATCH_HEADER]: String(race.version) },
        payload: { round: "Semi", version: race.version },
      });
      expect(patchMissing.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(patchMissing.json()).error.code).toBe(
        "idempotency_key_required",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 400 idempotency_key_required on race status PATCH when Idempotency-Key is missing", async () => {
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
      const race = await createRaceHttp(app, meeting.id, cookie, "idem-race-2", { eventNo: 51 });

      const statusMissing = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/status`,
        headers: { cookie, [IF_MATCH_HEADER]: String(race.version) },
        payload: { status: "start_list", version: race.version },
      });
      expect(statusMissing.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(statusMissing.json()).error.code).toBe(
        "idempotency_key_required",
      );
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("programme batch create (#295)", () => {
  async function setup(roles: OfficialRoleName[] = ["race_secretary"]) {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    const meeting = sampleMeeting(db);
    const cookie = await officialCookie(db, paths, sessionSecret, meeting.id, roles, "Synthetic");
    return { db, app, meeting, cookie };
  }

  const batch = (cookie: string, key: string, races: unknown[]) => ({
    method: "POST" as const,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key },
    payload: { races },
  });

  it("creates several races atomically, audits once and replays on the same key", async () => {
    const { db, app, meeting, cookie } = await setup();
    try {
      const url = `/api/v1/meetings/${meeting.id}/races/batch`;
      const races = [
        sampleRaceBody({ eventNo: 1 }),
        sampleRaceBody({ eventNo: 2, discipline: "scratch", sprintIntervalLaps: null }),
      ];
      const first = await app.inject({ url, ...batch(cookie, "batch-1", races) });
      expect(first.statusCode).toBe(201);
      const body = CreateRacesBatchResponseSchema.parse(first.json());
      expect(body.races.map((r) => r.eventNo)).toEqual([1, 2]);

      const replay = await app.inject({ url, ...batch(cookie, "batch-1", races) });
      expect(replay.statusCode).toBe(201);
      expect(CreateRacesBatchResponseSchema.parse(replay.json())).toEqual(body);
      expect(listRacesCount(db, meeting.id)).toBe(2);
      expect(listAuditEntries(db, { action: "race.create_batch" }).total).toBe(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rolls everything back when one race fails", async () => {
    const { db, app, meeting, cookie } = await setup();
    try {
      await createRaceHttp(app, meeting.id, cookie, "existing", { eventNo: 5 });
      const response = await app.inject({
        url: `/api/v1/meetings/${meeting.id}/races/batch`,
        ...batch(cookie, "batch-2", [
          sampleRaceBody({ eventNo: 6 }),
          sampleRaceBody({ eventNo: 5 }),
        ]),
      });
      expect(response.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(response.json()).error.code).toBe("event_no_taken");
      expect(listRacesCount(db, meeting.id)).toBe(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects duplicate event numbers in the request and an empty batch", async () => {
    const { db, app, meeting, cookie } = await setup();
    try {
      const url = `/api/v1/meetings/${meeting.id}/races/batch`;
      const dup = await app.inject({
        url,
        ...batch(cookie, "batch-3", [sampleRaceBody(), sampleRaceBody()]),
      });
      expect(dup.statusCode).toBe(400);
      ApiErrorResponseSchema.parse(dup.json());
      const empty = await app.inject({ url, ...batch(cookie, "batch-4", []) });
      expect(empty.statusCode).toBe(400);
      expect(listRacesCount(db, meeting.id)).toBe(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("requires programme permission and an unpublished programme", async () => {
    const judge = await setup(["judge"]);
    try {
      const denied = await judge.app.inject({
        url: `/api/v1/meetings/${judge.meeting.id}/races/batch`,
        ...batch(judge.cookie, "batch-5", [sampleRaceBody()]),
      });
      expect(denied.statusCode).toBe(403);
    } finally {
      await judge.app.close();
      judge.db.close();
    }

    const { db, app, meeting, cookie } = await setup();
    try {
      publishMeetingInDb(db, meeting.id);
      const locked = await app.inject({
        url: `/api/v1/meetings/${meeting.id}/races/batch`,
        ...batch(cookie, "batch-6", [sampleRaceBody()]),
      });
      expect(locked.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(locked.json()).error.code).toBe("programme_locked");
      const missingKey = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races/batch`,
        headers: { cookie },
        payload: { races: [sampleRaceBody()] },
      });
      expect(missingKey.statusCode).toBe(400);
    } finally {
      await app.close();
      db.close();
    }
  });
});

function listRacesCount(db: SqliteDatabase, meetingId: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM Race WHERE meeting_id = ?`).get(meetingId) as {
    n: number;
  };
  return row.n;
}

function getRaceVersion(db: SqliteDatabase, raceId: string): number {
  const row = db.prepare(`SELECT version FROM Race WHERE id = ?`).get(raceId) as
    { version: number } | undefined;
  if (!row) {
    throw new Error("race missing");
  }
  return row.version;
}

describe("programme reorder (#297)", () => {
  async function reorderHttp(
    app: Awaited<ReturnType<typeof buildTestApp>>,
    meetingId: string,
    cookie: string,
    key: string,
    races: { id: string; version: number }[],
  ) {
    return app.inject({
      method: "POST",
      url: `/api/v1/meetings/${meetingId}/races/reorder`,
      headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key },
      payload: { races },
    });
  }

  async function setup() {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    const meeting = sampleMeeting(db);
    const cookie = await officialCookie(
      db,
      paths,
      sessionSecret,
      meeting.id,
      ["race_secretary"],
      "Synthetic Secretary",
    );
    return { db, app, meeting, cookie, paths, sessionSecret };
  }

  it("reassigns event numbers atomically, keeps gaps, ids and cancelled races, and audits", async () => {
    const { db, app, meeting, cookie } = await setup();
    try {
      const a = await createRaceHttp(app, meeting.id, cookie, "ro-a", { eventNo: 1 });
      const b = await createRaceHttp(app, meeting.id, cookie, "ro-b", { eventNo: 3 });
      const c = await createRaceHttp(app, meeting.id, cookie, "ro-c", { eventNo: 7 });
      const cancelled = await cancelRaceHttp(app, b, cookie, "ro-cancel", "Weather");
      expect(cancelled.statusCode).toBe(200);
      const bCancelled = RaceResponseSchema.parse(cancelled.json());

      const response = await reorderHttp(app, meeting.id, cookie, "ro-1", [
        { id: c.id, version: c.version },
        { id: a.id, version: a.version },
        { id: bCancelled.id, version: bCancelled.version },
      ]);
      expect(response.statusCode).toBe(200);
      const body = RacesListResponseSchema.parse(response.json());
      expect(body.races.map((r) => [r.id, r.eventNo])).toEqual([
        [c.id, 1],
        [a.id, 3],
        [b.id, 7],
      ]);
      expect(body.races.find((r) => r.id === b.id)?.status).toBe("cancelled");

      const audits = listAuditEntries(db, { action: "race.reorder", entityId: meeting.id });
      expect(audits.total).toBe(1);

      const replay = await reorderHttp(app, meeting.id, cookie, "ro-1", [
        { id: c.id, version: c.version },
        { id: a.id, version: a.version },
        { id: bCancelled.id, version: bCancelled.version },
      ]);
      expect(replay.statusCode).toBe(200);
      expect(listAuditEntries(db, { action: "race.reorder" }).total).toBe(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 409 and changes nothing on a stale version or a changed race set", async () => {
    const { db, app, meeting, cookie } = await setup();
    try {
      const a = await createRaceHttp(app, meeting.id, cookie, "rc-a", { eventNo: 1 });
      const b = await createRaceHttp(app, meeting.id, cookie, "rc-b", { eventNo: 2 });

      const stale = await reorderHttp(app, meeting.id, cookie, "rc-1", [
        { id: b.id, version: b.version },
        { id: a.id, version: a.version + 5 },
      ]);
      expect(stale.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(stale.json()).error.code).toBe("programme_conflict");

      const missing = await reorderHttp(app, meeting.id, cookie, "rc-2", [
        { id: b.id, version: b.version },
      ]);
      expect(missing.statusCode).toBe(409);

      const list = RacesListResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/meetings/${meeting.id}/races`,
            headers: { cookie },
          })
        ).json(),
      );
      expect(list.races.map((r) => [r.id, r.eventNo, r.version])).toEqual([
        [a.id, 1, a.version],
        [b.id, 2, b.version],
      ]);
      expect(listAuditEntries(db, { action: "race.reorder" }).total).toBe(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("is locked after publication and denied to roles without programme permission", async () => {
    const { db, app, meeting, cookie, paths, sessionSecret } = await setup();
    try {
      const a = await createRaceHttp(app, meeting.id, cookie, "rl-a", { eventNo: 1 });
      const b = await createRaceHttp(app, meeting.id, cookie, "rl-b", { eventNo: 2 });
      const order = [
        { id: b.id, version: b.version },
        { id: a.id, version: a.version },
      ];
      const judge = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge"],
        "Synthetic Judge",
      );
      expect((await reorderHttp(app, meeting.id, judge, "rl-j", order)).statusCode).toBe(403);
      const bad = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races/reorder`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "rl-bad" },
        payload: { races: [] },
      });
      expect(bad.statusCode).toBe(400);

      publishMeetingInDb(db, meeting.id);
      const locked = await reorderHttp(app, meeting.id, cookie, "rl-p", order);
      expect(locked.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(locked.json()).error.code).toBe("programme_locked");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("refuses to move an official race and requires an Idempotency-Key", async () => {
    const { db, app, meeting, cookie } = await setup();
    try {
      const a = await createRaceHttp(app, meeting.id, cookie, "ri-a", { eventNo: 1 });
      const b = await createRaceHttp(app, meeting.id, cookie, "ri-b", { eventNo: 2 });
      setRaceStatus(db, a.id, "official");
      const aVersion = getRaceVersion(db, a.id);

      const blocked = await reorderHttp(app, meeting.id, cookie, "ri-1", [
        { id: b.id, version: b.version },
        { id: a.id, version: aVersion },
      ]);
      expect(blocked.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(blocked.json()).error.code).toBe("reorder_invalid");
      expect(listAuditEntries(db, { action: "race.reorder" }).total).toBe(0);

      const noKey = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races/reorder`,
        headers: { cookie },
        payload: { races: [{ id: b.id, version: b.version }] },
      });
      expect(noKey.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(noKey.json()).error.code).toBe(
        "idempotency_key_required",
      );
    } finally {
      await app.close();
      db.close();
    }
  });
});
