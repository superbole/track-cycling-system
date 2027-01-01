import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  IDEMPOTENCY_KEY_HEADER,
  EntryOfficialResponseSchema,
  RaceResponseSchema,
  RaceResultsResponseSchema,
  RecordSignOffResponseSchema,
  scoreRace,
  type RaceResponse,
} from "@tcs/shared";
import { randomUUID } from "node:crypto";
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
import { LiveHub, publishRecordFlagged } from "../live/index.js";
import { replaceRaceResults } from "./index.js";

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
  const root = mkdtempSync(path.join(tmpdir(), "tcs-results-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "results-test-secret",
    },
  });
  return { db, sessionSecret: "results-test-secret", paths };
}

function cookieHeader(sessionId: string, secret: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, secret)}`;
}

async function buildTestApp(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  liveHub?: LiveHub,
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
    ...(liveHub ? { liveHub } : {}),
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
  eventNo = 1,
): Promise<RaceResponse> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/races`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: `race-${eventNo}-${Math.random()}` },
    payload: {
      eventNo,
      discipline: "points",
      raceGroup: "Elite & U23 Men",
      categories: ["elite-men", "u23-men"],
      distanceValue: 10,
      distanceUnit: "km",
      sprintIntervalLaps: 10,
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
  categoryId: string,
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
      categoryId,
      provinceOrClub: "Club A",
      events: ["points", "scratch"],
    },
  });
  expect(response.statusCode).toBe(201);
  return EntryOfficialResponseSchema.parse(response.json());
}

function putOnStartList(db: SqliteDatabase, raceId: string, entryIds: string[]) {
  const now = new Date().toISOString();
  entryIds.forEach((entryId, index) => {
    db.prepare(
      `INSERT INTO StartListEntry (
         id, race_id, entry_id, start_position, start_side,
         status, status_note, rel_to_place, version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, 1, ?, ?)`,
    ).run(randomUUID(), raceId, entryId, index + 1, now, now);
  });
}

function resultFor(entryId: string, place: number | null) {
  return {
    entryId,
    overallPlace: place,
    categoryPlace: place,
    subClassificationPlace: null,
    totalPoints: null,
    finishOrderFinalLap: null,
    winnerTimeMs: null,
    recordFlag: "none" as const,
    recordSignedOff: false,
    status: null,
  };
}

function resultsState(db: SqliteDatabase, raceId: string) {
  const rows = db
    .prepare(`SELECT entry_id AS entryId FROM RaceResult WHERE race_id = ? ORDER BY sort_order`)
    .all(raceId) as { entryId: string }[];
  const version = (
    db.prepare(`SELECT results_version AS v FROM Race WHERE id = ?`).get(raceId) as { v: number }
  ).v;
  return { entryIds: rows.map((r) => r.entryId), version };
}

