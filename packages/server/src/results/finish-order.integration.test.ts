import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  EntryOfficialResponseSchema,
  FinishOrderResponseSchema,
  FinishOrderVersionConflictResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  RaceResponseSchema,
  type RaceResponse,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { listAuditEntries } from "../audit/index.js";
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
const SECRET = "results-test-secret";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

/** Meeting dates are computed from now, never hard-coded (AGENTS.md rule 7). */
function meetingDatesFromNow(): { startDate: string; endDate: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
}

type Role = "race_secretary" | "judge" | "judge_referee" | "pc" | "live_screen";

async function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-results-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: SECRET },
  });
  const keys = loadQrSigningKey(paths);
  const app = await buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret: SECRET }),
    sessionSecret: SECRET,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: PUBLIC_URL,
  });
  const meeting = createMeeting(db, {
    name: "Results Meeting",
    ...meetingDatesFromNow(),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  const cookie = async (role: Role): Promise<string> => {
    const official = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: `Synthetic ${role}`,
      roles: [role],
    });
    const token = await issueQrToken(db, keys.privateKey, {
      officialId: official.id,
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    const session = createOfficialSession(db, { tokenId: token.id, expiresAt: token.expiresAt });
    return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(session.id, SECRET)}`;
  };
  return { db, app, meeting, cookie };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

let counter = 0;
const key = () => `k-${(counter += 1)}`;

async function createRace(
  ctx: Ctx,
  cookie: string,
  overrides: Record<string, unknown> = {},
): Promise<RaceResponse> {
  const response = await ctx.app.inject({
    method: "POST",
    url: `/api/v1/meetings/${ctx.meeting.id}/races`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key() },
    payload: {
      eventNo: 1,
      discipline: "scratch",
      raceGroup: "Elite Men",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(201);
  return RaceResponseSchema.parse(response.json());
}

async function createEntry(ctx: Ctx, cookie: string, raceNumber: string, categoryId: string) {
  const response = await ctx.app.inject({
    method: "POST",
    url: `/api/v1/meetings/${ctx.meeting.id}/entries`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key() },
    payload: {
      raceNumber,
      firstName: "Rider",
      lastName: raceNumber,
      gender: "M",
      categoryId,
      provinceOrClub: "Club A",
      events: ["scratch", "1500m"],
    },
  });
  expect(response.statusCode).toBe(201);
  return EntryOfficialResponseSchema.parse(response.json());
}

function startRacing(db: SqliteDatabase, raceId: string): void {
  db.prepare(`UPDATE Race SET status = 'racing' WHERE id = ?`).run(raceId);
}

function putStartList(db: SqliteDatabase, raceId: string, entryIds: string[]): void {
  const now = new Date().toISOString();
  entryIds.forEach((entryId, index) => {
    db.prepare(
      `INSERT INTO StartListEntry (id, race_id, entry_id, start_position, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      `00000000-0000-4000-8000-0000000${index}${raceId.slice(-5)}`,
      raceId,
      entryId,
      index + 1,
      now,
      now,
    );
  });
}

function putOrder(
  ctx: Ctx,
  cookie: string,
  raceId: string,
  entries: Array<{ entryId: string; position: number }>,
  version: number,
  idempotencyKey = key(),
) {
  return ctx.app.inject({
    method: "PUT",
    url: `/api/v1/races/${raceId}/finish-order`,
    headers: {
      cookie,
      [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
      [IF_MATCH_HEADER]: String(version),
    },
    payload: { entries, version },
  });
}

function putTime(
  ctx: Ctx,
  cookie: string,
  raceId: string,
  payload: Record<string, unknown>,
  version: number,
) {
  return ctx.app.inject({
    method: "PUT",
    url: `/api/v1/races/${raceId}/winner-time`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key(), [IF_MATCH_HEADER]: String(version) },
    payload: { ...payload, version },
  });
}

function setStatus(
  ctx: Ctx,
  cookie: string,
  race: RaceResponse,
  status: string,
  extra: Record<string, unknown> = {},
) {
  return ctx.app.inject({
    method: "PATCH",
    url: `/api/v1/races/${race.id}/status`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key(), [IF_MATCH_HEADER]: String(race.version) },
    payload: { status, version: race.version, ...extra },
  });
}

async function readRace(ctx: Ctx, cookie: string, raceId: string): Promise<RaceResponse> {
  const response = await ctx.app.inject({
    method: "GET",
    url: `/api/v1/races/${raceId}`,
    headers: { cookie },
  });
  return RaceResponseSchema.parse(response.json());
}

