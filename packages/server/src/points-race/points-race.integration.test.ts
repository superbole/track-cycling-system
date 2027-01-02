import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  IDEMPOTENCY_KEY_HEADER,
  EntryOfficialResponseSchema,
  IF_MATCH_HEADER,
  LapEventWriteResponseSchema,
  PointsRaceEntryResponseSchema,
  FinalLapOrderWriteResponseSchema,
  SprintWriteResponseSchema,
  ApiErrorResponseSchema,
  RaceResponseSchema,
  RaceResultsResponseSchema,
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
  const root = mkdtempSync(path.join(tmpdir(), "tcs-points-race-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "points-race-test-secret",
    },
  });
  return { db, sessionSecret: "points-race-test-secret", paths };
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
): Promise<RaceResponse> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/races`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: `race-${Math.random()}` },
    payload: {
      eventNo: 1,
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

function newMeeting(db: SqliteDatabase, name: string) {
  return createMeeting(db, {
    name,
    ...meetingDatesFromNow(),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
}

type App = Awaited<ReturnType<typeof buildTestApp>>;

async function setup() {
  const { db, paths, sessionSecret } = await openTestDb();
  const app = await buildTestApp(db, paths, sessionSecret);
  const meeting = newMeeting(db, "Points Race Meeting");
  const pc = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"], "Synthetic PC");
  const race = await createRace(app, meeting.id, pc);
  const riders: Record<string, string> = {};
  for (const n of ["11", "12", "13", "14", "15", "16", "17", "18"]) {
    const entry = await createEntry(app, meeting.id, pc, n, "elite-men");
    riders[n] = entry.id;
    db.prepare(
      `INSERT INTO StartListEntry (id, race_id, entry_id, start_position, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 'x', 'x')`,
    ).run(`sl-${n}`, race.id, entry.id, Number(n));
  }
  db.prepare(`UPDATE Race SET status = 'racing' WHERE id = ?`).run(race.id);
  return { db, paths, sessionSecret, app, meeting, pc, race, riders };
}

let keyCounter = 0;
const key = () => `pr-${++keyCounter}`;

function put(app: App, url: string, cookie: string, payload: unknown, version?: number) {
  return app.inject({
    method: "PUT",
    url,
    headers: {
      cookie,
      [IDEMPOTENCY_KEY_HEADER]: key(),
      ...(version === undefined ? {} : { [IF_MATCH_HEADER]: String(version) }),
    },
    payload: payload as object,
  });
}

describe("Points Race entry (issue #33, server slice)", () => {
  it("scores SPEC.md 8.6 example 1 from sprints, lap events and final-lap order", async () => {
    const { db, app, pc, race, riders: r } = await setup();
    try {
      const base = `/api/v1/races/${race.id}`;
      const sprint = (n: number, a: string, b: string, c: string, d: string) =>
        put(
          app,
          `${base}/sprints/${n}`,
          pc,
          { firstEntryId: r[a], secondEntryId: r[b], thirdEntryId: r[c], fourthEntryId: r[d] },
          0,
        );
      for (const res of [
        await sprint(1, "11", "12", "13", "14"),
        await sprint(2, "12", "11", "15", "13"),
        await sprint(3, "11", "15", "12", "16"),
      ]) {
        expect(res.statusCode).toBe(200);
        const body = SprintWriteResponseSchema.parse(res.json());
        expect(body.version).toBe(1);
      }

      for (const [rider, delta] of [
        ["16", 1],
        ["14", -1],
      ] as const) {
        const res = await app.inject({
          method: "POST",
          url: `${base}/lap-events`,
          headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
          payload: { entryId: r[rider], delta },
        });
        expect(res.statusCode).toBe(201);
        LapEventWriteResponseSchema.parse(res.json());
      }

      const order = ["15", "11", "12", "13", "17", "18", "16", "14"];
      const saved = await put(
        app,
        `${base}/final-lap-order`,
        pc,
        {
          entryIds: order.map((n) => r[n]),
        },
        0,
      );
      expect(saved.statusCode).toBe(200);
      const savedBody = FinalLapOrderWriteResponseSchema.parse(saved.json());
      expect(savedBody.version).toBe(1);
      expect(savedBody.missingEntryIds).toEqual([]);
      expect(savedBody.finalSprintEntryIds).toEqual(["15", "11", "12", "13"].map((n) => r[n]));
      // 3 sprints + 2 lap events + 1 order = 6 result-affecting writes.
      expect(savedBody.resultsVersion).toBe(6);

      const results = RaceResultsResponseSchema.parse(
        (
          await app.inject({ method: "GET", url: `${base}/results`, headers: { cookie: pc } })
        ).json(),
      );
      const byNumber = Object.fromEntries(results.overall.map((row) => [row.raceNumber, row]));
      const expected: Record<string, [number, number]> = {
        "16": [21, 1],
        "11": [19, 2],
        "15": [15, 3],
        "12": [14, 4],
        "13": [5, 5],
        "17": [0, 6],
        "18": [0, 7],
        "14": [-19, 8],
      };
      for (const [n, [points, place]] of Object.entries(expected)) {
        expect(byNumber[n]?.totalPoints, `points ${n}`).toBe(points);
        expect(byNumber[n]?.overallPlace, `place ${n}`).toBe(place);
      }

      const entry = PointsRaceEntryResponseSchema.parse(
        (
          await app.inject({ method: "GET", url: `${base}/points-race`, headers: { cookie: pc } })
        ).json(),
      );
      expect(entry.sprintLaps).toEqual([10, 20, 30, 40]);
      expect(entry.sprints.map((s) => s.lapNo)).toEqual([10, 20, 30]);
      expect(entry.lapEvents).toHaveLength(2);

      const audit = db
        .prepare(`SELECT action FROM AuditLog WHERE race_id = ? ORDER BY id`)
        .all(race.id) as Array<{ action: string }>;
      expect(audit.map((a) => a.action).filter((a) => a !== "race.create")).toEqual([
        "sprint.put",
        "sprint.put",
        "sprint.put",
        "lap_event.create",
        "lap_event.create",
        "final_lap_order.put",
      ]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects the final sprint, bad sprint numbers, duplicates and riders off the start list", async () => {
    const { db, app, pc, meeting, race, riders: r } = await setup();
    try {
      const base = `/api/v1/races/${race.id}`;
      const final = await put(
        app,
        `${base}/sprints/4`,
        pc,
        { firstEntryId: r["11"], secondEntryId: null, thirdEntryId: null, fourthEntryId: null },
        0,
      );
      expect(final.statusCode).toBe(422);
      expect(ApiErrorResponseSchema.parse(final.json()).error.code).toBe(
        "final_sprint_not_entered",
      );

      const beyond = await put(
        app,
        `${base}/sprints/9`,
        pc,
        { firstEntryId: null, secondEntryId: null, thirdEntryId: null, fourthEntryId: null },
        0,
      );
      expect(beyond.statusCode).toBe(422);

      const dup = await put(
        app,
        `${base}/sprints/1`,
        pc,
        { firstEntryId: r["11"], secondEntryId: r["11"], thirdEntryId: null, fourthEntryId: null },
        0,
      );
      expect(dup.statusCode).toBe(400);

      const dupOrder = await put(
        app,
        `${base}/final-lap-order`,
        pc,
        { entryIds: [r["11"], r["11"]] },
        0,
      );
      expect(dupOrder.statusCode).toBe(400);

      const stranger = await createEntry(app, meeting.id, pc, "99", "elite-men");
      const off = await put(
        app,
        `${base}/sprints/1`,
        pc,
        { firstEntryId: stranger.id, secondEntryId: null, thirdEntryId: null, fourthEntryId: null },
        0,
      );
      expect(off.statusCode).toBe(422);
      expect(ApiErrorResponseSchema.parse(off.json()).error.code).toBe("entry_not_on_start_list");

      const offOrder = await put(
        app,
        `${base}/final-lap-order`,
        pc,
        { entryIds: [stranger.id] },
        0,
      );
      expect(offOrder.statusCode).toBe(422);

      // Nothing was saved or counted by the rejected writes.
      const entry = PointsRaceEntryResponseSchema.parse(
        (
          await app.inject({ method: "GET", url: `${base}/points-race`, headers: { cookie: pc } })
        ).json(),
      );
      expect(entry.resultsVersion).toBe(0);
      expect(entry.sprints).toEqual([]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("checks versions, replays idempotent retries and lists missing riders", async () => {
    const { db, app, pc, race, riders: r } = await setup();
    try {
      const base = `/api/v1/races/${race.id}`;
      const places = {
        firstEntryId: r["11"],
        secondEntryId: null,
        thirdEntryId: null,
        fourthEntryId: null,
      };
      const first = await put(app, `${base}/sprints/1`, pc, places, 0);
      expect(first.statusCode).toBe(200);

      // Second phone also thinks sprint 1 is new → 409 with the current copy.
      const stale = await put(
        app,
        `${base}/sprints/1`,
        pc,
        { ...places, firstEntryId: r["12"] },
        0,
      );
      expect(stale.statusCode).toBe(409);
      expect(stale.json().current.version).toBe(1);
      // The 409 names the role that saved the sprint first (SPEC.md 6.4).
      expect(stale.json().error.message).toBe(
        "This was changed by President of Commissaires; reload and check",
      );
      // A phone that reloads reads the role with the server copy (#462).
      const read = async () =>
        PointsRaceEntryResponseSchema.parse(
          (
            await app.inject({ method: "GET", url: `${base}/points-race`, headers: { cookie: pc } })
          ).json(),
        );
      expect((await read()).sprints[0]?.changedByRole).toBe("pc");
      expect((await read()).finalLapOrder.changedByRole).toBeNull();

      const missingVersion = await put(app, `${base}/sprints/1`, pc, places);
      expect(missingVersion.statusCode).toBe(400);

      // Same key + same body replays the first answer, no extra results_version bump.
      const idem = { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: "replay-1", [IF_MATCH_HEADER]: "0" };
      const a = await app.inject({
        method: "PUT",
        url: `${base}/final-lap-order`,
        headers: idem,
        payload: { entryIds: [r["15"], r["11"]] },
      });
      const b = await app.inject({
        method: "PUT",
        url: `${base}/final-lap-order`,
        headers: idem,
        payload: { entryIds: [r["15"], r["11"]] },
      });
      expect(a.statusCode).toBe(200);
      expect(b.json()).toEqual(a.json());
      expect(FinalLapOrderWriteResponseSchema.parse(a.json()).resultsVersion).toBe(2);

      const order = FinalLapOrderWriteResponseSchema.parse(a.json());
      expect(order.missingEntryIds).toHaveLength(6);
      expect(order.missingEntryIds).not.toContain(r["15"]);

      const staleOrder = await put(app, `${base}/final-lap-order`, pc, { entryIds: [r["11"]] }, 0);
      expect(staleOrder.statusCode).toBe(409);

      // Whole-list replace: a shorter list removes the others.
      const replaced = await put(app, `${base}/final-lap-order`, pc, { entryIds: [r["12"]] }, 1);
      expect(replaced.statusCode).toBe(200);
      expect(FinalLapOrderWriteResponseSchema.parse(replaced.json()).entryIds).toEqual([r["12"]]);

      const noKey = await app.inject({
        method: "PUT",
        url: `${base}/final-lap-order`,
        headers: { cookie: pc, [IF_MATCH_HEADER]: "2" },
        payload: { entryIds: [] },
      });
      expect(noKey.statusCode).toBe(400);
      expect(noKey.json().error.code).toBe("idempotency_key_required");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("voids lap events instead of deleting them and rescoring follows", async () => {
    const { db, app, pc, race, riders: r } = await setup();
    try {
      const base = `/api/v1/races/${race.id}`;
      const created = await app.inject({
        method: "POST",
        url: `${base}/lap-events`,
        headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
        payload: { entryId: r["16"], delta: 1 },
      });
      const event = LapEventWriteResponseSchema.parse(created.json());
      const score = async () => {
        const res = RaceResultsResponseSchema.parse(
          (
            await app.inject({ method: "GET", url: `${base}/results`, headers: { cookie: pc } })
          ).json(),
        );
        return res.overall.find((row) => row.entryId === r["16"])?.totalPoints;
      };
      expect(await score()).toBe(20);

      const voidUrl = `${base}/lap-events/${event.id}/void`;
      const voided = await app.inject({
        method: "POST",
        url: voidUrl,
        headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
      });
      expect(voided.statusCode).toBe(200);
      expect(LapEventWriteResponseSchema.parse(voided.json()).voided).toBe(true);
      expect(await score()).toBe(0);

      const again = await app.inject({
        method: "POST",
        url: voidUrl,
        headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
      });
      expect(again.statusCode).toBe(409);

      const unknown = await app.inject({
        method: "POST",
        url: `${base}/lap-events/00000000-0000-4000-8000-000000000000/void`,
        headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
      });
      expect(unknown.statusCode).toBe(404);

      // Row is still there, flagged voided.
      const row = db.prepare(`SELECT voided FROM LapEvent WHERE id = ?`).get(event.id) as {
        voided: number;
      };
      expect(row.voided).toBe(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("follows the SPEC.md 5.6 permission matrix, race status and meeting scope", async () => {
    const { db, paths, sessionSecret, app, meeting, race, riders: r } = await setup();
    try {
      const base = `/api/v1/races/${race.id}`;
      const as = (role: OfficialRoleName) =>
        officialCookie(db, paths, sessionSecret, meeting.id, [role], `Synthetic ${role}`);
      const judge = await as("judge");
      const referee = await as("judge_referee");
      const secretary = await as("race_secretary");
      const live = await as("live_screen");
      const lap = { entryId: r["16"], delta: 1 };
      const places = {
        firstEntryId: r["11"],
        secondEntryId: null,
        thirdEntryId: null,
        fourthEntryId: null,
      };
      const lapPost = (cookie: string) =>
        app.inject({
          method: "POST",
          url: `${base}/lap-events`,
          headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key() },
          payload: lap,
        });

      expect((await put(app, `${base}/sprints/1`, judge, places, 0)).statusCode).toBe(200);
      expect((await put(app, `${base}/sprints/2`, referee, places, 0)).statusCode).toBe(200);
      expect(
        (await put(app, `${base}/final-lap-order`, judge, { entryIds: [r["11"]] }, 0)).statusCode,
      ).toBe(200);
      expect((await lapPost(referee)).statusCode).toBe(201);
      expect((await lapPost(judge)).statusCode).toBe(403);

      for (const cookie of [secretary, live]) {
        expect((await put(app, `${base}/sprints/3`, cookie, places, 0)).statusCode).toBe(403);
        expect(
          (await put(app, `${base}/final-lap-order`, cookie, { entryIds: [] }, 2)).statusCode,
        ).toBe(403);
        expect((await lapPost(cookie)).statusCode).toBe(403);
      }
      const anon = await app.inject({
        method: "PUT",
        url: `${base}/final-lap-order`,
        payload: { entryIds: [] },
      });
      expect(anon.statusCode).toBe(401);

      const other = newMeeting(db, "Other Meeting");
      const outsider = await officialCookie(
        db,
        paths,
        sessionSecret,
        other.id,
        ["pc"],
        "Outsider PC",
      );
      expect((await put(app, `${base}/sprints/3`, outsider, places, 0)).statusCode).toBe(403);

      db.prepare(`UPDATE Race SET status = 'official' WHERE id = ?`).run(race.id);
      const locked = await put(app, `${base}/sprints/3`, judge, places, 0);
      expect(locked.statusCode).toBe(409);
      expect(locked.json().error.code).toBe("race_locked");
      db.prepare(`UPDATE Race SET status = 'scheduled' WHERE id = ?`).run(race.id);
      expect((await lapPost(referee)).statusCode).toBe(409);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("refuses non-points races", async () => {
    const { db, app, pc, meeting } = await setup();
    try {
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/races`,
        headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
        payload: {
          eventNo: 2,
          discipline: "scratch",
          raceGroup: "Scratch",
          categories: ["elite-men"],
          distanceValue: 5,
          distanceUnit: "km",
        },
      });
      const scratch = RaceResponseSchema.parse(res.json());
      const out = await put(
        app,
        `/api/v1/races/${scratch.id}/final-lap-order`,
        pc,
        { entryIds: [] },
        0,
      );
      expect(out.statusCode).toBe(422);
      expect(out.json().error.code).toBe("not_points_race");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects sprint places and laps for riders out of the race, but keeps saved places (#488)", async () => {
    const { app, db, race, riders: r, pc } = await setup();
    try {
      const sprint = (no: number, ids: (string | undefined)[], version: number) =>
        put(
          app,
          `/api/v1/races/${race.id}/sprints/${no}`,
          pc,
          {
            firstEntryId: ids[0] ?? null,
            secondEntryId: ids[1] ?? null,
            thirdEntryId: ids[2] ?? null,
            fourthEntryId: ids[3] ?? null,
          },
          version,
        );
      const lap = (entryId: string) =>
        app.inject({
          method: "POST",
          url: `/api/v1/races/${race.id}/lap-events`,
          headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
          payload: { entryId, delta: 1 },
        });
      const setStatus = (n: string, status: string | null) =>
        db
          .prepare(`UPDATE StartListEntry SET status = ? WHERE race_id = ? AND entry_id = ?`)
          .run(status, race.id, r[n]);

      expect((await sprint(1, [r["11"], r["12"]], 0)).statusCode).toBe(200);
      for (const status of ["DNS", "WD", "DNQ", "DNF", "DSQ", "WBC"]) {
        setStatus("11", status);
        for (const response of [await sprint(2, [r["11"]], 0), await lap(r["11"]!)]) {
          expect(response.statusCode).toBe(422);
          const body = ApiErrorResponseSchema.parse(response.json());
          expect(body.error.code).toBe("rider_out_of_race");
          expect(body.error.message).toContain(`Rider 11 has status ${status}`);
        }
      }
      const writes = db.prepare(`SELECT COUNT(*) AS n FROM LapEvent`).get() as { n: number };
      expect(writes.n).toBe(0);

      // 11 scored in sprint 1 before leaving, so its other places can still be corrected.
      expect((await sprint(1, [r["11"], r["13"]], 1)).statusCode).toBe(200);

      // A relegated rider is still in the race.
      setStatus("14", "REL");
      expect((await sprint(2, [r["14"]], 0)).statusCode).toBe(200);
      expect((await lap(r["14"]!)).statusCode).toBe(201);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("keeps riders out of the race out of a new final-lap order and its sprint points (#496)", async () => {
    const { app, db, race, riders: r, pc } = await setup();
    try {
      const url = `/api/v1/races/${race.id}/final-lap-order`;
      const save = (numbers: string[], version: number) =>
        put(app, url, pc, { entryIds: numbers.map((n) => r[n]) }, version);
      const setStatus = (n: string, status: string | null) =>
        db
          .prepare(`UPDATE StartListEntry SET status = ? WHERE race_id = ? AND entry_id = ?`)
          .run(status, race.id, r[n]);
      const totals = () =>
        Object.fromEntries(
          (
            db
              .prepare(
                `SELECT e.race_number AS n, rr.total_points AS points
                 FROM RaceResult rr JOIN Entry e ON e.id = rr.entry_id WHERE rr.race_id = ?`,
              )
              .all(race.id) as Array<{ n: string; points: number }>
          ).map((row) => [row.n, row.points]),
        );

      for (const status of ["DNS", "WD", "DNQ", "DNF", "DSQ", "WBC"]) {
        setStatus("11", status);
        const refused = await save(["11", "12", "13", "14", "15"], 0);
        expect(refused.statusCode).toBe(422);
        const { error } = ApiErrorResponseSchema.parse(refused.json());
        expect(error.code).toBe("rider_out_of_race");
        expect(error.message).toBe(
          `Rider 11 has status ${status} and cannot be given a place in the final-lap order`,
        );
      }
      expect(totals()).toEqual({});

      // A relegated rider is still in the race and can score the final sprint.
      setStatus("11", "REL");
      expect((await save(["11", "12", "13", "14", "15"], 0)).statusCode).toBe(200);
      expect(totals()).toMatchObject({ "11": 10, "12": 6, "13": 4, "14": 2, "15": 0 });

      // Saved first, then disqualified: the rest can still be corrected, and the points move up.
      setStatus("11", "DSQ");
      const corrected = await save(["11", "13", "12", "14", "15"], 1);
      expect(corrected.statusCode).toBe(200);
      expect(FinalLapOrderWriteResponseSchema.parse(corrected.json()).finalSprintEntryIds).toEqual(
        ["13", "12", "14", "15"].map((n) => r[n]),
      );
      expect(totals()).toMatchObject({ "11": 0, "13": 10, "12": 6, "14": 4, "15": 2 });

      // Once taken out, the rider cannot come back while out of the race.
      expect((await save(["13", "12", "14", "15"], 2)).statusCode).toBe(200);
      expect((await save(["11", "13", "12", "14", "15"], 3)).statusCode).toBe(422);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("places WBC riders last in the stored results, the rider withdrawn first lowest (#467)", async () => {
    const { app, db, race, riders: r, pc } = await setup();
    try {
      // Riders 11 and 12 are withdrawn, so they are not in the final-lap order.
      const order = ["13", "14", "15", "16", "17", "18"].map((n) => r[n]!);
      const saved = await put(
        app,
        `/api/v1/races/${race.id}/final-lap-order`,
        pc,
        { entryIds: order },
        0,
      );
      expect(saved.statusCode).toBe(200);

      const setRiderStatus = async (n: string, status: "WBC" | null) => {
        const { version } = db
          .prepare(`SELECT version FROM StartListEntry WHERE race_id = ? AND entry_id = ?`)
          .get(race.id, r[n]) as { version: number };
        const response = await app.inject({
          method: "PATCH",
          url: `/api/v1/races/${race.id}/riders/${r[n]}/status`,
          headers: {
            cookie: pc,
            [IDEMPOTENCY_KEY_HEADER]: key(),
            [IF_MATCH_HEADER]: String(version),
          },
          payload: { status },
        });
        expect(response.statusCode).toBe(200);
      };
      const placed = () =>
        (
          db
            .prepare(
              `SELECT e.race_number AS n FROM RaceResult rr JOIN Entry e ON e.id = rr.entry_id
               WHERE rr.race_id = ? AND rr.overall_place IS NOT NULL ORDER BY rr.overall_place`,
            )
            .all(race.id) as Array<{ n: string }>
        ).map((row) => row.n);

      // 12 is withdrawn before 11, the reverse of their start positions.
      await setRiderStatus("12", "WBC");
      await setRiderStatus("11", "WBC");
      expect(placed()).toEqual(["13", "14", "15", "16", "17", "18", "11", "12"]);

      // Cleared and withdrawn again: 12 goes to the back of the withdrawal order.
      await setRiderStatus("12", null);
      await setRiderStatus("12", "WBC");
      expect(placed()).toEqual(["13", "14", "15", "16", "17", "18", "12", "11"]);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("Points Race close-out checks (issue #33)", () => {
  it("stores Points Race results that match SPEC.md 8.6 example 1 and leaves finish order and winner time empty", async () => {
    const { db, app, pc, race, riders: r } = await setup();
    try {
      const base = `/api/v1/races/${race.id}`;
      const sprints: Array<[number, string[]]> = [
        [1, ["11", "12", "13", "14"]],
        [2, ["12", "11", "15", "13"]],
        [3, ["11", "15", "12", "16"]],
      ];
      for (const [n, places] of sprints) {
        const [a, b, c, d] = places.map((p) => r[p]);
        const res = await put(
          app,
          `${base}/sprints/${n}`,
          pc,
          { firstEntryId: a, secondEntryId: b, thirdEntryId: c, fourthEntryId: d },
          0,
        );
        expect(res.statusCode).toBe(200);
      }
      for (const [rider, delta] of [
        ["16", 1],
        ["14", -1],
      ] as const) {
        const res = await app.inject({
          method: "POST",
          url: `${base}/lap-events`,
          headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
          payload: { entryId: r[rider], delta },
        });
        expect(res.statusCode).toBe(201);
      }
      const order = ["15", "11", "12", "13", "17", "18", "16", "14"];
      const saved = await put(
        app,
        `${base}/final-lap-order`,
        pc,
        { entryIds: order.map((n) => r[n]) },
        0,
      );
      expect(saved.statusCode).toBe(200);

      // Read the stored RaceResult rows directly, not through the API.
      const rows = db
        .prepare(
          `SELECT e.race_number AS n, rr.total_points AS points, rr.overall_place AS place,
                  rr.finish_order_final_lap AS finalLap, rr.winner_time_ms AS winnerTimeMs
           FROM RaceResult rr JOIN Entry e ON e.id = rr.entry_id
           WHERE rr.race_id = ?`,
        )
        .all(race.id) as Array<{
        n: string;
        points: number;
        place: number;
        finalLap: number | null;
        winnerTimeMs: number | null;
      }>;
      const byNumber = Object.fromEntries(rows.map((row) => [row.n, row]));
      const expected: Record<string, [number, number]> = {
        "16": [21, 1],
        "11": [19, 2],
        "15": [15, 3],
        "12": [14, 4],
        "13": [5, 5],
        "17": [0, 6],
        "18": [0, 7],
        "14": [-19, 8],
      };
      expect(rows).toHaveLength(8);
      for (const [n, [points, place]] of Object.entries(expected)) {
        expect(byNumber[n]?.points, `points ${n}`).toBe(points);
        expect(byNumber[n]?.place, `place ${n}`).toBe(place);
      }
      // Final-lap position is stored per rider, straight from the saved order.
      order.forEach((n, i) => expect(byNumber[n]?.finalLap, `final lap ${n}`).toBe(i + 1));

      // recomputePointsRaceResults passes finishOrder: [] and winnerTimeMs: null on purpose:
      // a Points Race is scored from sprints, lap events and the final-lap order only.
      expect(rows.every((row) => row.winnerTimeMs === null)).toBe(true);
      const finishOrderRows = db
        .prepare(`SELECT COUNT(*) AS c FROM FinishOrder WHERE race_id = ?`)
        .get(race.id) as { c: number };
      expect(finishOrderRows.c).toBe(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("warns with the missing riders when moving to provisional, unless acknowledged", async () => {
    const { db, app, pc, race, riders: r } = await setup();
    try {
      const base = `/api/v1/races/${race.id}`;
      const partial = await put(
        app,
        `${base}/final-lap-order`,
        pc,
        { entryIds: ["11", "12", "13", "14", "15", "16"].map((n) => r[n]) },
        0,
      );
      expect(partial.statusCode).toBe(200);
      const current = RaceResponseSchema.parse(
        (await app.inject({ method: "GET", url: base, headers: { cookie: pc } })).json(),
      );
      const move = (acknowledge: boolean, version: number) =>
        app.inject({
          method: "PATCH",
          url: `${base}/status`,
          headers: {
            cookie: pc,
            [IDEMPOTENCY_KEY_HEADER]: key(),
            [IF_MATCH_HEADER]: String(version),
          },
          payload: {
            status: "provisional",
            version,
            ...(acknowledge ? { acknowledgeWarnings: true } : {}),
          },
        });
      const blocked = await move(false, current.version);
      expect(blocked.statusCode).toBe(409);
      const error = ApiErrorResponseSchema.parse(blocked.json()).error;
      expect(error.code).toBe("results_incomplete");
      expect(error.message).toContain("#17");
      expect(error.message).toContain("#18");

      const allowed = await move(true, current.version);
      expect(allowed.statusCode).toBe(200);
      expect(RaceResponseSchema.parse(allowed.json()).status).toBe("provisional");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("moves to provisional without a warning when the final-lap order is complete", async () => {
    const { db, app, pc, race, riders: r } = await setup();
    try {
      const base = `/api/v1/races/${race.id}`;
      const full = await put(
        app,
        `${base}/final-lap-order`,
        pc,
        { entryIds: ["11", "12", "13", "14", "15", "16", "17", "18"].map((n) => r[n]) },
        0,
      );
      expect(full.statusCode).toBe(200);
      const current = RaceResponseSchema.parse(
        (await app.inject({ method: "GET", url: base, headers: { cookie: pc } })).json(),
      );
      const res = await app.inject({
        method: "PATCH",
        url: `${base}/status`,
        headers: {
          cookie: pc,
          [IDEMPOTENCY_KEY_HEADER]: key(),
          [IF_MATCH_HEADER]: String(current.version),
        },
        payload: { status: "provisional", version: current.version },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("Combined Points Race stores split results (issue #36)", () => {
  it("returns overall, category and U23 places from API writes, and rescoring follows a status change", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = newMeeting(db, "Combined Split Meeting");
      const pc = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"], "Synthetic PC");
      const referee = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["judge_referee"],
        "Synthetic Referee",
      );
      const race = await createRace(app, meeting.id, pc);
      const spec: Array<[string, string]> = [
        ["21", "elite-men"],
        ["22", "u23-men"],
        ["23", "elite-men"],
        ["24", "u23-men"],
      ];
      const ids: Record<string, string> = {};
      for (const [n, category] of spec) {
        ids[n] = (await createEntry(app, meeting.id, pc, n, category)).id;
        db.prepare(
          `INSERT INTO StartListEntry (id, race_id, entry_id, start_position, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, 'x', 'x')`,
        ).run(`sl-${n}`, race.id, ids[n], Number(n));
      }
      db.prepare(`UPDATE Race SET status = 'racing' WHERE id = ?`).run(race.id);
      const base = `/api/v1/races/${race.id}`;
      const results = async () =>
        RaceResultsResponseSchema.parse(
          (
            await app.inject({ method: "GET", url: `${base}/results`, headers: { cookie: pc } })
          ).json(),
        );

      // Sprint points go by position across the line, whatever the category.
      const sprint = await put(
        app,
        `${base}/sprints/1`,
        pc,
        {
          firstEntryId: ids["21"],
          secondEntryId: ids["22"],
          thirdEntryId: ids["23"],
          fourthEntryId: ids["24"],
        },
        0,
      );
      expect(sprint.statusCode).toBe(200);
      const saved = await put(
        app,
        `${base}/final-lap-order`,
        pc,
        { entryIds: ["21", "22", "23", "24"].map((n) => ids[n]) },
        0,
      );
      expect(saved.statusCode).toBe(200);

      const body = await results();
      expect(body.overall.map((r) => [r.raceNumber, r.overallPlace])).toEqual([
        ["21", 1],
        ["22", 2],
        ["23", 3],
        ["24", 4],
      ]);
      const elite = body.categories.find((c) => c.categoryId === "elite-men");
      expect(elite?.results.map((r) => [r.raceNumber, r.categoryPlace])).toEqual([
        ["21", 1],
        ["22", 2],
        ["23", 3],
        ["24", 4],
      ]);
      const u23 = elite?.subClassifications.find((c) => c.categoryId === "u23-men");
      expect(u23?.results.map((r) => [r.raceNumber, r.subClassificationPlace])).toEqual([
        ["22", 1],
        ["24", 2],
      ]);
      // SPEC.md 8.6 example 2: U23 rider 2nd overall behind one Elite.
      expect(elite?.results[1]).toMatchObject({
        overallPlace: 2,
        categoryPlace: 2,
        subClassificationPlace: 1,
      });
      expect(elite?.results[0]?.subClassificationPlace).toBeNull();

      // A rider status change rescores and re-splits the stored results.
      const dnf = await app.inject({
        method: "PATCH",
        url: `${base}/riders/${ids["22"]}/status`,
        headers: {
          cookie: referee,
          [IDEMPOTENCY_KEY_HEADER]: key(),
          [IF_MATCH_HEADER]: "0",
        },
        payload: { status: "DNF", version: 0 },
      });
      expect(dnf.statusCode).toBe(200);
      const after = await results();
      expect(after.resultsVersion).toBe(body.resultsVersion + 1);
      expect(after.overall.find((r) => r.raceNumber === "22")?.overallPlace).toBeNull();
      expect(after.overall.find((r) => r.raceNumber === "24")?.overallPlace).toBe(3);
      const u23After = after.categories[0]?.subClassifications[0];
      expect(u23After?.results.map((r) => [r.raceNumber, r.subClassificationPlace])).toEqual([
        ["24", 1],
        ["22", null],
      ]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rescores when the PC changes the start list or a category after the start (#483)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = newMeeting(db, "Late Change Meeting");
      const as = (role: OfficialRoleName) =>
        officialCookie(db, paths, sessionSecret, meeting.id, [role], `Synthetic ${role}`);
      const pc = await as("pc");
      const secretary = await as("race_secretary");
      const race = await createRace(app, meeting.id, pc);
      const ids: Record<string, string> = {};
      for (const [n, category] of [
        ["31", "elite-men"],
        ["32", "u23-men"],
        ["33", "elite-men"],
        ["34", "u23-men"],
      ] as const) {
        ids[n] = (await createEntry(app, meeting.id, pc, n, category)).id;
      }
      const base = `/api/v1/races/${race.id}`;
      const raceVersion = () =>
        (db.prepare(`SELECT version AS v FROM Race WHERE id = ?`).get(race.id) as { v: number }).v;
      const saveList = (numbers: string[], cookie = pc, reason?: string) =>
        put(
          app,
          `${base}/start-list`,
          cookie,
          {
            entries: numbers.map((n, i) => ({ entryId: ids[n], startPosition: i + 1 })),
            ...(reason ? { reason } : {}),
          },
          raceVersion(),
        );
      const setStatus = (status: string) =>
        db.prepare(`UPDATE Race SET status = ? WHERE id = ?`).run(status, race.id);
      const results = async () =>
        RaceResultsResponseSchema.parse(
          (
            await app.inject({ method: "GET", url: `${base}/results`, headers: { cookie: pc } })
          ).json(),
        );
      const overall = async () =>
        (await results()).overall.map((r) => [r.raceNumber, r.overallPlace, r.totalPoints]);

      expect((await saveList(["31", "32", "33"])).statusCode).toBe(200);
      setStatus("racing");
      // Nothing entered yet: a late change stores no empty results.
      expect((await saveList(["31", "32", "33"])).statusCode).toBe(200);
      expect(await overall()).toEqual([]);

      const order = await put(
        app,
        `${base}/final-lap-order`,
        pc,
        { entryIds: ["31", "32", "33"].map((n) => ids[n]) },
        0,
      );
      expect(order.statusCode).toBe(200);
      let version = (await results()).resultsVersion;

      // A late rider shows up at once, and the version goes up by one.
      expect((await saveList(["31", "32", "33", "34"])).statusCode).toBe(200);
      expect((await overall()).map(([n]) => n)).toContain("34");
      expect((await results()).resultsVersion).toBe(version + 1);

      // A removed rider is gone from the results, and the others move up.
      setStatus("provisional");
      expect((await saveList(["31", "33", "34"])).statusCode).toBe(200);
      const after = await overall();
      expect(after.map(([n]) => n)).not.toContain("32");
      expect(after[0]).toEqual(["31", 1, 10]);
      expect(after[1]).toEqual(["33", 2, 4]);

      // A category change moves the rider in the split.
      version = (await results()).resultsVersion;
      const entryPatch = (payload: Record<string, string>) => {
        const { v } = db.prepare(`SELECT version AS v FROM Entry WHERE id = ?`).get(ids["33"]) as {
          v: number;
        };
        return app.inject({
          method: "PATCH",
          url: `/api/v1/meetings/${meeting.id}/entries/${ids["33"]}`,
          headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key(), [IF_MATCH_HEADER]: String(v) },
          payload,
        });
      };
      expect((await entryPatch({ categoryId: "u23-men" })).statusCode).toBe(200);
      let body = await results();
      expect(body.resultsVersion).toBe(version + 1);
      expect(body.overall.find((r) => r.raceNumber === "33")?.subClassificationPlace).toBe(1);

      // An official result never changes: the category waits until the PC reopens (SPEC.md 4.7).
      setStatus("official");
      const signedOff = await results();
      const locked = await entryPatch({ categoryId: "elite-men" });
      expect(locked.statusCode).toBe(409);
      const { error } = ApiErrorResponseSchema.parse(locked.json());
      expect(error.code).toBe("race_locked");
      expect(error.message).toBe(
        "Race 1 is official and this rider is in it. The PC must reopen it before the category can change.",
      );
      expect(await results()).toEqual(signedOff);
      // Together with another field, nothing at all is saved.
      expect((await entryPatch({ raceNumber: "77", categoryId: "elite-men" })).statusCode).toBe(
        409,
      );
      expect(await results()).toEqual(signedOff);
      // Details that cannot change this result stay open (SPEC.md 5.6).
      expect((await entryPatch({ provinceOrClub: "GP", categoryId: "u23-men" })).statusCode).toBe(
        200,
      );
      body = await results();
      expect(body.resultsVersion).toBe(version + 1);

      // Reopening works the race out again from the categories as they are now (#511).
      for (const [categoryId, place] of [
        ["elite-men", null],
        ["u23-men", 1],
      ] as const) {
        setStatus("official");
        db.prepare(`UPDATE Entry SET category_id = ? WHERE id = ?`).run(categoryId, ids["33"]);
        const before = (await results()).resultsVersion;
        const res = await app.inject({
          method: "POST",
          url: `${base}/reopen`,
          headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
          payload: { reason: "Old category split" },
        });
        expect(res.statusCode).toBe(200);
        body = await results();
        expect(body.resultsVersion).toBe(before + 1);
        expect(body.overall.find((r) => r.raceNumber === "33")?.subClassificationPlace).toBe(place);
      }

      // A reopened race counts as started: only the PC may change the list.
      const denied = await saveList(["31", "33"], secretary);
      expect(denied.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(denied.json()).error.code).toBe(
        "start_list_race_underway",
      );
      // The PC needs a reason there (#482); without one nothing changes.
      const noReason = await saveList(["31", "33"]);
      expect(noReason.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(noReason.json()).error.code).toBe(
        "correction_reason_required",
      );
      expect((await overall()).map(([n]) => n)).toContain("34");
      // So does a category change on Entries, because it works the race out again (#504).
      const reopened = await results();
      const noEntryReason = await entryPatch({ categoryId: "elite-men" });
      expect(noEntryReason.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(noEntryReason.json()).error.code).toBe(
        "correction_reason_required",
      );
      expect(await results()).toEqual(reopened);
      // A club correction cannot change a Points Race, so it needs none.
      expect((await entryPatch({ provinceOrClub: "WC" })).statusCode).toBe(200);
      expect((await results()).resultsVersion).toBe(reopened.resultsVersion);
      const reason = "Entered in the wrong category";
      expect((await entryPatch({ categoryId: "elite-men", reason })).statusCode).toBe(200);
      body = await results();
      expect(body.resultsVersion).toBe(reopened.resultsVersion + 1);
      expect(body.overall.find((r) => r.raceNumber === "33")?.subClassificationPlace).toBeNull();
      const audit = db
        .prepare(
          `SELECT reason FROM AuditLog WHERE action = 'entry.change_category' ORDER BY id DESC LIMIT 1`,
        )
        .get() as { reason: string | null };
      expect(audit.reason).toBe(reason);
      expect((await saveList(["31", "33"], pc, "Rider did not start")).statusCode).toBe(200);
      expect((await overall()).map(([n]) => n)).toEqual(["31", "33"]);
    } finally {
      await app.close();
      db.close();
    }
  });
});
