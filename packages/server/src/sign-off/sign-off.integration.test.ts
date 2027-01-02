import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  EntryOfficialResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  RaceResponseSchema,
  SignOffGapsResponseSchema,
  SignOffResponseSchema,
  SignOffVersionConflictResponseSchema,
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
import {
  createBackupStatusTracker,
  initDatabase,
  resolveDataPaths,
  type SqliteDatabase,
} from "../db/index.js";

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
/** One tracker per data directory, so a test can read what the app reported to it. */
const trackers = new Map<string, ReturnType<typeof createBackupStatusTracker>>();
function trackerFor(paths: ReturnType<typeof resolveDataPaths>) {
  let tracker = trackers.get(paths.dataDir);
  if (!tracker) {
    tracker = createBackupStatusTracker(paths);
    trackers.set(paths.dataDir, tracker);
  }
  return tracker;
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
    dataPaths: paths,
    backupStatus: trackerFor(paths),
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

let keyCounter = 0;
const key = () => `so-${++keyCounter}`;

async function setup() {
  const { db, paths, sessionSecret } = await openTestDb();
  const app = await buildTestApp(db, paths, sessionSecret);
  const meeting = newMeeting(db, "Sign-off Meeting");
  const cookie = (roles: OfficialRoleName[], name: string) =>
    officialCookie(db, paths, sessionSecret, meeting.id, roles, name);
  const pc = await cookie(["pc"], "Synthetic PC");
  const judge = await cookie(["judge"], "Synthetic Judge");
  const referee = await cookie(["judge_referee"], "Synthetic Referee");
  const secretary = await cookie(["race_secretary"], "Synthetic Secretary");
  const screen = await cookie(["live_screen"], "Synthetic Screen");
  const race = await createRace(app, meeting.id, pc);
  const riders: Record<string, string> = {};
  for (const n of ["11", "12", "13", "14"]) {
    const entry = await createEntry(app, meeting.id, pc, n, "elite-men");
    riders[n] = entry.id;
    db.prepare(
      `INSERT INTO StartListEntry (id, race_id, entry_id, start_position, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 'x', 'x')`,
    ).run(`sl-${n}`, race.id, entry.id, Number(n));
  }
  db.prepare(`UPDATE Race SET status = 'racing' WHERE id = ?`).run(race.id);
  return { db, paths, app, meeting, pc, judge, referee, secretary, screen, race, riders };
}

const raceVersion = (db: SqliteDatabase, id: string) =>
  (db.prepare(`SELECT version AS v FROM Race WHERE id = ?`).get(id) as { v: number }).v;
const raceStatus = (db: SqliteDatabase, id: string) =>
  (db.prepare(`SELECT status AS s FROM Race WHERE id = ?`).get(id) as { s: string }).s;

function setStatus(
  app: App,
  db: SqliteDatabase,
  raceId: string,
  cookie: string,
  status: string,
  acknowledgeWarnings = false,
) {
  return app.inject({
    method: "PATCH",
    url: `/api/v1/races/${raceId}/status`,
    headers: {
      cookie,
      [IDEMPOTENCY_KEY_HEADER]: key(),
      [IF_MATCH_HEADER]: String(raceVersion(db, raceId)),
    },
    payload: acknowledgeWarnings ? { status, acknowledgeWarnings: true } : { status },
  });
}

function putFinalLapOrder(
  app: App,
  raceId: string,
  cookie: string,
  entryIds: string[],
  version: number,
) {
  return app.inject({
    method: "PUT",
    url: `/api/v1/races/${raceId}/final-lap-order`,
    headers: {
      cookie,
      [IDEMPOTENCY_KEY_HEADER]: key(),
      [IF_MATCH_HEADER]: String(version),
    },
    payload: { entryIds },
  });
}

function signOff(app: App, raceId: string, cookie: string, payload: object) {
  return app.inject({
    method: "POST",
    url: `/api/v1/races/${raceId}/sign-off`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key() },
    payload,
  });
}

function reopen(app: App, raceId: string, cookie: string, payload: object = { reason: "Check" }) {
  return app.inject({
    method: "POST",
    url: `/api/v1/races/${raceId}/reopen`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key() },
    payload,
  });
}

function resultsVersion(db: SqliteDatabase, raceId: string): number {
  return (
    db.prepare(`SELECT results_version AS v FROM Race WHERE id = ?`).get(raceId) as { v: number }
  ).v;
}