describe("Scratch and 1500m results (issue #34, server slice)", () => {
  it("saves a draw as 1, 2, 2, 4, audits it, and raises results_version", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const race = await createRace(ctx, rs);
    const riders = [];
    for (const n of ["21", "22", "23", "24"]) {
      riders.push(await createEntry(ctx, rs, n, "elite-men"));
    }
    putStartList(
      ctx.db,
      race.id,
      riders.map((r) => r.id),
    );
    startRacing(ctx.db, race.id);

    const saved = await putOrder(
      ctx,
      judge,
      race.id,
      [
        { entryId: riders[0]!.id, position: 1 },
        { entryId: riders[1]!.id, position: 2 },
        { entryId: riders[2]!.id, position: 2 },
        { entryId: riders[3]!.id, position: 4 },
      ],
      0,
    );
    expect(saved.statusCode).toBe(200);
    const body = FinishOrderResponseSchema.parse(saved.json());
    expect(body.entries.map((r) => [r.position, r.isDraw])).toEqual([
      [1, false],
      [2, true],
      [2, true],
      [4, false],
    ]);
    expect(body.finishOrderVersion).toBe(1);
    expect(body.resultsVersion).toBe(1);

    const audit = listAuditEntries(ctx.db, { meetingId: ctx.meeting.id }).entries.filter(
      (row) => row.action === "finish_order.put",
    );
    expect(audit).toHaveLength(1);

    const get = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/races/${race.id}/finish-order`,
      headers: { cookie: judge },
    });
    expect(FinishOrderResponseSchema.parse(get.json()).entries).toHaveLength(4);
  });

  it("returns 409 with the current copy on a stale version, and replays a retry", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const pc = await ctx.cookie("pc");
    const race = await createRace(ctx, rs);
    const a = await createEntry(ctx, rs, "31", "elite-men");
    const b = await createEntry(ctx, rs, "32", "elite-men");
    putStartList(ctx.db, race.id, [a.id, b.id]);
    startRacing(ctx.db, race.id);

    const retryKey = key();
    const first = await putOrder(
      ctx,
      judge,
      race.id,
      [{ entryId: a.id, position: 1 }],
      0,
      retryKey,
    );
    expect(first.statusCode).toBe(200);
    const replay = await putOrder(
      ctx,
      judge,
      race.id,
      [{ entryId: a.id, position: 1 }],
      0,
      retryKey,
    );
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(first.json());

    const stale = await putOrder(ctx, pc, race.id, [{ entryId: b.id, position: 1 }], 0);
    expect(stale.statusCode).toBe(409);
    const conflict = FinishOrderVersionConflictResponseSchema.parse(stale.json());
    expect(conflict.current.finishOrderVersion).toBe(1);
    expect(conflict.current.finishOrderChangedByRole).toBe("judge");
  });

  it("names the role that last saved each part when the page is read again (#462)", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const pc = await ctx.cookie("pc");
    const race = await createRace(ctx, rs);
    const a = await createEntry(ctx, rs, "33", "elite-men");
    putStartList(ctx.db, race.id, [a.id]);
    startRacing(ctx.db, race.id);
    const read = async () => {
      const response = await ctx.app.inject({
        method: "GET",
        url: `/api/v1/races/${race.id}/finish-order`,
        headers: { cookie: judge },
      });
      return FinishOrderResponseSchema.parse(response.json());
    };
    expect(await read()).toMatchObject({
      finishOrderChangedByRole: null,
      winnerTimeChangedByRole: null,
    });
    const order = [{ entryId: a.id, position: 1 }];
    expect((await putOrder(ctx, judge, race.id, order, 0)).statusCode).toBe(200);
    expect((await putTime(ctx, pc, race.id, { overallMs: 109_800 }, 0)).statusCode).toBe(200);
    expect(await read()).toMatchObject({
      finishOrderChangedByRole: "judge",
      winnerTimeChangedByRole: "pc",
    });
  });

  it("applies the permission matrix and blocks locked or unstarted races", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const jr = await ctx.cookie("judge_referee");
    const live = await ctx.cookie("live_screen");
    const race = await createRace(ctx, rs, {
      discipline: "1500m",
      distanceValue: 1500,
      distanceUnit: "m",
    });
    const a = await createEntry(ctx, rs, "41", "elite-men");
    putStartList(ctx.db, race.id, [a.id]);

    expect((await putOrder(ctx, rs, race.id, [], 0)).statusCode).toBe(403);
    expect((await putOrder(ctx, live, race.id, [], 0)).statusCode).toBe(403);
    expect((await putTime(ctx, live, race.id, { overallMs: 1000 }, 0)).statusCode).toBe(403);

    const notStarted = await putOrder(ctx, judge, race.id, [{ entryId: a.id, position: 1 }], 0);
    expect(notStarted.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(notStarted.json()).error.code).toBe("race_not_started");

    startRacing(ctx.db, race.id);
    // Race Secretary may enter the 1500m time from a handwritten timesheet.
    expect((await putTime(ctx, rs, race.id, { overallMs: 109800 }, 0)).statusCode).toBe(200);
    expect((await putOrder(ctx, jr, race.id, [{ entryId: a.id, position: 1 }], 0)).statusCode).toBe(
      200,
    );

    ctx.db.prepare(`UPDATE Race SET status = 'official' WHERE id = ?`).run(race.id);
    const locked = await putOrder(ctx, jr, race.id, [], 1);
    expect(locked.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(locked.json()).error.code).toBe("race_locked");
  });

  it("rejects riders who are not on the start list or have no place", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const race = await createRace(ctx, rs);
    const a = await createEntry(ctx, rs, "51", "elite-men");
    const b = await createEntry(ctx, rs, "52", "elite-men");
    const off = await createEntry(ctx, rs, "53", "elite-men");
    putStartList(ctx.db, race.id, [a.id, b.id]);
    ctx.db
      .prepare(`UPDATE StartListEntry SET status = 'DNF' WHERE race_id = ? AND entry_id = ?`)
      .run(race.id, b.id);
    startRacing(ctx.db, race.id);

    const notListed = await putOrder(ctx, judge, race.id, [{ entryId: off.id, position: 1 }], 0);
    expect(notListed.statusCode).toBe(400);
    const dnf = await putOrder(ctx, judge, race.id, [{ entryId: b.id, position: 1 }], 0);
    expect(dnf.statusCode).toBe(400);
    const gap = await putOrder(ctx, judge, race.id, [{ entryId: a.id, position: 3 }], 0);
    expect(gap.statusCode).toBe(400);
  });

  it("accepts a relegated rider in the order and relegates them in the result (#457)", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const race = await createRace(ctx, rs);
    const riders = [];
    for (const number of ["41", "42", "43"]) {
      riders.push(await createEntry(ctx, rs, number, "elite-men"));
    }
    const ids = riders.map((rider) => rider.id);
    putStartList(ctx.db, race.id, ids);
    startRacing(ctx.db, race.id);
    ctx.db
      .prepare(
        `UPDATE StartListEntry SET status = 'REL', rel_to_place = 3
         WHERE race_id = ? AND entry_id = ?`,
      )
      .run(race.id, ids[0]);
    const order = ids.map((entryId, i) => ({ entryId, position: i + 1 }));
    const saved = await putOrder(ctx, judge, race.id, order, 0);
    expect(saved.statusCode).toBe(200);
    expect(FinishOrderResponseSchema.parse(saved.json()).entries).toHaveLength(3);
    const places = ctx.db
      .prepare(`SELECT entry_id AS id FROM RaceResult WHERE race_id = ? ORDER BY overall_place`)
      .all(race.id) as Array<{ id: string }>;
    expect(places.map((row) => row.id)).toEqual([ids[1], ids[2], ids[0]]);
  });

  it("stores the 1500m winner's time in ms, blocks provisional without it, and shares it in a draw", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const race = await createRace(ctx, rs, {
      discipline: "1500m",
      distanceValue: 1500,
      distanceUnit: "m",
    });
    const riders = [];
    for (const n of ["61", "62", "63"]) {
      riders.push(await createEntry(ctx, rs, n, "elite-men"));
    }
    putStartList(
      ctx.db,
      race.id,
      riders.map((r) => r.id),
    );
    startRacing(ctx.db, race.id);

    await putOrder(
      ctx,
      judge,
      race.id,
      [
        { entryId: riders[0]!.id, position: 1 },
        { entryId: riders[1]!.id, position: 1 },
        { entryId: riders[2]!.id, position: 3 },
      ],
      0,
    );

    const blocked = await setStatus(ctx, judge, await readRace(ctx, judge, race.id), "provisional");
    expect(blocked.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(blocked.json()).error.code).toBe("winner_time_required");

    const bad = await putTime(ctx, judge, race.id, { overallMs: 109.8 }, 0);
    expect(bad.statusCode).toBe(400);

    const timed = await putTime(ctx, judge, race.id, { overallMs: 109800 }, 0);
    expect(timed.statusCode).toBe(200);
    const body = FinishOrderResponseSchema.parse(timed.json());
    expect(body.winnerTime.overall.timeMs).toBe(109800);
    expect(body.winnerTime.overall.entryIds.sort()).toEqual([riders[0]!.id, riders[1]!.id].sort());
    expect(body.winnerTimeVersion).toBe(1);

    const ok = await setStatus(ctx, judge, await readRace(ctx, judge, race.id), "provisional");
    expect(ok.statusCode).toBe(200);
  });

  it("takes optional category winner times in a combined 1500m only", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const combined = await createRace(ctx, rs, {
      discipline: "1500m",
      distanceValue: 1500,
      distanceUnit: "m",
      raceGroup: "Elite and Junior Men",
      categories: ["elite-men", "junior-men"],
    });
    const elite = await createEntry(ctx, rs, "71", "elite-men");
    const junior = await createEntry(ctx, rs, "72", "junior-men");
    putStartList(ctx.db, combined.id, [elite.id, junior.id]);
    startRacing(ctx.db, combined.id);

    expect((await putOrder(ctx, rs, combined.id, [], 0)).statusCode).toBe(403);
    const judge = await ctx.cookie("judge");
    await putOrder(
      ctx,
      judge,
      combined.id,
      [
        { entryId: elite.id, position: 1 },
        { entryId: junior.id, position: 2 },
      ],
      0,
    );
    const timed = await putTime(
      ctx,
      judge,
      combined.id,
      { overallMs: 109800, categoryWinners: [{ categoryId: "junior-men", timeMs: 112000 }] },
      0,
    );
    expect(timed.statusCode).toBe(200);
    const body = FinishOrderResponseSchema.parse(timed.json());
    const juniorRow = body.winnerTime.categories.find((row) => row.categoryId === "junior-men");
    expect(juniorRow).toEqual({ categoryId: "junior-men", timeMs: 112000, entryIds: [junior.id] });

    const single = await createRace(ctx, rs, {
      eventNo: 2,
      discipline: "1500m",
      distanceValue: 1500,
      distanceUnit: "m",
    });
    startRacing(ctx.db, single.id);
    const rejected = await putTime(
      ctx,
      judge,
      single.id,
      { overallMs: 109800, categoryWinners: [{ categoryId: "elite-men", timeMs: 109800 }] },
      0,
    );
    expect(rejected.statusCode).toBe(400);
  });

  it("warns about missing places in a combined race and lets the official acknowledge", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const race = await createRace(ctx, rs, {
      raceGroup: "Elite and Junior Men",
      categories: ["elite-men", "junior-men"],
    });
    const riders = [];
    for (let n = 0; n < 5; n += 1) {
      riders.push(await createEntry(ctx, rs, `8${n}`, n % 2 === 0 ? "elite-men" : "junior-men"));
    }
    putStartList(
      ctx.db,
      race.id,
      riders.map((r) => r.id),
    );
    startRacing(ctx.db, race.id);
    await putOrder(
      ctx,
      judge,
      race.id,
      [0, 1, 2].map((n) => ({ entryId: riders[n]!.id, position: n + 1 })),
      0,
    );

    const get = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/races/${race.id}/finish-order`,
      headers: { cookie: judge },
    });
    const state = FinishOrderResponseSchema.parse(get.json());
    expect(state.warnings.map((w) => w.code)).toEqual(["missing_combined_places"]);
    expect(state.warnings[0]!.entryIds.sort()).toEqual([riders[3]!.id, riders[4]!.id].sort());

    const warned = await setStatus(ctx, judge, await readRace(ctx, judge, race.id), "provisional");
    expect(warned.statusCode).toBe(409);
    const error = ApiErrorResponseSchema.parse(warned.json()).error;
    expect(error.code).toBe("results_incomplete");
    expect(error.message).toContain("83, 84");

    const acknowledged = await setStatus(
      ctx,
      judge,
      await readRace(ctx, judge, race.id),
      "provisional",
      { acknowledgeWarnings: true },
    );
    expect(acknowledged.statusCode).toBe(200);
  });

  it("takes corrections with an audited reason once the PC has reopened the race", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const pc = await ctx.cookie("pc");
    const race = await createRace(ctx, rs);
    const a = await createEntry(ctx, rs, "71", "elite-men");
    const b = await createEntry(ctx, rs, "72", "elite-men");
    putStartList(ctx.db, race.id, [a.id, b.id]);
    startRacing(ctx.db, race.id);
    const order = [
      { entryId: a.id, position: 1 },
      { entryId: b.id, position: 2 },
    ];
    expect((await putOrder(ctx, pc, race.id, order, 0)).statusCode).toBe(200);

    const correct = (url: string, payload: object, version: number) =>
      ctx.app.inject({
        method: "PUT",
        url: `/api/v1/races/${race.id}/${url}`,
        headers: {
          cookie: pc,
          [IDEMPOTENCY_KEY_HEADER]: key(),
          [IF_MATCH_HEADER]: String(version),
        },
        payload,
      });
    const swapped = {
      entries: [
        { entryId: b.id, position: 1 },
        { entryId: a.id, position: 2 },
      ],
      reason: "Judges' sheet",
    };
    // SPEC.md 4.7 rule 4: official locks every result write; corrected does not.
    ctx.db.prepare(`UPDATE Race SET status = 'official' WHERE id = ?`).run(race.id);
    const locked = await correct("finish-order", swapped, 1);
    expect(locked.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(locked.json()).error.code).toBe("race_locked");

    ctx.db.prepare(`UPDATE Race SET status = 'corrected' WHERE id = ?`).run(race.id);
    expect((await correct("finish-order", swapped, 1)).statusCode).toBe(200);
    expect(
      (await correct("winner-time", { overallMs: 700_000, reason: "Second watch" }, 0)).statusCode,
    ).toBe(200);
    const winner = ctx.db
      .prepare(`SELECT entry_id AS id FROM RaceResult WHERE race_id = ? AND overall_place = 1`)
      .get(race.id);
    expect(winner).toEqual({ id: b.id });
    const reasons = listAuditEntries(ctx.db, { meetingId: ctx.meeting.id })
      .entries.filter((row) => row.reason !== null)
      .map((row) => [row.action, row.reason]);
    expect(reasons).toEqual(
      expect.arrayContaining([
        ["finish_order.put", "Judges' sheet"],
        ["winner_time.put", "Second watch"],
      ]),
    );
    expect(reasons).toHaveLength(2);
  });

  it("places WBC riders last, the rider withdrawn first lowest (#471)", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const jr = await ctx.cookie("judge_referee");
    const race = await createRace(ctx, rs);
    const ids: string[] = [];
    for (const n of ["81", "82", "83", "84"]) {
      ids.push((await createEntry(ctx, rs, n, "elite-men")).id);
    }
    putStartList(ctx.db, race.id, ids);
    startRacing(ctx.db, race.id);
    const [first, second, a, b] = ids as [string, string, string, string];
    const order = [
      { entryId: first, position: 1 },
      { entryId: second, position: 2 },
    ];
    expect((await putOrder(ctx, jr, race.id, order, 0)).statusCode).toBe(200);

    const setRiderStatus = async (entryId: string, status: "WBC" | null) => {
      const { version } = ctx.db
        .prepare(`SELECT version FROM StartListEntry WHERE race_id = ? AND entry_id = ?`)
        .get(race.id, entryId) as { version: number };
      const response = await ctx.app.inject({
        method: "PATCH",
        url: `/api/v1/races/${race.id}/riders/${entryId}/status`,
        headers: {
          cookie: jr,
          [IDEMPOTENCY_KEY_HEADER]: key(),
          [IF_MATCH_HEADER]: String(version),
        },
        payload: { status },
      });
      expect(response.statusCode).toBe(200);
    };
    const placed = () =>
      (
        ctx.db
          .prepare(
            `SELECT entry_id AS id FROM RaceResult
             WHERE race_id = ? AND overall_place IS NOT NULL ORDER BY overall_place`,
          )
          .all(race.id) as Array<{ id: string }>
      ).map((row) => row.id);

    await setRiderStatus(b, "WBC");
    await setRiderStatus(a, "WBC");
    expect(placed()).toEqual([first, second, a, b]);

    // Withdrawn again after a correction: now last to be withdrawn, so placed higher. Entry ids
    // do not change, so only the stored order can give both results.
    await setRiderStatus(b, null);
    await setRiderStatus(b, "WBC");
    expect(placed()).toEqual([first, second, b, a]);
  });
});
