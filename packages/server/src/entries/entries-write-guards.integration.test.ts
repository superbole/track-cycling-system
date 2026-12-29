import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  EntryOfficialResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  RaceResponseSchema,
  type OfficialRole,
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
import { listEntriesForMeeting } from "./store.js";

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
  roles: OfficialRole[],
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
  rsCookie: string,
  options: {
    idempotencyKey: string;
    discipline: "points" | "scratch" | "1500m";
    eventNo: number;
  },
) {
  const raceRes = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/races`,
    headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: options.idempotencyKey },
    payload: {
      eventNo: options.eventNo,
      discipline: options.discipline,
      raceGroup: "Elite Men",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
      ...(options.discipline === "points" ? { sprintIntervalLaps: 10 } : {}),
    },
  });
  expect(raceRes.statusCode).toBe(201);
  return RaceResponseSchema.parse(raceRes.json());
}

async function createEntry(
  app: Awaited<ReturnType<typeof buildTestApp>>,
  meetingId: string,
  cookie: string,
  idempotencyKey: string,
  payload: {
    raceNumber: string;
    events: Array<"points" | "scratch" | "1500m">;
    categoryId?: string;
  },
) {
  const entryRes = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/entries`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    payload: {
      raceNumber: payload.raceNumber,
      firstName: "Guard",
      lastName: "Rider",
      gender: "M",
      categoryId: payload.categoryId ?? "elite-men",
      provinceOrClub: "Club",
      events: payload.events,
    },
  });
  return entryRes;
}