/** Full final-lap order, then move to provisional (a Judge may do that). */
async function provisionalRace(ctx: Awaited<ReturnType<typeof setup>>, complete = true) {
  const { app, db, race, pc, judge, riders: r } = ctx;
  const order = complete ? ["11", "12", "13", "14"] : ["11", "12", "13"];
  const saved = await putFinalLapOrder(
    app,
    race.id,
    pc,
    order.map((n) => r[n]!),
    0,
  );
  expect(saved.statusCode).toBe(200);
  // An incomplete order warns (SPEC.md 4.2); the gap tests acknowledge it on purpose.
  expect((await setStatus(app, db, race.id, judge, "provisional", !complete)).statusCode).toBe(200);
}

describe("Sign-off, reopen and race state rules (issue #38, server slice)", () => {
  it("signs off a provisional race: SignOff row, audit entry, official status, backup", async () => {
    const ctx = await setup();
    const { app, db, race, referee, paths } = ctx;
    try {
      await provisionalRace(ctx);
      const version = resultsVersion(db, race.id);
      const res = await signOff(app, race.id, referee, {
        resultsVersion: version,
        recordFlagsConfirmed: true,
      });
      expect(res.statusCode).toBe(200);
      const body = SignOffResponseSchema.parse(res.json());
      expect(body.race.status).toBe("official");
      expect(body.signedOffByRole).toBe("judge_referee");
      expect(body.signedOffByName).toBe("Synthetic Referee");
      expect(body.confirmedGaps).toEqual([]);
      expect(raceStatus(db, race.id)).toBe("official");

      const row = db.prepare(`SELECT * FROM SignOff WHERE race_id = ?`).get(race.id) as Record<
        string,
        unknown
      >;
      expect(row).toMatchObject({
        signed_off_by_role: "judge_referee",
        signed_off_by_name: "Synthetic Referee",
        results_version: version,
        record_flags_confirmed: 1,
      });
      const audit = db
        .prepare(`SELECT action FROM AuditLog WHERE race_id = ? ORDER BY id`)
        .all(race.id) as Array<{ action: string }>;
      expect(audit.map((a) => a.action)).toContain("race.sign_off");
      expect(audit.map((a) => a.action)).not.toContain("race.sign_off_gaps_confirmed");

      expect(existsSync(paths.backupsDir)).toBe(true);
      expect(readdirSync(paths.backupsDir).length).toBeGreaterThan(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("gives a Judge, Race Secretary and Live Screen 403 on sign-off; PC succeeds", async () => {
    const ctx = await setup();
    const { app, db, race, judge, secretary, screen, pc } = ctx;
    try {
      await provisionalRace(ctx);
      const payload = { resultsVersion: resultsVersion(db, race.id) };
      for (const cookie of [judge, secretary, screen]) {
        expect((await signOff(app, race.id, cookie, payload)).statusCode).toBe(403);
      }
      expect(raceStatus(db, race.id)).toBe("provisional");
      expect((await signOff(app, race.id, pc, payload)).statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects sign-off with an old results_version (409) and returns the new results", async () => {
    const ctx = await setup();
    const { app, db, race, referee, pc, riders: r } = ctx;
    try {
      await provisionalRace(ctx);
      const seen = resultsVersion(db, race.id);
      // A correction lands after the official loaded the screen.
      const changed = await putFinalLapOrder(
        app,
        race.id,
        pc,
        ["12", "11", "13", "14"].map((n) => r[n]!),
        1,
      );
      expect(changed.statusCode).toBe(200);

      const res = await signOff(app, race.id, referee, { resultsVersion: seen });
      expect(res.statusCode).toBe(409);
      const body = SignOffVersionConflictResponseSchema.parse(res.json());
      expect(body.results.resultsVersion).toBe(resultsVersion(db, race.id));
      expect(raceStatus(db, race.id)).toBe("provisional");
      expect(db.prepare(`SELECT COUNT(*) AS c FROM SignOff`).get()).toEqual({ c: 0 });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("lists gaps, needs confirmation, and audits the confirmation", async () => {
    const ctx = await setup();
    const { app, db, race, referee, riders: r } = ctx;
    try {
      await provisionalRace(ctx, false);
      const payload = { resultsVersion: resultsVersion(db, race.id) };
      const warned = await signOff(app, race.id, referee, payload);
      expect(warned.statusCode).toBe(409);
      const gaps = SignOffGapsResponseSchema.parse(warned.json()).gaps;
      expect(gaps.map((g) => g.entryId)).toEqual([r["14"]]);
      expect(gaps[0]?.gap).toBe("final_lap_order");
      expect(raceStatus(db, race.id)).toBe("provisional");

      const ok = await signOff(app, race.id, referee, { ...payload, confirmGaps: true });
      expect(ok.statusCode).toBe(200);
      expect(SignOffResponseSchema.parse(ok.json()).confirmedGaps).toHaveLength(1);
      const entry = db
        .prepare(`SELECT after FROM AuditLog WHERE action = 'race.sign_off_gaps_confirmed'`)
        .get() as { after: string };
      expect(JSON.parse(entry.after).gaps[0].entryId).toBe(r["14"]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("refuses sign-off unless the race is provisional", async () => {
    const { app, db, race, referee } = await setup();
    try {
      const res = await signOff(app, race.id, referee, { resultsVersion: 0 });
      expect(res.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("not_provisional");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("warns the System Admin when the copy after a sign-off misses the second disk (#43)", async () => {
    const ctx = await setup();
    const { app, db, race, referee, paths } = ctx;
    try {
      await provisionalRace(ctx);
      const tracker = trackerFor(paths);
      expect(tracker.get().lastBackupAt).toBeNull();
      // The drive is pulled out during the race.
      paths.secondaryBackupDir = path.join(paths.dataDir, "usb-not-plugged-in");
      const res = await signOff(app, race.id, referee, {
        resultsVersion: resultsVersion(db, race.id),
      });
      // A failing second disk never blocks the sign-off itself.
      expect(res.statusCode).toBe(200);
      expect(raceStatus(db, race.id)).toBe("official");
      expect(tracker.get().lastBackupAt).not.toBeNull();
      expect(tracker.get().lastSecondaryCopyAt).toBeNull();
      expect(tracker.get().warnings.map((w) => w.code)).toEqual(["secondary_missing"]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows reopen only for the PC, only from official, with a reason", async () => {
    const ctx = await setup();
    const { app, db, race, referee, judge, pc } = ctx;
    try {
      await provisionalRace(ctx);
      // Not official yet.
      const early = await reopen(app, race.id, pc);
      expect(early.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(early.json()).error.code).toBe("not_official");

      expect(
        (await signOff(app, race.id, referee, { resultsVersion: resultsVersion(db, race.id) }))
          .statusCode,
      ).toBe(200);

      expect((await reopen(app, race.id, referee)).statusCode).toBe(403);
      expect((await reopen(app, race.id, judge)).statusCode).toBe(403);
      expect((await reopen(app, race.id, pc, {})).statusCode).toBe(400);
      expect(raceStatus(db, race.id)).toBe("official");

      const ok = await reopen(app, race.id, pc, { reason: "Wrong place for rider 12" });
      expect(ok.statusCode).toBe(200);
      expect(RaceResponseSchema.parse(ok.json()).status).toBe("corrected");
      const audit = db
        .prepare(`SELECT reason, actor_role AS role FROM AuditLog WHERE action = 'race.reopen'`)
        .get();
      expect(audit).toEqual({ reason: "Wrong place for rider 12", role: "pc" });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("locks result writes while official (409 race_locked, every role) and reopens them after reopen", async () => {
    const ctx = await setup();
    const { app, db, race, referee, judge, pc, riders: r } = ctx;
    try {
      await provisionalRace(ctx);
      expect(
        (await signOff(app, race.id, referee, { resultsVersion: resultsVersion(db, race.id) }))
          .statusCode,
      ).toBe(200);

      const sprint = (cookie: string, reason?: string) =>
        app.inject({
          method: "PUT",
          url: `/api/v1/races/${race.id}/sprints/1`,
          headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key(), [IF_MATCH_HEADER]: "0" },
          payload: {
            firstEntryId: r["11"],
            secondEntryId: r["12"],
            thirdEntryId: null,
            fourthEntryId: null,
            ...(reason ? { reason } : {}),
          },
        });
      for (const cookie of [judge, referee, pc]) {
        const res = await sprint(cookie);
        expect(res.statusCode).toBe(409);
        expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("race_locked");
      }
      const lap = await app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/lap-events`,
        headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
        payload: { entryId: r["11"], delta: 1 },
      });
      expect(lap.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(lap.json()).error.code).toBe("race_locked");

      expect((await reopen(app, race.id, pc)).statusCode).toBe(200);

      // A reopened race takes no change without a reason, from any role (#482).
      const send = (
        method: "POST" | "PUT" | "PATCH",
        path: string,
        cookie: string,
        payload: object,
      ) =>
        app.inject({
          method,
          url: `/api/v1/races/${race.id}/${path}`,
          headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key() },
          payload,
        });
      const before = resultsVersion(db, race.id);
      const refused = [
        await sprint(judge),
        await sprint(referee),
        await sprint(pc),
        await send("POST", "lap-events", pc, { entryId: r["11"], delta: 1 }),
        await send("PUT", "final-lap-order", judge, { entryIds: [r["12"], r["11"]], version: 1 }),
        await send("PATCH", `riders/${r["14"]}/status`, pc, { status: "DNF", version: 0 }),
      ];
      for (const res of refused) {
        expect(res.statusCode).toBe(400);
        expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe(
          "correction_reason_required",
        );
      }
      expect(resultsVersion(db, race.id)).toBe(before);

      expect((await sprint(judge, "Photo finish")).statusCode).toBe(200);
      const lapOk = await send("POST", "lap-events", pc, {
        entryId: r["11"],
        delta: 1,
        reason: "Lap missed",
      });
      expect(lapOk.statusCode).toBe(201);
      const lapId = (lapOk.json() as { id: string }).id;
      expect((await send("POST", `lap-events/${lapId}/void`, pc, {})).statusCode).toBe(400);
      expect(
        (await send("POST", `lap-events/${lapId}/void`, pc, { reason: "Wrong rider" })).statusCode,
      ).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("locks a cancelled race for result writes", async () => {
    const { app, db, race, pc, riders: r } = await setup();
    try {
      db.prepare(`UPDATE Race SET status = 'cancelled', cancel_reason = 'Rain' WHERE id = ?`).run(
        race.id,
      );
      const res = await putFinalLapOrder(app, race.id, pc, [r["11"]!], 0);
      expect(res.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("race_locked");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("enforces the state rules on the status endpoint", async () => {
    const ctx = await setup();
    const { app, db, race, referee, judge, pc, secretary } = ctx;
    try {
      // `official` and `corrected` can never be set here, for any role.
      for (const cookie of [pc, referee, judge, secretary]) {
        for (const status of ["official", "corrected"]) {
          expect((await setStatus(app, db, race.id, cookie, status)).statusCode).toBe(400);
        }
      }
      expect(raceStatus(db, race.id)).toBe("racing");

      await provisionalRace(ctx);
      expect(
        (await signOff(app, race.id, referee, { resultsVersion: resultsVersion(db, race.id) }))
          .statusCode,
      ).toBe(200);

      // An official race leaves that state only through reopen.
      for (const cookie of [pc, referee, judge]) {
        for (const status of ["provisional", "racing", "scheduled", "cancelled"]) {
          const res = await app.inject({
            method: "PATCH",
            url: `/api/v1/races/${race.id}/status`,
            headers: {
              cookie,
              [IDEMPOTENCY_KEY_HEADER]: key(),
              [IF_MATCH_HEADER]: String(raceVersion(db, race.id)),
            },
            payload: status === "cancelled" ? { status, cancelReason: "x" } : { status },
          });
          expect([403, 409]).toContain(res.statusCode);
          expect(raceStatus(db, race.id)).toBe("official");
        }
      }

      // Corrected -> provisional is PC only; nothing else is offered.
      expect((await reopen(app, race.id, pc)).statusCode).toBe(200);
      expect((await setStatus(app, db, race.id, judge, "provisional")).statusCode).toBe(403);
      expect((await setStatus(app, db, race.id, referee, "provisional")).statusCode).toBe(403);
      expect((await setStatus(app, db, race.id, pc, "racing")).statusCode).toBe(409);
      expect(raceStatus(db, race.id)).toBe("corrected");
      expect((await setStatus(app, db, race.id, pc, "provisional")).statusCode).toBe(200);

      // And it can be signed off again; both sign-offs are kept.
      expect(
        (await signOff(app, race.id, pc, { resultsVersion: resultsVersion(db, race.id) }))
          .statusCode,
      ).toBe(200);
      expect(db.prepare(`SELECT COUNT(*) AS c FROM SignOff`).get()).toEqual({ c: 2 });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("applies the ordinary state-change permissions (SPEC.md 5.6)", async () => {
    const { app, db, race, judge, referee, secretary, pc } = await setup();
    try {
      db.prepare(`UPDATE Race SET status = 'scheduled' WHERE id = ?`).run(race.id);
      // Race Secretary: scheduled <-> start_list only.
      expect((await setStatus(app, db, race.id, secretary, "start_list")).statusCode).toBe(200);
      expect((await setStatus(app, db, race.id, secretary, "racing")).statusCode).toBe(403);
      expect((await setStatus(app, db, race.id, secretary, "provisional")).statusCode).toBe(403);
      // Judge, Judge Referee and PC: racing and provisional.
      expect((await setStatus(app, db, race.id, judge, "racing")).statusCode).toBe(200);
      expect((await setStatus(app, db, race.id, referee, "provisional", true)).statusCode).toBe(
        200,
      );
      expect((await setStatus(app, db, race.id, pc, "racing")).statusCode).toBe(200);
      // Judge cannot move a race back to the start list; PC can.
      expect((await setStatus(app, db, race.id, judge, "start_list")).statusCode).toBe(403);
      expect((await setStatus(app, db, race.id, pc, "start_list")).statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("keeps the reason of every correction in the audit log, and refuses a blank one", async () => {
    const ctx = await setup();
    const { app, db, race, pc, riders: r } = ctx;
    try {
      await provisionalRace(ctx);
      const write = (
        method: "PUT" | "POST" | "PATCH",
        url: string,
        payload: object,
        version?: number,
      ) =>
        app.inject({
          method,
          url: `/api/v1/races/${race.id}/${url}`,
          headers: {
            cookie: pc,
            [IDEMPOTENCY_KEY_HEADER]: key(),
            ...(version === undefined ? {} : { [IF_MATCH_HEADER]: String(version) }),
          },
          payload,
        });
      const places = {
        firstEntryId: r["11"],
        secondEntryId: r["12"],
        thirdEntryId: null,
        fourthEntryId: null,
      };
      expect((await write("PUT", "sprints/1", { ...places, reason: "  " }, 0)).statusCode).toBe(
        400,
      );
      expect(
        (await write("PUT", "sprints/1", { ...places, reason: "Sprint sheet" }, 0)).statusCode,
      ).toBe(200);
      const lap = await write("POST", "lap-events", {
        entryId: r["13"],
        delta: 1,
        reason: "Missed lap",
      });
      expect(lap.statusCode).toBe(201);
      const lapId = (lap.json() as { id: string }).id;
      expect((await write("POST", `lap-events/${lapId}/void`, { reason: "" })).statusCode).toBe(
        400,
      );
      expect(
        (await write("POST", `lap-events/${lapId}/void`, { reason: "Wrong rider" })).statusCode,
      ).toBe(200);
      const order = ["12", "11", "13", "14"].map((n) => r[n]!);
      expect(
        (await write("PUT", "final-lap-order", { entryIds: order, reason: "Photo finish" }, 1))
          .statusCode,
      ).toBe(200);
      expect(
        (await write("PATCH", `riders/${r["14"]}/status`, { status: "DSQ", reason: "Jury" }, 0))
          .statusCode,
      ).toBe(200);

      const reasons = db
        .prepare(
          `SELECT action, reason FROM AuditLog WHERE race_id = ? AND reason IS NOT NULL ORDER BY id`,
        )
        .all(race.id);
      expect(reasons).toEqual([
        { action: "sprint.put", reason: "Sprint sheet" },
        { action: "lap_event.create", reason: "Missed lap" },
        { action: "lap_event.void", reason: "Wrong rider" },
        { action: "final_lap_order.put", reason: "Photo finish" },
        { action: "start_list.rider_status", reason: "Jury" },
      ]);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rescores a Points Race when a rider status changes, raising results_version once", async () => {
    const ctx = await setup();
    const { app, db, race, referee, riders: r } = ctx;
    try {
      await provisionalRace(ctx);
      const places = () =>
        Object.fromEntries(
          (
            db
              .prepare(
                `SELECT entry_id AS id, overall_place AS place, status FROM RaceResult WHERE race_id = ?`,
              )
              .all(race.id) as Array<{ id: string; place: number | null; status: string | null }>
          ).map((row) => [row.id, [row.place, row.status]]),
        );
      expect(places()[r["11"]!]).toEqual([1, null]);
      const before = resultsVersion(db, race.id);
      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${r["11"]}/status`,
        headers: { cookie: referee, [IDEMPOTENCY_KEY_HEADER]: key(), [IF_MATCH_HEADER]: "0" },
        payload: { status: "DSQ" },
      });
      expect(res.statusCode).toBe(200);
      expect(places()[r["11"]!]).toEqual([null, "DSQ"]);
      expect(places()[r["12"]!]).toEqual([1, null]);
      expect(resultsVersion(db, race.id)).toBe(before + 1);
    } finally {
      await app.close();
      db.close();
    }
  });
});
