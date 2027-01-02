import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  EntryOfficialResponseSchema,
  RaceResultsResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  RaceResponseSchema,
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
import { LiveHub } from "../live/index.js";

const PUBLIC_URL = "https://tcs.example.local";
const SECRET = "record-check-secret";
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

async function setup(options: { liveHub?: LiveHub } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-record-check-"));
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
    ...options,
  });
  const meeting = createMeeting(db, {
    name: "Record Check Meeting",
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

const NATIONAL_MS = 110_000;

function addRecord(
  ctx: Ctx,
  r: {
    scope: "national" | "provincial";
    province?: string;
    recordCategory: string;
    timeMs: number;
  },
): void {
  const now = new Date().toISOString();
  ctx.db
    .prepare(
      `INSERT INTO Record (id, meeting_id, scope, province, gender, record_category, discipline,
                           time_ms, source_file, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'M', ?, '1500m', ?, 'synthetic.csv', ?, ?)`,
    )
    .run(
      `rec-${(counter += 1)}`,
      ctx.meeting.id,
      r.scope,
      r.province ?? null,
      r.recordCategory,
      r.timeMs,
      now,
      now,
    );
}

async function results(ctx: Ctx, cookie: string, raceId: string) {
  const response = await ctx.app.inject({
    method: "GET",
    url: `/api/v1/races/${raceId}/results`,
    headers: { cookie },
  });
  expect(response.statusCode).toBe(200);
  return RaceResultsResponseSchema.parse(response.json());
}

/** A racing 1500m with four riders on the start list, finishing order 1..4 entered. */
async function racing1500(ctx: Ctx, overrides: Record<string, unknown> = {}, province = "Club A") {
  const rs = await ctx.cookie("race_secretary");
  const judge = await ctx.cookie("judge");
  const race = await createRace(ctx, rs, {
    discipline: "1500m",
    distanceValue: 1500,
    distanceUnit: "m",
    ...overrides,
  });
  const riders = [];
  for (const n of ["31", "32", "33", "34"]) {
    const entry = await createEntry(ctx, rs, n, "elite-men");
    ctx.db.prepare(`UPDATE Entry SET province_or_club = ? WHERE id = ?`).run(province, entry.id);
    riders.push(entry);
  }
  putStartList(
    ctx.db,
    race.id,
    riders.map((r) => r.id),
  );
  startRacing(ctx.db, race.id);
  return { rs, judge, race, riders };
}

async function enterFinish(
  ctx: Ctx,
  cookie: string,
  raceId: string,
  riders: Array<{ id: string }>,
  positions: number[] = [1, 2, 3, 4],
) {
  const response = await putOrder(
    ctx,
    cookie,
    raceId,
    riders.map((r, i) => ({ entryId: r.id, position: positions[i]! })),
    0,
  );
  expect(response.statusCode).toBe(200);
}

describe("1500m record check wired into results (issue #37)", () => {
  it("flags broken, equalled and none, and bumps results_version once per write", async () => {
    const ctx = await setup();
    addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    const { rs, judge, race, riders } = await racing1500(ctx);
    await enterFinish(ctx, judge, race.id, riders);
    const afterOrder = await results(ctx, rs, race.id);
    expect(afterOrder.overall.every((r) => r.recordFlag === "none")).toBe(true);

    const versionBefore = afterOrder.resultsVersion;
    expect((await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 1 }, 0)).statusCode).toBe(
      200,
    );
    let body = await results(ctx, rs, race.id);
    expect(body.resultsVersion).toBe(versionBefore + 1);
    const winner = body.overall.find((r) => r.overallPlace === 1)!;
    expect(winner).toMatchObject({
      recordFlag: "national_broken",
      recordSignedOff: false,
      winnerTimeMs: NATIONAL_MS - 1,
    });
    expect(body.overall.filter((r) => r.recordFlag !== "none")).toHaveLength(1);
    expect(body.recordCheck).toMatchObject({ pendingSignOff: true });

    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS }, 1);
    body = await results(ctx, rs, race.id);
    expect(body.overall.find((r) => r.overallPlace === 1)!.recordFlag).toBe("national_equalled");

    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS + 1 }, 2);
    body = await results(ctx, rs, race.id);
    expect(body.overall.every((r) => r.recordFlag === "none")).toBe(true);
    expect(body.recordCheck.pendingSignOff).toBe(false);
  });

  it("gives both riders the time and flag in a draw for first", async () => {
    const ctx = await setup();
    addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    const { rs, judge, race, riders } = await racing1500(ctx);
    await enterFinish(ctx, judge, race.id, riders, [1, 1, 3, 4]);
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 500 }, 0);
    const body = await results(ctx, rs, race.id);
    const firsts = body.overall.filter((r) => r.overallPlace === 1);
    expect(firsts).toHaveLength(2);
    for (const row of firsts) {
      expect(row).toMatchObject({ recordFlag: "national_broken", winnerTimeMs: NATIONAL_MS - 500 });
    }
    expect(body.overall.filter((r) => r.recordFlag !== "none")).toHaveLength(2);
  });

  it("uses the provincial record of the rider's province at a national meeting", async () => {
    const ctx = await setup();
    addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    addRecord(ctx, {
      scope: "provincial",
      province: "WP",
      recordCategory: "Elite",
      timeMs: NATIONAL_MS + 2000,
    });
    const { rs, judge, race, riders } = await racing1500(ctx, {}, "WP");
    await enterFinish(ctx, judge, race.id, riders);

    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS + 1000 }, 0);
    let body = await results(ctx, rs, race.id);
    expect(body.overall.find((r) => r.overallPlace === 1)!.recordFlag).toBe("provincial_broken");

    // Beats both: the national flag is stored and shown.
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 1000 }, 1);
    body = await results(ctx, rs, race.id);
    expect(body.overall.find((r) => r.overallPlace === 1)!.recordFlag).toBe("national_broken");
  });

  it("locks the province of a rider in an official 1500m until the PC reopens it", async () => {
    const ctx = await setup();
    addRecord(ctx, {
      scope: "provincial",
      province: "GP",
      recordCategory: "Elite",
      timeMs: NATIONAL_MS,
    });
    const { rs, judge, race, riders } = await racing1500(ctx, {}, "GP");
    await enterFinish(ctx, judge, race.id, riders);
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 1 }, 0);
    const patch = (payload: Record<string, string>) => {
      const { v } = ctx.db
        .prepare(`SELECT version AS v FROM Entry WHERE id = ?`)
        .get(riders[0]!.id) as { v: number };
      return ctx.app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${ctx.meeting.id}/entries/${riders[0]!.id}`,
        headers: { cookie: rs, [IDEMPOTENCY_KEY_HEADER]: key(), [IF_MATCH_HEADER]: String(v) },
        payload,
      });
    };
    const before = await results(ctx, rs, race.id);
    expect(before.overall[0]!.recordFlag).toBe("provincial_broken");

    ctx.db.prepare(`UPDATE Race SET status = 'official' WHERE id = ?`).run(race.id);
    const locked = await patch({ provinceOrClub: "WC" });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error).toMatchObject({
      code: "race_locked",
      message: expect.stringContaining("before the province or club can change") as string,
    });
    expect(await results(ctx, rs, race.id)).toEqual(before);
    // A name correction does not touch the result, so it stays open.
    expect((await patch({ firstName: "Corrected" })).statusCode).toBe(200);

    // Reopened: the change works the race out again, so it needs a reason (#504).
    ctx.db.prepare(`UPDATE Race SET status = 'corrected' WHERE id = ?`).run(race.id);
    const noReason = await patch({ provinceOrClub: "WC" });
    expect(noReason.statusCode).toBe(400);
    expect(noReason.json().error.code).toBe("correction_reason_required");
    expect(await results(ctx, rs, race.id)).toMatchObject({
      resultsVersion: before.resultsVersion,
    });
    const reason = "Wrong province on the entry";
    expect((await patch({ provinceOrClub: "WC", reason })).statusCode).toBe(200);
    const audit = ctx.db
      .prepare(
        `SELECT reason FROM AuditLog WHERE action = 'entry.correct' ORDER BY id DESC LIMIT 1`,
      )
      .get() as { reason: string | null };
    expect(audit.reason).toBe(reason);
    expect((await results(ctx, rs, race.id)).overall[0]!.recordFlag).toBe("none");
  });

  it("ignores a provincial record for another province", async () => {
    const ctx = await setup();
    addRecord(ctx, {
      scope: "provincial",
      province: "KZN",
      recordCategory: "Elite",
      timeMs: NATIONAL_MS,
    });
    const { rs, judge, race, riders } = await racing1500(ctx, {}, "WP");
    await enterFinish(ctx, judge, race.id, riders);
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 1000 }, 0);
    const body = await results(ctx, rs, race.id);
    expect(body.overall.every((r) => r.recordFlag === "none")).toBe(true);
  });

  it("matches the province whatever its case or spacing, and never a club name (#423)", async () => {
    for (const [provinceOrClub, flag] of [
      ["  province  a ", "provincial_broken"],
      ["Club A", "none"],
      ["Province A Wheelers", "none"],
      ["", "none"],
    ] as const) {
      const ctx = await setup();
      addRecord(ctx, {
        scope: "provincial",
        province: "Province A",
        recordCategory: "Elite",
        timeMs: NATIONAL_MS,
      });
      const { rs, judge, race, riders } = await racing1500(ctx, {}, provinceOrClub);
      await enterFinish(ctx, judge, race.id, riders);
      await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 1000 }, 0);
      const body = await results(ctx, rs, race.id);
      expect(body.overall.find((r) => r.overallPlace === 1)!.recordFlag, provinceOrClub).toBe(flag);
      // Officials see when the provincial check was skipped (#524).
      expect(body.recordCheck.message).toBeNull();
      expect(body.recordCheck.provincialMessage).toBe(
        flag !== "none"
          ? undefined
          : provinceOrClub === ""
            ? "Provincial record not checked: no province on this rider's entry."
            : `Provincial record not checked: no province on this rider's entry (it says "${provinceOrClub}").`,
      );
    }
  });

  it("keeps the skipped-province note from the live screen's results read (#574)", async () => {
    const ctx = await setup();
    addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    addRecord(ctx, {
      scope: "provincial",
      province: "Province A",
      recordCategory: "Elite",
      timeMs: NATIONAL_MS,
    });
    const { rs, judge, race, riders } = await racing1500(ctx, {}, "Club A");
    await enterFinish(ctx, judge, race.id, riders);
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS + 1000 }, 0);

    const officials = await results(ctx, rs, race.id);
    expect(officials.recordCheck.provincialMessage).toContain("Provincial record not checked");
    for (const role of ["judge", "judge_referee", "pc"] as const) {
      expect(await results(ctx, await ctx.cookie(role), race.id), role).toEqual(officials);
    }

    const live = await ctx.app.inject({
      url: `/api/v1/races/${race.id}/results`,
      headers: { cookie: await ctx.cookie("live_screen") },
    });
    expect(live.statusCode).toBe(200);
    expect(live.body).not.toContain("provincialMessage");
    expect(live.json()).toEqual({
      ...officials,
      recordCheck: { ...officials.recordCheck, provincialMessage: undefined },
    });
  });

  it("says nothing about the province when no provincial check was missed (#524)", async () => {
    const provincial = {
      scope: "provincial",
      province: "Province A",
      timeMs: NATIONAL_MS,
    } as const;
    for (const [what, records, timeMs] of [
      ["no provincial records", [], NATIONAL_MS + 1000],
      ["only another category", [{ ...provincial, recordCategory: "U17" }], NATIONAL_MS + 1000],
      [
        "a national record anyway",
        [{ ...provincial, recordCategory: "Elite" }],
        NATIONAL_MS - 1000,
      ],
    ] as const) {
      const ctx = await setup();
      addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
      for (const record of records) addRecord(ctx, record);
      const { rs, judge, race, riders } = await racing1500(ctx, {}, "Club A");
      await enterFinish(ctx, judge, race.id, riders);
      expect((await results(ctx, rs, race.id)).recordCheck.provincialMessage, what).toBeUndefined();
      await putTime(ctx, rs, race.id, { overallMs: timeMs }, 0);
      expect((await results(ctx, rs, race.id)).recordCheck.provincialMessage, what).toBeUndefined();
    }
  });

  it("follows the meeting's category to record-category mapping", async () => {
    const ctx = await setup();
    addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    addRecord(ctx, { scope: "national", recordCategory: "Masters", timeMs: NATIONAL_MS - 5000 });
    const { rs, judge, race, riders } = await racing1500(ctx);
    await enterFinish(ctx, judge, race.id, riders);
    const now = new Date().toISOString();
    const save = (recordCategory: string | null) =>
      ctx.db
        .prepare(
          `INSERT INTO MeetingCategoryRecordMapping
             (meeting_id, category_id, record_category, version, created_at, updated_at)
           VALUES (?, 'elite-men', ?, 1, ?, ?)
           ON CONFLICT(meeting_id, category_id) DO UPDATE SET record_category = excluded.record_category`,
        )
        .run(ctx.meeting.id, recordCategory, now, now);

    // Mapped to Masters: the Elite record no longer applies and Masters is faster.
    save("Masters");
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 1000 }, 0);
    let body = await results(ctx, rs, race.id);
    expect(body.overall.every((r) => r.recordFlag === "none")).toBe(true);

    // An empty saved mapping means no record category, so never flagged.
    save(null);
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 9000 }, 1);
    body = await results(ctx, rs, race.id);
    expect(body.overall.every((r) => r.recordFlag === "none")).toBe(true);

    save("Masters");
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 9000 }, 2);
    body = await results(ctx, rs, race.id);
    expect(body.overall.find((r) => r.overallPlace === 1)!.recordFlag).toBe("national_broken");
  });

  it("never blocks a race when no records are loaded", async () => {
    const ctx = await setup();
    const { rs, judge, race, riders } = await racing1500(ctx);
    await enterFinish(ctx, judge, race.id, riders);
    expect((await putTime(ctx, rs, race.id, { overallMs: 90_000 }, 0)).statusCode).toBe(200);
    const body = await results(ctx, rs, race.id);
    expect(body.overall.every((r) => r.recordFlag === "none")).toBe(true);
    expect(body.overall.find((r) => r.overallPlace === 1)!.winnerTimeMs).toBe(90_000);
  });

  it("does not flag a combined race or a short distance, and says why", async () => {
    const ctx = await setup();
    addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    const combined = await racing1500(ctx, { categories: ["elite-men", "u23-men"] });
    await enterFinish(ctx, combined.judge, combined.race.id, combined.riders);
    await putTime(ctx, combined.rs, combined.race.id, { overallMs: NATIONAL_MS - 1000 }, 0);
    const c = await results(ctx, combined.rs, combined.race.id);
    expect(c.overall.every((r) => r.recordFlag === "none")).toBe(true);
    expect(c.recordCheck.message).toBe("Not checked against records: combined race");

    const ctx2 = await setup();
    addRecord(ctx2, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    const short = await racing1500(ctx2, { distanceValue: 1250, distanceUnit: "m" });
    await enterFinish(ctx2, short.judge, short.race.id, short.riders);
    await putTime(ctx2, short.rs, short.race.id, { overallMs: NATIONAL_MS - 1000 }, 0);
    const s = await results(ctx2, short.rs, short.race.id);
    expect(s.overall.every((r) => r.recordFlag === "none")).toBe(true);
    expect(s.recordCheck.message).toBe("Not checked against records: distance ridden 1250 m");
  });

  it("keeps a confirmation only while the time and flag are unchanged", async () => {
    const ctx = await setup();
    addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    const { rs, judge, race, riders } = await racing1500(ctx);
    await enterFinish(ctx, judge, race.id, riders);
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 1000 }, 0);
    ctx.db.prepare(`UPDATE RaceResult SET record_signed_off = 1 WHERE race_id = ?`).run(race.id);

    // Re-entering the same finishing order keeps the confirmation.
    await putOrder(
      ctx,
      judge,
      race.id,
      riders.map((r, i) => ({ entryId: r.id, position: i + 1 })),
      1,
    );
    let body = await results(ctx, rs, race.id);
    expect(body.overall.find((r) => r.overallPlace === 1)!.recordSignedOff).toBe(true);

    // A different time clears it.
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 2000 }, 1);
    body = await results(ctx, rs, race.id);
    const winner = body.overall.find((r) => r.overallPlace === 1)!;
    expect(winner.recordFlag).toBe("national_broken");
    expect(winner.recordSignedOff).toBe(false);
  });

  it("rescores when a rider status changes", async () => {
    const ctx = await setup();
    addRecord(ctx, { scope: "national", recordCategory: "Elite", timeMs: NATIONAL_MS });
    const { rs, judge, race, riders } = await racing1500(ctx);
    await enterFinish(ctx, judge, race.id, riders);
    await putTime(ctx, rs, race.id, { overallMs: NATIONAL_MS - 1000 }, 0);
    const before = await results(ctx, rs, race.id);
    const response = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/races/${race.id}/riders/${riders[3]!.id}/status`,
      headers: {
        cookie: await ctx.cookie("pc"),
        [IDEMPOTENCY_KEY_HEADER]: key(),
        [IF_MATCH_HEADER]: "0",
      },
      payload: { status: "DNF", version: 0 },
    });
    expect(response.statusCode).toBe(200);
    const after = await results(ctx, rs, race.id);
    expect(after.resultsVersion).toBe(before.resultsVersion + 1);
    expect(after.overall.find((r) => r.entryId === riders[3]!.id)!.status).toBe("DNF");
  });

  it("rescores stored results when records are imported or the mapping is saved (#470)", async () => {
    const liveHub = new LiveHub();
    const ctx = await setup({ liveHub });
    const { rs, judge, race, riders } = await racing1500(ctx);
    await enterFinish(ctx, judge, race.id, riders);
    expect((await putTime(ctx, judge, race.id, { overallMs: 109_800 }, 0)).statusCode).toBe(200);
    const flag = async () => (await results(ctx, judge, race.id)).overall[0]?.recordFlag;
    expect(await flag()).toBe("none");

    const importRecords = async (time: string) => {
      const csv = [
        "Men's 1500m (Rolling Start)",
        "Category,Time,Competitor,Province,Location,Date",
        `Elite,${time},Synthetic Holder,WC,Velodrome A,2020-01-15`,
        "U/17,1:30.00,Synthetic Holder,WC,Velodrome A,2020-01-15",
      ].join("\n");
      const response = await ctx.app.inject({
        method: "POST",
        url: `/api/v1/meetings/${ctx.meeting.id}/records/import`,
        headers: { cookie: rs, [IDEMPOTENCY_KEY_HEADER]: key() },
        payload: {
          fileName: "synthetic.csv",
          fileBase64: Buffer.from(csv, "utf8").toString("base64"),
          scope: "national",
          sheetGender: "M",
        },
      });
      expect(response.statusCode).toBe(200);
    };
    const saveMapping = async (recordCategory: string) => {
      const url = `/api/v1/meetings/${ctx.meeting.id}/records/mapping`;
      const current = (
        await ctx.app.inject({ method: "GET", url, headers: { cookie: rs } })
      ).json() as { version: number };
      const response = await ctx.app.inject({
        method: "PUT",
        url,
        headers: { cookie: rs, [IDEMPOTENCY_KEY_HEADER]: key() },
        payload: {
          mappings: [{ categoryId: "elite-men", recordCategory }],
          version: current.version,
        },
      });
      expect(response.statusCode).toBe(200);
    };

    const before = (await results(ctx, judge, race.id)).resultsVersion;
    // Records that change no flag leave the version alone, so nobody re-checks for nothing (#484).
    await importRecords("1:40.00");
    expect((await results(ctx, judge, race.id)).resultsVersion).toBe(before);

    const seen: string[] = [];
    const unsubscribe = liveHub.subscribe({
      meetingId: ctx.meeting.id,
      sessionId: "s",
      tokenId: null,
      send: (event) => seen.push(event.type),
      close: () => undefined,
    });
    await importRecords("1:50.00");
    expect(await flag()).toBe("national_broken");
    // The new flag waits for sign-off, so officials are told like for any other write (#484).
    await expect.poll(() => seen).toEqual(["results.updated", "record.flagged"]);
    unsubscribe();
    expect((await results(ctx, judge, race.id)).resultsVersion).toBe(before + 1);

    await saveMapping("U17");
    expect(await flag()).toBe("none");
    await saveMapping("Elite");
    expect(await flag()).toBe("national_broken");

    // A confirmation survives while the time and flag it confirmed are the same...
    ctx.db.prepare(`UPDATE RaceResult SET record_signed_off = 1 WHERE race_id = ?`).run(race.id);
    await importRecords("1:50.10");
    expect((await results(ctx, judge, race.id)).overall[0]?.recordSignedOff).toBe(true);
    // ...and is dropped when the new record changes the flag.
    await importRecords("1:49.80");
    expect(await flag()).toBe("national_equalled");
    expect((await results(ctx, judge, race.id)).overall[0]?.recordSignedOff).toBe(false);

    // Provisional and corrected results follow a records change too (#492).
    for (const [status, time, expected] of [
      ["provisional", "1:50.00", "national_broken"],
      ["corrected", "1:49.80", "national_equalled"],
    ] as const) {
      ctx.db.prepare(`UPDATE Race SET status = ? WHERE id = ?`).run(status, race.id);
      const version = (await results(ctx, judge, race.id)).resultsVersion;
      await importRecords(time);
      expect(await flag()).toBe(expected);
      expect((await results(ctx, judge, race.id)).resultsVersion).toBe(version + 1);
    }

    // Official and cancelled results never change.
    for (const status of ["official", "cancelled"]) {
      ctx.db.prepare(`UPDATE Race SET status = ? WHERE id = ?`).run(status, race.id);
      const version = (await results(ctx, judge, race.id)).resultsVersion;
      await importRecords("1:40.00");
      expect(await flag()).toBe("national_equalled");
      expect((await results(ctx, judge, race.id)).resultsVersion).toBe(version);
    }

    // Reopening picks up the records imported while the race was official (#511).
    const pc = await ctx.cookie("pc");
    const reopen = () =>
      ctx.app.inject({
        method: "POST",
        url: `/api/v1/races/${race.id}/reopen`,
        headers: { cookie: pc, [IDEMPOTENCY_KEY_HEADER]: key() },
        payload: { reason: "Records were imported after sign-off" },
      });
    ctx.db.prepare(`UPDATE Race SET status = 'official' WHERE id = ?`).run(race.id);
    const official = (await results(ctx, judge, race.id)).resultsVersion;
    expect((await reopen()).statusCode).toBe(200);
    expect(await flag()).toBe("none");
    expect((await results(ctx, judge, race.id)).resultsVersion).toBe(official + 1);
    const audit = ctx.db
      .prepare(`SELECT before, after FROM AuditLog WHERE action = 'race.reopen'`)
      .get() as { before: string; after: string };
    expect(JSON.parse(audit.before)).toEqual({ status: "official", resultsVersion: official });
    expect(JSON.parse(audit.after)).toEqual({ status: "corrected", resultsVersion: official + 1 });

    // Nothing changed since: reopening again keeps the version.
    ctx.db.prepare(`UPDATE Race SET status = 'official' WHERE id = ?`).run(race.id);
    expect((await reopen()).statusCode).toBe(200);
    expect((await results(ctx, judge, race.id)).resultsVersion).toBe(official + 1);
  });

  it("reopening a Scratch race splits it by the riders' current categories (#511)", async () => {
    const ctx = await setup();
    const rs = await ctx.cookie("race_secretary");
    const judge = await ctx.cookie("judge");
    const race = await createRace(ctx, rs, { categories: ["elite-men", "u23-men"] });
    const riders = [];
    for (const n of ["41", "42", "43"]) riders.push(await createEntry(ctx, rs, n, "elite-men"));
    putStartList(
      ctx.db,
      race.id,
      riders.map((r) => r.id),
    );
    startRacing(ctx.db, race.id);
    await enterFinish(ctx, judge, race.id, riders, [1, 2, 3]);
    const u23Place = async () =>
      (await results(ctx, rs, race.id)).overall.find((r) => r.entryId === riders[1]!.id)!
        .subClassificationPlace;
    expect(await u23Place()).toBeNull();

    // As it could happen before #506: the category moved while the race was official.
    ctx.db.prepare(`UPDATE Race SET status = 'official' WHERE id = ?`).run(race.id);
    ctx.db.prepare(`UPDATE Entry SET category_id = 'u23-men' WHERE id = ?`).run(riders[1]!.id);
    const version = (await results(ctx, rs, race.id)).resultsVersion;
    const response = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/races/${race.id}/reopen`,
      headers: { cookie: await ctx.cookie("pc"), [IDEMPOTENCY_KEY_HEADER]: key() },
      payload: { reason: "Old category split" },
    });
    expect(response.statusCode).toBe(200);
    expect(await u23Place()).toBe(1);
    expect((await results(ctx, rs, race.id)).resultsVersion).toBe(version + 1);
  });
});