describe("entry write guards (#103, #147)", () => {
  it("allows Race Secretary detail corrections after start list close", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Correction Meeting",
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
      const race = await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "prog-race-1",
        discipline: "points",
        eventNo: 1,
      });
      const entryRes = await createEntry(app, meeting.id, rsCookie, "entry-201", {
        raceNumber: "201",
        events: ["points"],
      });
      expect(entryRes.statusCode).toBe(201);
      const entry = EntryOfficialResponseSchema.parse(entryRes.json());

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
      expect(closedRace.startListClosedAt).toBeTruthy();

      const nameFix = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/riders/${entry.riderId}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rs-name-fix",
          [IF_MATCH_HEADER]: String(entry.riderVersion),
        },
        payload: { firstName: "Fixed", version: entry.riderVersion },
      });
      expect(nameFix.statusCode).toBe(200);

      const clubFix = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rs-club-fix",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { provinceOrClub: "Updated Club", version: entry.version },
      });
      expect(clubFix.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects Race Secretary removing an event from a closed race", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Event Removal",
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
      await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "race-points",
        discipline: "points",
        eventNo: 1,
      });
      const scratchRace = await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "race-scratch",
        discipline: "scratch",
        eventNo: 2,
      });
      const entryRes = await createEntry(app, meeting.id, rsCookie, "entry-dual", {
        raceNumber: "202",
        events: ["points", "scratch"],
      });
      const entry = EntryOfficialResponseSchema.parse(entryRes.json());

      const closeScratch = await app.inject({
        method: "POST",
        url: `/api/v1/races/${scratchRace.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-scratch",
          [IF_MATCH_HEADER]: String(scratchRace.version),
        },
        payload: { version: scratchRace.version },
      });
      expect(closeScratch.statusCode).toBe(200);

      const denied = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rs-drop-scratch",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { events: ["points"], version: entry.version },
      });
      expect(denied.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(denied.json()).error.code).toBe("entry_write_forbidden");

      const allowed = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "pc-drop-scratch",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { events: ["points"], version: entry.version },
      });
      expect(allowed.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects Race Secretary changing category out of a closed race", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Category Exit",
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
      const race = await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "race-points",
        discipline: "points",
        eventNo: 1,
      });
      const entryRes = await createEntry(app, meeting.id, rsCookie, "entry-cat", {
        raceNumber: "203",
        events: ["points"],
      });
      const entry = EntryOfficialResponseSchema.parse(entryRes.json());

      const close = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-points",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(close.statusCode).toBe(200);

      const denied = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "rs-cat-junior",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: {
          categoryId: "junior-men",
          version: entry.version,
          riderVersion: entry.riderVersion,
        },
      });
      expect(denied.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(denied.json()).error.code).toBe(
        "category_change_forbidden",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects Race Secretary create after close and allows PC", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Create After Close",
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
      const race = await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "race-points",
        discipline: "points",
        eventNo: 1,
      });
      await createEntry(app, meeting.id, rsCookie, "entry-first", {
        raceNumber: "204",
        events: ["points"],
      });

      const close = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-points",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(close.statusCode).toBe(200);

      const denied = await createEntry(app, meeting.id, rsCookie, "entry-rs-denied", {
        raceNumber: "205",
        events: ["points"],
      });
      expect(denied.statusCode).toBe(403);

      const allowed = await createEntry(app, meeting.id, pcCookie, "entry-pc-ok", {
        raceNumber: "206",
        events: ["points"],
      });
      expect(allowed.statusCode).toBe(201);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows Race Director CSV import before close and applies after-close rules", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "CSV Import",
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
      const rdCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_director"],
        "Synthetic Director",
      );
      const pcCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const race = await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "race-points",
        discipline: "points",
        eventNo: 1,
      });
      const beforeCloseCsv = [
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events",
        "301,Import,One,M,Elite Men,Club,,points",
      ].join("\n");

      const rdImport = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie: rdCookie, [IDEMPOTENCY_KEY_HEADER]: "rd-import-1" },
        payload: { csv: beforeCloseCsv },
      });
      expect(rdImport.statusCode).toBe(200);

      const close = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "close-points",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(close.statusCode).toBe(200);

      const countBefore = listEntriesForMeeting(db, meeting.id).length;
      const afterCloseCsv = [
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events",
        "302,Import,Two,M,Elite Men,Club,,points",
      ].join("\n");

      const rsDenied = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "rs-import-denied" },
        payload: { csv: afterCloseCsv },
      });
      expect(rsDenied.statusCode).toBe(403);
      expect(listEntriesForMeeting(db, meeting.id).length).toBe(countBefore);

      const pcAllowed = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie: pcCookie, [IDEMPOTENCY_KEY_HEADER]: "pc-import-ok" },
        payload: { csv: afterCloseCsv },
      });
      expect(pcAllowed.statusCode).toBe(200);
      expect(listEntriesForMeeting(db, meeting.id).length).toBe(countBefore + 1);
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
      const race = await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "prog-race-1",
        discipline: "points",
        eventNo: 1,
      });
      const entryRes = await createEntry(app, meeting.id, rsCookie, "entry-201", {
        raceNumber: "201",
        events: ["points"],
      });
      const entry = EntryOfficialResponseSchema.parse(entryRes.json());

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

  it("allows Race Secretary to resend unchanged categoryId or events after start list close", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "No-op structural",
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
      const race = await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "noop-race",
        discipline: "points",
        eventNo: 1,
      });
      const entryRes = await createEntry(app, meeting.id, rsCookie, "entry-noop", {
        raceNumber: "801",
        events: ["points"],
      });
      const entry = EntryOfficialResponseSchema.parse(entryRes.json());

      const close = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "noop-close",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(close.statusCode).toBe(200);

      const noop = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "noop-resend",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: {
          categoryId: entry.categoryId,
          events: ["points"],
          version: entry.version,
        },
      });
      expect(noop.statusCode).toBe(200);
      const afterNoop = EntryOfficialResponseSchema.parse(noop.json());
      expect(listAuditEntries(db, { action: "entry.correct", entityId: entry.id }).total).toBe(0);

      const denied = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "noop-real-change",
          [IF_MATCH_HEADER]: String(afterNoop.version),
        },
        payload: { events: ["scratch"], version: afterNoop.version },
      });
      expect(denied.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("records clearer audit actions for corrections, category change, and post-close import", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Audit actions",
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
      const race = await createRace(app, meeting.id, rsCookie, {
        idempotencyKey: "audit-race",
        discipline: "points",
        eventNo: 1,
      });
      const entryRes = await createEntry(app, meeting.id, rsCookie, "entry-audit", {
        raceNumber: "901",
        events: ["points"],
      });
      let entry = EntryOfficialResponseSchema.parse(entryRes.json());

      const close = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/start-list/close`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "audit-close",
          [IF_MATCH_HEADER]: String(race.version),
        },
        payload: { version: race.version },
      });
      expect(close.statusCode).toBe(200);

      const clubFix = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: rsCookie,
          [IDEMPOTENCY_KEY_HEADER]: "audit-club",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { provinceOrClub: "Audit Club", version: entry.version },
      });
      expect(clubFix.statusCode).toBe(200);
      const clubAudits = listAuditEntries(db, { action: "entry.correct", entityId: entry.id });
      expect(clubAudits.total).toBe(1);
      expect(clubAudits.entries[0]?.actorRole).toBe("race_secretary");

      const reload = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: { cookie: rsCookie },
      });
      entry = EntryOfficialResponseSchema.parse(reload.json());

      const catChange = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie: pcCookie,
          [IDEMPOTENCY_KEY_HEADER]: "audit-cat",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: {
          categoryId: "junior-men",
          version: entry.version,
        },
      });
      expect(catChange.statusCode).toBe(200);
      expect(
        listAuditEntries(db, { action: "entry.change_category", entityId: entry.id }).total,
      ).toBe(1);

      const afterCloseCsv = [
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events",
        "902,Audit,Import,M,Elite Men,Club,,points",
      ].join("\n");
      const importRes = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie: pcCookie, [IDEMPOTENCY_KEY_HEADER]: "audit-pc-import" },
        payload: { csv: afterCloseCsv },
      });
      expect(importRes.statusCode).toBe(200);
      const importAudits = listAuditEntries(db, {
        action: "entries.import",
        meetingId: meeting.id,
      });
      const overrideRow = importAudits.entries.find(
        (row) =>
          row.after &&
          typeof row.after === "object" &&
          (row.after as { programmeLockedOverride?: boolean }).programmeLockedOverride === true,
      );
      expect(overrideRow).toBeDefined();
      expect(overrideRow?.actorRole).toBe("pc");
    } finally {
      await app.close();
      db.close();
    }
  });
});
