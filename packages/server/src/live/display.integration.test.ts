import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  EntryOfficialResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  LiveDisplayResponseSchema,
  RaceResponseSchema,
  scoreRace,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { addSponsor, bumpBranding, saveBranding } from "../branding/store.js";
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
import { replaceRaceResults } from "../results/index.js";

const PUBLIC_URL = "https://tcs.example.local";
const SECRET = "live-display-secret";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function newMeeting(db: SqliteDatabase, name: string) {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return createMeeting(db, {
    name,
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
}

async function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-live-display-"));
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
  const cookieFor = async (meetingId: string, role: "pc" | "live_screen") => {
    const official = createOfficialWithRoles(db, {
      meetingId,
      personName: "Synthetic Official",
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
  return { db, app, cookieFor };
}

type TestApp = Awaited<ReturnType<typeof setup>>["app"];

async function createRace(
  app: TestApp,
  meetingId: string,
  cookie: string,
  eventNo: number,
  discipline: "points" | "scratch",
  categories: string[],
) {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/races`,
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: `race-${eventNo}` },
    payload: {
      eventNo,
      discipline,
      raceGroup: categories.length > 1 ? "Elite & U23 Men" : "Elite Men",
      categories,
      distanceValue: 10,
      distanceUnit: "km",
      ...(discipline === "points" ? { sprintIntervalLaps: 10 } : {}),
    },
  });
  expect(response.statusCode).toBe(201);
  return RaceResponseSchema.parse(response.json());
}

async function createEntry(
  app: TestApp,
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
      csaId: `CSA-SECRET-${raceNumber}`,
      events: ["points", "scratch"],
    },
  });
  expect(response.statusCode).toBe(201);
  return EntryOfficialResponseSchema.parse(response.json());
}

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

describe("GET /api/v1/live/:meetingId/display (issue #40)", () => {
  it("requires sign-in and a matching meeting", async () => {
    const { db, app, cookieFor } = await setup();
    try {
      const meeting = newMeeting(db, "Display A");
      const other = newMeeting(db, "Display B");
      const anon = await app.inject({ method: "GET", url: `/api/v1/live/${meeting.id}/display` });
      expect(anon.statusCode).toBe(401);
      ApiErrorResponseSchema.parse(anon.json());
      const foreign = await app.inject({
        method: "GET",
        url: `/api/v1/live/${other.id}/display`,
        headers: { cookie: await cookieFor(meeting.id, "live_screen") },
      });
      expect(foreign.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("carries the meeting's branding, with images a live-screen session can load (#273)", async () => {
    const { db, app, cookieFor } = await setup();
    try {
      const meeting = newMeeting(db, "Branded Meeting");
      const live = await cookieFor(meeting.id, "live_screen");
      const png = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001", "hex");
      bumpBranding(db, meeting.id, 0);
      saveBranding(db, meeting.id, {
        eventName: "Synthetic Track Cup",
        primaryColour: "#102a5c",
        accentColour: "#ffd23f",
      });
      addSponsor(db, meeting.id, "Sponsor One", { mime: "image/png", data: png });
      const get = (url: string) => app.inject({ method: "GET", url, headers: { cookie: live } });
      const body = LiveDisplayResponseSchema.parse(
        (await get(`/api/v1/live/${meeting.id}/display`)).json(),
      );
      expect(body.branding).toMatchObject({
        eventName: "Synthetic Track Cup",
        logoUrl: null,
        primaryColour: "#102a5c",
        accentColour: "#ffd23f",
        primaryTextColour: "#ffffff",
        sponsors: [{ name: "Sponsor One" }],
      });
      const image = await get(body.branding.sponsors[0]!.imageUrl);
      expect(image.statusCode).toBe(200);
      expect(image.headers["content-type"]).toBe("image/png");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("shows the racing Points table to a live-screen session, split only once provisional, without CSA ID", async () => {
    const { db, app, cookieFor } = await setup();
    try {
      const meeting = newMeeting(db, "Display Meeting");
      const pc = await cookieFor(meeting.id, "pc");
      const live = await cookieFor(meeting.id, "live_screen");
      const empty = await app.inject({
        method: "GET",
        url: `/api/v1/live/${meeting.id}/display`,
        headers: { cookie: live },
      });
      expect(LiveDisplayResponseSchema.parse(empty.json())).toMatchObject({
        meetingName: "Display Meeting",
        branding: { eventName: null, logoUrl: null, primaryColour: null, sponsors: [] },
        race: null,
        nextRaces: [],
      });

      const race = await createRace(app, meeting.id, pc, 1, "points", ["elite-men", "u23-men"]);
      await createRace(app, meeting.id, pc, 2, "scratch", ["elite-men"]);
      const e1 = await createEntry(app, meeting.id, pc, "101", "elite-men");
      const u1 = await createEntry(app, meeting.id, pc, "102", "u23-men");
      const e2 = await createEntry(app, meeting.id, pc, "103", "elite-men");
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
        startList: [e1, u1, e2].map((e, i) => ({
          entryId: e.id,
          categoryId: i === 1 ? "u23-men" : "elite-men",
          status: null,
          relToPlace: null,
          wbcSequence: null,
        })),
        sprints: [
          {
            sprintNo: 1,
            firstEntryId: u1.id,
            secondEntryId: e1.id,
            thirdEntryId: null,
            fourthEntryId: null,
          },
        ],
        lapEvents: [],
        finalLapOrder: [],
        finishOrder: [],
        lappedOrder: [],
        winnerTimeMs: null,
        records: [],
      });
      const now = new Date().toISOString();
      [e1, u1, e2].forEach((entry, index) => {
        db.prepare(
          `INSERT INTO StartListEntry (
             id, race_id, entry_id, start_position, start_side,
             status, status_note, rel_to_place, version, created_at, updated_at
           ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, 1, ?, ?)`,
        ).run(randomUUID(), race.id, entry.id, index + 1, now, now);
      });
      replaceRaceResults(db, race.id, scored.results);
      db.prepare(
        `INSERT INTO SprintResult (id, race_id, sprint_no, lap_no, first_entry_id, second_entry_id,
           version, created_at, updated_at) VALUES (?, ?, 1, 10, ?, ?, 1, ?, ?)`,
      ).run(randomUUID(), race.id, u1.id, e1.id, now, now);
      db.prepare(`UPDATE Race SET status = 'racing' WHERE id = ?`).run(race.id);

      const racing = await app.inject({
        method: "GET",
        url: `/api/v1/live/${meeting.id}/display`,
        headers: { cookie: live },
      });
      expect(racing.statusCode).toBe(200);
      expect(racing.body.toLowerCase()).not.toContain("csa");
      expect(racing.body).not.toContain(e1.id);
      const body = LiveDisplayResponseSchema.parse(racing.json());
      expect(body.race?.status).toBe("racing");
      expect(body.race?.categoryGroups).toBeNull();
      expect(body.race?.sprintNo).toBe(1);
      expect(body.race?.sprintCount).toBeGreaterThan(0);
      expect(body.race?.overall.map((r) => r.raceNumber).sort()).toEqual(["101", "102", "103"]);
      const byNumber = new Map(body.race?.overall.map((r) => [r.raceNumber, r]));
      expect(byNumber.get("102")).toMatchObject({
        name: "Rider 102",
        provinceOrClub: "Club A",
        lastSprintPoints: 5,
      });
      expect(byNumber.get("101")?.lastSprintPoints).toBe(3);
      expect(byNumber.get("103")?.lastSprintPoints).toBeNull();
      expect(body.nextRaces.map((n) => n.eventNo)).toEqual([2]);

      db.prepare(`UPDATE Race SET status = 'provisional' WHERE id = ?`).run(race.id);
      const provisional = LiveDisplayResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/live/${meeting.id}/display`,
            headers: { cookie: live },
          })
        ).json(),
      );
      expect(provisional.race?.status).toBe("provisional");
      const groups = provisional.race?.categoryGroups;
      expect(groups?.map((g) => g.categoryId)).toEqual(["elite-men"]);
      expect(JSON.stringify(provisional)).not.toContain("subClassification");

      const bad = await app.inject({
        method: "GET",
        url: `/api/v1/live/${meeting.id}/display?eventNo=abc`,
        headers: { cookie: live },
      });
      expect(bad.statusCode).toBe(400);

      const pinned = LiveDisplayResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/live/${meeting.id}/display?eventNo=2`,
            headers: { cookie: live },
          })
        ).json(),
      );
      expect(pinned.race?.eventNo).toBe(2);
      expect(pinned.race?.overall).toEqual([]);
    } finally {
      await app.close();
      db.close();
    }
  });
});
