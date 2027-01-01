import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { request, type APIRequestContext, type FullConfig } from "@playwright/test";

export const AUTH_STATE_PATH = "e2e-results/.auth/state.json";
export const SEED_PATH = "e2e-results/.auth/seed.json";

export type SeedData = {
  /** Meeting with records, entries and officials but no programme. */
  meetingId: string;
  /** Draft meeting with a programme and a rider whose stored event has no matching race. */
  programmeMeetingId: string;
  /** Login URL (with `#t=` token) for a real Race Secretary session on `meetingId`. */
  officialLoginUrl: string;
  /** Points Race (Elite Women) in racing status, used by the entry and live screen specs. */
  pointsRaceId: string;
  /** Scratch Race (Junior Women) in racing status, used by the finish-order spec (#34). */
  scratchRaceId: string;
};

const ADMIN_PASSWORD = "e2e-only-admin-password";

function futureDate(daysFromNow: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

async function expectOk(response: Awaited<ReturnType<APIRequestContext["get"]>>, what: string) {
  if (!response.ok()) {
    throw new Error(`Seed step "${what}" failed: ${response.status()} ${await response.text()}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

function csv(blockTitle: string, rows: string[][]): string {
  return [[blockTitle], ["Category", "Time", "Competitor", "Province", "Location", "Date"], ...rows]
    .map((row) => row.join(","))
    .join("\n");
}

let keyCounter = 0;
function key(): string {
  keyCounter += 1;
  return `e2e-seed-${keyCounter}`;
}

/** Seed synthetic demo data through the public API (no real rider data). */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) {
    throw new Error("baseURL is required");
  }
  const api = await request.newContext({ baseURL });

  await expectOk(
    await api.post("/api/v1/admin/login", {
      data: { password: ADMIN_PASSWORD, deviceLabel: "e2e" },
    }),
    "admin login",
  );

  const meeting = await expectOk(
    await api.post("/api/v1/meetings", {
      data: {
        name: "E2E Demo Meeting",
        startDate: futureDate(30),
        endDate: futureDate(31),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      },
    }),
    "create meeting",
  );
  const meetingId = String(meeting.id);

  // Created before switching to the demo role (creating meetings is a System Admin action).
  const programmeMeeting = await expectOk(
    await api.post("/api/v1/meetings", {
      data: {
        name: "E2E Programme Meeting",
        startDate: futureDate(40),
        endDate: futureDate(41),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      },
    }),
    "create programme meeting",
  );

  // Demo mode: act as Race Secretary for the rest of the seed and the browser run.
  await expectOk(
    await api.post("/api/v1/admin/demo/switch-role", { data: { role: "race_secretary" } }),
    "switch demo role",
  );

  // Import only the U/13 men's band so the default Elite mapping is "not in imported records".
  const menCsv = csv("Men's 1500m (Rolling Start)", [
    ["U/13", "1:33.44", "Youth A. Sample", "WC", "Velodrome A", "2020-01-15"],
  ]);
  await expectOk(
    await api.post(`/api/v1/meetings/${meetingId}/records/import`, {
      headers: { "Idempotency-Key": key() },
      data: {
        fileName: "synthetic-men.csv",
        fileBase64: Buffer.from(menCsv, "utf8").toString("base64"),
        scope: "national",
        sheetGender: "M",
      },
    }),
    "import records",
  );

  await expectOk(
    await api.post(`/api/v1/meetings/${meetingId}/entries`, {
      headers: { "Idempotency-Key": key() },
      data: {
        raceNumber: "1",
        firstName: "Sam",
        lastName: "Sample",
        gender: "M",
        categoryId: "elite-men",
        events: ["scratch"],
      },
    }),
    "create entry",
  );

  await expectOk(
    await api.post(`/api/v1/meetings/${meetingId}/officials`, {
      headers: { "Idempotency-Key": key() },
      data: { personName: "Synthetic Secretary", roles: ["race_secretary"] },
    }),
    "create official",
  );

  // Issue QR tokens for every official so the printable sheet shows Copy link actions.
  const officials = await expectOk(
    await api.get(`/api/v1/meetings/${meetingId}/officials`),
    "list officials",
  );
  let officialLoginUrl = "";
  for (const official of officials.officials as { officialId?: string; id?: string }[]) {
    const officialId = official.officialId ?? official.id;
    const issued = await expectOk(
      await api.post(`/api/v1/meetings/${meetingId}/tokens/generate`, {
        headers: { "Idempotency-Key": key() },
        data: { officialId },
      }),
      "generate token",
    );
    officialLoginUrl = String(issued.loginUrl);
  }

  // Second draft meeting with a programme (track 250 m):
  //  event 1 Points Race, Elite Men, 10 km          -> "10 km · 40 laps"
  //  event 2 1500m, Elite Men, entered in laps      -> "6 laps"
  //  event 3 1500m, Junior Men, ridden 1480 m       -> "1500 m · 6 laps" + ridden-distance note
  // No Scratch race and no Elite Women race, so the rider form shows its programme hints.
  const programmeMeetingId = String(programmeMeeting.id);
  const races = [
    {
      eventNo: 1,
      discipline: "points",
      raceGroup: "Elite Men Points",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
    },
    {
      eventNo: 2,
      discipline: "1500m",
      raceGroup: "Elite Men 1500m",
      categories: ["elite-men"],
      distanceValue: 6,
      distanceUnit: "laps",
    },
    {
      eventNo: 3,
      discipline: "1500m",
      raceGroup: "Junior Men 1500m",
      categories: ["junior-men"],
      distanceValue: 1500,
      distanceUnit: "m",
      riddenDistanceM: 1480,
    },
  ];
  for (const race of races) {
    await expectOk(
      await api.post(`/api/v1/meetings/${programmeMeetingId}/races`, {
        headers: { "Idempotency-Key": key() },
        data: race,
      }),
      `create race ${race.eventNo}`,
    );
  }
  // Scratch has no race in the programme, so editing this rider marks it "(no matching race ...)".
  await expectOk(
    await api.post(`/api/v1/meetings/${programmeMeetingId}/entries`, {
      headers: { "Idempotency-Key": key() },
      data: {
        raceNumber: "7",
        firstName: "Pat",
        lastName: "Pace",
        gender: "M",
        categoryId: "elite-men",
        events: ["points", "scratch"],
      },
    }),
    "create programme entry",
  );

  // Points Race with a closed start list, moved to racing, for the entry screens (#33).
  // Kept in Elite Women so the Elite Men add-rider form (#324) is not locked by a racing
  // programme; the live screen specs see this race as the current one.
  const riderNumbers = ["11", "12", "13", "14", "15"];
  for (const raceNumber of riderNumbers) {
    await expectOk(
      await api.post(`/api/v1/meetings/${meetingId}/entries`, {
        headers: { "Idempotency-Key": key() },
        data: {
          raceNumber,
          firstName: `Pointsrider${raceNumber}`,
          lastName: "Sample",
          gender: "W",
          categoryId: "elite-women",
          events: ["points"],
        },
      }),
      `create points entry ${raceNumber}`,
    );
  }
  const race = await expectOk(
    await api.post(`/api/v1/meetings/${meetingId}/races`, {
      headers: { "Idempotency-Key": key() },
      data: {
        eventNo: 1,
        day: 1,
        discipline: "points",
        raceGroup: "Elite Women Points",
        categories: ["elite-women"],
        distanceValue: 10,
        distanceUnit: "km",
        sprintIntervalLaps: 10,
      },
    }),
    "create points race",
  );
  const pointsRaceId = String(race.id);
  const startList = await expectOk(
    await api.put(`/api/v1/races/${pointsRaceId}/start-list`, {
      headers: { "Idempotency-Key": key() },
      data: { entries: [], seed: true, version: Number(race.version) },
    }),
    "seed start list",
  );
  void startList;
  const closed = await expectOk(
    await api.post(`/api/v1/races/${pointsRaceId}/start-list/close`, {
      headers: { "Idempotency-Key": key() },
      data: {
        version: Number((await (await api.get(`/api/v1/races/${pointsRaceId}`)).json()).version),
      },
    }),
    "close start list",
  );

  // Scratch Race with a closed start list, moved to racing, for the finish-order screen (#34).
  // Junior Women and a high event number keep it away from the live screen's current race
  // (lowest racing event number) and from the Elite Men add-rider form.
  for (const raceNumber of ["31", "32", "33", "34"]) {
    await expectOk(
      await api.post(`/api/v1/meetings/${meetingId}/entries`, {
        headers: { "Idempotency-Key": key() },
        data: {
          raceNumber,
          firstName: `Scratchrider${raceNumber}`,
          lastName: "Sample",
          gender: "W",
          categoryId: "junior-women",
          events: ["scratch"],
        },
      }),
      `create scratch entry ${raceNumber}`,
    );
  }
  const scratchRace = await expectOk(
    await api.post(`/api/v1/meetings/${meetingId}/races`, {
      headers: { "Idempotency-Key": key() },
      data: {
        eventNo: 50,
        day: 1,
        discipline: "scratch",
        raceGroup: "Junior Women Scratch",
        categories: ["junior-women"],
        distanceValue: 10,
        distanceUnit: "km",
      },
    }),
    "create scratch race",
  );
  const scratchRaceId = String(scratchRace.id);
  await expectOk(
    await api.put(`/api/v1/races/${scratchRaceId}/start-list`, {
      headers: { "Idempotency-Key": key() },
      data: { entries: [], seed: true, version: Number(scratchRace.version) },
    }),
    "seed scratch start list",
  );
  const scratchClosed = await expectOk(
    await api.post(`/api/v1/races/${scratchRaceId}/start-list/close`, {
      headers: { "Idempotency-Key": key() },
      data: {
        version: Number((await (await api.get(`/api/v1/races/${scratchRaceId}`)).json()).version),
      },
    }),
    "close scratch start list",
  );
  // Race Secretary cannot start a race (SPEC.md 5.6); act as Judge for these steps.
  await expectOk(
    await api.post("/api/v1/admin/demo/switch-role", { data: { role: "judge" } }),
    "switch demo role to judge",
  );
  await expectOk(
    await api.patch(`/api/v1/races/${pointsRaceId}/status`, {
      headers: { "Idempotency-Key": key() },
      data: { status: "racing", version: Number(closed.version) },
    }),
    "start race",
  );
  await expectOk(
    await api.patch(`/api/v1/races/${scratchRaceId}/status`, {
      headers: { "Idempotency-Key": key() },
      data: { status: "racing", version: Number(scratchClosed.version) },
    }),
    "start scratch race",
  );
  await expectOk(
    await api.post("/api/v1/admin/demo/switch-role", { data: { role: "race_secretary" } }),
    "switch demo role back",
  );

  mkdirSync(path.dirname(AUTH_STATE_PATH), { recursive: true });
  await api.storageState({ path: AUTH_STATE_PATH });
  writeFileSync(
    SEED_PATH,
    JSON.stringify({
      meetingId,
      programmeMeetingId,
      officialLoginUrl,
      pointsRaceId,
      scratchRaceId,
    } satisfies SeedData),
  );
  await api.dispose();
}