function newMeeting(db: SqliteDatabase, name: string) {
  return createMeeting(db, {
    name,
    ...meetingDatesFromNow(),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
}

describe("GET /api/v1/races/:raceId/results (issue #36)", () => {
  it("returns the overall result and the Elite / U23 split from one order", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = newMeeting(db, "Results Meeting");
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const race = await createRace(app, meeting.id, cookie);
      const e1 = await createEntry(app, meeting.id, cookie, "101", "elite-men");
      const u1 = await createEntry(app, meeting.id, cookie, "102", "u23-men");
      const e2 = await createEntry(app, meeting.id, cookie, "103", "elite-men");
      const u2 = await createEntry(app, meeting.id, cookie, "104", "u23-men");
      const dnf = await createEntry(app, meeting.id, cookie, "105", "u23-men");

      const elite = {
        id: "elite-men",
        parentCategoryId: null,
        isSubClassification: false,
        recordCategory: "Elite",
        gender: "M" as const,
      };
      const u23 = {
        id: "u23-men",
        parentCategoryId: "elite-men",
        isSubClassification: true,
        recordCategory: "Elite",
        gender: "M" as const,
      };
      const slot = (entryId: string, categoryId: string, status: "DNF" | null = null) => ({
        entryId,
        categoryId,
        status,
        relToPlace: null,
        wbcSequence: null,
      });
      const scored = scoreRace({
        race: {
          discipline: "points",
          categoryIds: ["elite-men", "u23-men"],
          laps: 40,
          trackLengthM: 250,
          riddenDistanceM: 10_000,
          sprintIntervalLaps: 10,
          meetingLevel: "national",
          meetingProvince: null,
        },
        categories: [elite, u23],
        startList: [
          slot(e1.id, "elite-men"),
          slot(u1.id, "u23-men"),
          slot(e2.id, "elite-men"),
          slot(u2.id, "u23-men"),
          slot(dnf.id, "u23-men", "DNF"),
        ],
        sprints: [],
        lapEvents: [],
        finalLapOrder: [
          { entryId: e1.id, position: 1 },
          { entryId: u1.id, position: 2 },
          { entryId: e2.id, position: 3 },
          { entryId: u2.id, position: 4 },
        ],
        finishOrder: [],
        lappedOrder: [],
        winnerTimeMs: null,
        records: [],
      });
      putOnStartList(db, race.id, [e1.id, u1.id, e2.id, u2.id, dnf.id]);
      replaceRaceResults(db, race.id, scored.results);

      const response = await app.inject({
        method: "GET",
        url: `/api/v1/races/${race.id}/results`,
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
      const body = RaceResultsResponseSchema.parse(response.json());
      expect(body.resultsVersion).toBe(1);
      expect(JSON.stringify(body)).not.toContain("csa");

      expect(body.overall.map((r) => r.raceNumber)).toEqual(["101", "102", "103", "104", "105"]);
      expect(body.overall.map((r) => r.overallPlace)).toEqual([1, 2, 3, 4, null]);

      expect(body.categories).toHaveLength(1);
      const eliteGroup = body.categories[0];
      expect(eliteGroup?.categoryId).toBe("elite-men");
      expect(eliteGroup?.results.map((r) => r.raceNumber)).toEqual([
        "101",
        "102",
        "103",
        "104",
        "105",
      ]);
      expect(eliteGroup?.results.map((r) => r.categoryPlace)).toEqual([1, 2, 3, 4, null]);
      const u23Group = eliteGroup?.subClassifications[0];
      expect(u23Group?.categoryId).toBe("u23-men");
      expect(u23Group?.results.map((r) => r.raceNumber)).toEqual(["102", "104", "105"]);
      expect(u23Group?.results.map((r) => r.subClassificationPlace)).toEqual([1, 2, null]);
      // SPEC.md 8.6 example 2: U23 rider 2nd overall behind one Elite.
      expect(eliteGroup?.results[1]).toMatchObject({
        overallPlace: 2,
        categoryPlace: 2,
        subClassificationPlace: 1,
      });
      expect(eliteGroup?.results[0]?.subClassificationPlace).toBeNull();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects anonymous, unknown-race and cross-meeting requests", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = newMeeting(db, "Results Meeting A");
      const other = newMeeting(db, "Results Meeting B");
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["pc"],
        "Synthetic PC",
      );
      const otherCookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        other.id,
        ["pc"],
        "Other PC",
      );
      const race = await createRace(app, meeting.id, cookie);

      const anon = await app.inject({ method: "GET", url: `/api/v1/races/${race.id}/results` });
      expect(anon.statusCode).toBe(401);

      const missing = await app.inject({
        method: "GET",
        url: "/api/v1/races/00000000-0000-4000-8000-000000000000/results",
        headers: { cookie },
      });
      expect(missing.statusCode).toBe(404);

      const bad = await app.inject({
        method: "GET",
        url: "/api/v1/races/not-a-uuid/results",
        headers: { cookie },
      });
      expect(bad.statusCode).toBe(400);

      const cross = await app.inject({
        method: "GET",
        url: `/api/v1/races/${race.id}/results`,
        headers: { cookie: otherCookie },
      });
      expect(cross.statusCode).toBe(403);

      const empty = await app.inject({
        method: "GET",
        url: `/api/v1/races/${race.id}/results`,
        headers: { cookie },
      });
      expect(empty.statusCode).toBe(200);
      expect(RaceResultsResponseSchema.parse(empty.json()).overall).toEqual([]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("replaces the stored rows on re-scoring and bumps results_version each time", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = newMeeting(db, "Rescore Meeting");
      const cookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"], "PC");
      const race = await createRace(app, meeting.id, cookie);
      const a = await createEntry(app, meeting.id, cookie, "201", "elite-men");
      const b = await createEntry(app, meeting.id, cookie, "202", "elite-men");
      const c = await createEntry(app, meeting.id, cookie, "203", "elite-men");
      putOnStartList(db, race.id, [a.id, b.id, c.id]);

      const before = resultsState(db, race.id).version;
      replaceRaceResults(db, race.id, [resultFor(a.id, 1), resultFor(b.id, 2)]);
      const first = resultsState(db, race.id);
      expect(first.version).toBeGreaterThan(before);
      expect(first.entryIds).toEqual([a.id, b.id]);

      replaceRaceResults(db, race.id, [resultFor(c.id, 1)]);
      const second = resultsState(db, race.id);
      expect(second.version).toBeGreaterThan(first.version);
      expect(second.entryIds).toEqual([c.id]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects entries not on the race start list without touching stored results", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = newMeeting(db, "Guard Meeting");
      const cookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"], "PC");
      const race = await createRace(app, meeting.id, cookie);
      const otherRace = await createRace(app, meeting.id, cookie, 2);
      const onRace = await createEntry(app, meeting.id, cookie, "301", "elite-men");
      const onOtherRace = await createEntry(app, meeting.id, cookie, "302", "elite-men");
      const onNoRace = await createEntry(app, meeting.id, cookie, "303", "elite-men");
      putOnStartList(db, race.id, [onRace.id]);

      // A second race in the same meeting, carrying its own entry.
      putOnStartList(db, otherRace.id, [onOtherRace.id]);

      replaceRaceResults(db, race.id, [resultFor(onRace.id, 1)]);
      const stored = resultsState(db, race.id);

      for (const bad of [onOtherRace.id, onNoRace.id]) {
        expect(() =>
          replaceRaceResults(db, race.id, [resultFor(onRace.id, 1), resultFor(bad, 2)]),
        ).toThrow(/start list/);
        expect(resultsState(db, race.id)).toEqual(stored);
      }

      // A valid run whose entries are all on the start list still stores.
      replaceRaceResults(db, race.id, [resultFor(onRace.id, 1)]);
      expect(resultsState(db, race.id).version).toBe(stored.version + 1);
    } finally {
      await app.close();
      db.close();
    }
  });

  describe("1500m record flag sign-off (issue #37)", () => {
    const RECORD_MS = 110_000; // 1:50.00, synthetic

    async function setup1500m() {
      const { db, paths, sessionSecret } = await openTestDb();
      const hub = new LiveHub();
      const app = await buildTestApp(db, paths, sessionSecret, hub);
      const meeting = newMeeting(db, "Record Meeting");
      const pc = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"], "Synthetic PC");
      const judge = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge"],
        "Synthetic Judge",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: "race-1500" },
        payload: {
          eventNo: 1,
          discipline: "1500m",
          raceGroup: "Elite Men",
          categories: ["elite-men"],
          distanceValue: 1500,
          distanceUnit: "m",
        },
      });
      expect(created.statusCode).toBe(201);
      const race = RaceResponseSchema.parse(created.json());
      const rider = await createEntry(app, meeting.id, pc, "201", "elite-men");
      putOnStartList(db, race.id, [rider.id]);
      db.prepare(`UPDATE Race SET status = 'provisional' WHERE id = ?`).run(race.id);

      const score = (timeMs: number) =>
        scoreRace({
          race: {
            discipline: "1500m",
            categoryIds: ["elite-men"],
            laps: race.laps,
            trackLengthM: 250,
            riddenDistanceM: race.riddenDistanceM,
            sprintIntervalLaps: null,
            meetingLevel: "national",
            meetingProvince: null,
          },
          categories: [
            {
              id: "elite-men",
              parentCategoryId: null,
              isSubClassification: false,
              recordCategory: "Elite",
              gender: "M",
            },
          ],
          startList: [
            {
              entryId: rider.id,
              categoryId: "elite-men",
              status: null,
              relToPlace: null,
              wbcSequence: null,
            },
          ],
          sprints: [],
          lapEvents: [],
          finalLapOrder: [],
          finishOrder: [{ entryId: rider.id, position: 1 }],
          lappedOrder: [],
          winnerTimeMs: timeMs,
          records: [
            {
              scope: "national",
              province: null,
              gender: "M",
              recordCategory: "Elite",
              discipline: "1500m",
              timeMs: RECORD_MS,
            },
          ],
        }).results;

      const get = async () =>
        RaceResultsResponseSchema.parse(
          (
            await app.inject({
              method: "GET",
              url: `/api/v1/races/${race.id}/results`,
              headers: { cookie: pc },
            })
          ).json(),
        );
      const signOff = (cookie: string, key: string) =>
        app.inject({
          method: "POST",
          url: `/api/v1/races/${race.id}/record-sign-off`,
          headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key },
        });
      return { db, app, race, pc, judge, score, get, signOff, hub, meetingId: meeting.id };
    }

    it("keeps a broken record pending until the PC signs it off, and survives an identical rescore", async () => {
      const { db, app, race, score, get, signOff, pc, judge } = await setup1500m();
      try {
        replaceRaceResults(db, race.id, score(109_800));
        const pending = await get();
        expect(pending.recordCheck).toEqual({
          status: "checked",
          message: null,
          pendingSignOff: true,
        });
        expect(pending.overall[0]).toMatchObject({
          recordFlag: "national_broken",
          recordSignedOff: false,
          winnerTimeMs: 109_800,
        });

        const denied = await signOff(judge, "so-judge");
        expect(denied.statusCode).toBe(403);
        expect((await get()).overall[0]?.recordSignedOff).toBe(false);

        const ok = await signOff(pc, "so-pc");
        expect(ok.statusCode).toBe(200);
        expect(RecordSignOffResponseSchema.parse(ok.json()).signedOffCount).toBe(1);
        const done = await get();
        expect(done.recordCheck.pendingSignOff).toBe(false);
        expect(done.overall[0]?.recordSignedOff).toBe(true);

        const again = await signOff(pc, "so-pc-2");
        expect(RecordSignOffResponseSchema.parse(again.json()).signedOffCount).toBe(0);

        replaceRaceResults(db, race.id, score(109_800));
        expect((await get()).overall[0]?.recordSignedOff).toBe(true);

        // A different time is a different claim: confirmation resets.
        replaceRaceResults(db, race.id, score(109_700));
        const changed = await get();
        expect(changed.overall[0]?.recordSignedOff).toBe(false);
        expect(changed.recordCheck.pendingSignOff).toBe(true);
      } finally {
        await app.close();
        db.close();
      }
    });

    it("emits record.flagged while a flag is pending and results.updated on sign-off", async () => {
      const { db, app, race, score, signOff, pc, hub, meetingId } = await setup1500m();
      try {
        const seen: string[] = [];
        hub.subscribe({
          meetingId,
          sessionId: "s",
          tokenId: null,
          send: (e) => seen.push(e.type),
          close: () => undefined,
        });
        replaceRaceResults(db, race.id, score(RECORD_MS + 10));
        publishRecordFlagged(db, hub, meetingId, race.id, 1);
        expect(seen).toEqual([]);
        replaceRaceResults(db, race.id, score(109_800));
        publishRecordFlagged(db, hub, meetingId, race.id, 1);
        expect(seen).toEqual(["record.flagged"]);
        expect((await signOff(pc, "so-live")).statusCode).toBe(200);
        // onResponse hooks run after the reply is sent: let them settle.
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(seen).toContain("results.updated");
        expect(seen.filter((t) => t === "record.flagged")).toHaveLength(1);
      } finally {
        await app.close();
        db.close();
      }
    });

    it("flags an equalled record and leaves a slower time unflagged", async () => {
      const { db, app, race, score, get, signOff, pc } = await setup1500m();
      try {
        replaceRaceResults(db, race.id, score(RECORD_MS));
        expect((await get()).overall[0]?.recordFlag).toBe("national_equalled");
        replaceRaceResults(db, race.id, score(RECORD_MS + 10));
        const slower = await get();
        expect(slower.overall[0]?.recordFlag).toBe("none");
        expect(slower.recordCheck.pendingSignOff).toBe(false);
        const none = await signOff(pc, "so-none");
        expect(none.statusCode).toBe(409);
        expect(none.json()).toMatchObject({ error: { code: "no_record_flags" } });
      } finally {
        await app.close();
        db.close();
      }
    });

    it("refuses sign-off before the race is provisional", async () => {
      const { db, app, race, score, signOff, pc } = await setup1500m();
      try {
        replaceRaceResults(db, race.id, score(109_800));
        db.prepare(`UPDATE Race SET status = 'racing' WHERE id = ?`).run(race.id);
        const response = await signOff(pc, "so-racing");
        expect(response.statusCode).toBe(409);
        expect(response.json()).toMatchObject({ error: { code: "record_sign_off_not_allowed" } });
      } finally {
        await app.close();
        db.close();
      }
    });

    it("reports why a short distance is not checked against records", async () => {
      const { db, app, race, get } = await setup1500m();
      try {
        db.prepare(`UPDATE Race SET ridden_distance_m = 1371 WHERE id = ?`).run(race.id);
        const body = await get();
        expect(body.recordCheck).toEqual({
          status: "not_checked_distance",
          message: "Not checked against records: distance ridden 1371 m",
          pendingSignOff: false,
        });
      } finally {
        await app.close();
        db.close();
      }
    });

    it("reports a combined 1500m as not checked", async () => {
      const { db, app, race, get } = await setup1500m();
      try {
        db.prepare(`UPDATE Race SET categories = ? WHERE id = ?`).run(
          JSON.stringify(["elite-men", "junior-men"]),
          race.id,
        );
        const body = await get();
        expect(body.recordCheck.status).toBe("not_checked_combined");
        expect(body.recordCheck.message).toBe("Not checked against records: combined race");
      } finally {
        await app.close();
        db.close();
      }
    });
  });
});
