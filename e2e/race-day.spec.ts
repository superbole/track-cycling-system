import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { checkPage, trackConsoleErrors } from "./checks";
import { idempotencyKey } from "./helpers";

/**
 * A whole race day across the roles (issue #45): the System Admin sets up the meeting, and the
 * officials, each signed in with their own QR code, take one race per discipline from entries to
 * official. The Points Race is SPEC.md 8.6 example 1 and the Scratch Race is example 4.
 *
 * It uses no demo mode and no seeded data, so it also runs against a staging server
 * (scripts/staging-tests.sh, issue #47). Synthetic riders only.
 */
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "e2e-only-admin-password";

const ROLES = ["race_secretary", "judge", "judge_referee", "pc", "live_screen"] as const;
type Role = (typeof ROLES)[number];
type Json = Record<string, unknown>;
type ResultRow = {
  raceNumber: string;
  overallPlace: number | null;
  categoryPlace: number | null;
  subClassificationPlace: number | null;
  totalPoints: number | null;
  recordFlag: string;
  recordSignedOff: boolean;
  status: string | null;
};
type Results = {
  resultsVersion: number;
  recordCheck: { status: string; message: string | null };
  overall: ResultRow[];
  categories: {
    categoryId: string;
    results: ResultRow[];
    subClassifications: { categoryId: string; results: ResultRow[] }[];
  }[];
};

/** Shared by the tests below, which run in order and stop at the first failure. */
let meetingId = "";
const pages = {} as Record<Role, Page>;
/** A second judge, signed in with a single-use slot code, so every write is signed (#544). */
let slotJudge: Page;
const entryIds = new Map<string, string>();
const races = { points: "", scratch: "", m1500: "" };

const entry = (raceNumber: string) => {
  const id = entryIds.get(raceNumber);
  if (!id) throw new Error(`No entry for rider ${raceNumber}`);
  return id;
};
const api = (role: Role): APIRequestContext => pages[role].request;

async function send(
  request: APIRequestContext,
  method: "get" | "post" | "put" | "patch",
  url: string,
  data?: object,
) {
  const response = await request[method](`/api/v1${url}`, {
    headers: { "Idempotency-Key": idempotencyKey() },
    ...(data ? { data } : {}),
  });
  const body = (await response.json().catch(() => ({}))) as Json & { error?: { code: string } };
  return { status: response.status(), body };
}

async function ok(...args: Parameters<typeof send>): Promise<Json> {
  const { status, body } = await send(...args);
  expect(status, `${args[1]} ${args[2]}: ${JSON.stringify(body).slice(0, 300)}`).toBeLessThan(300);
  return body;
}

async function refused(status: number, code: string | null, ...args: Parameters<typeof send>) {
  const result = await send(...args);
  expect(result.status, `${args[1]} ${args[2]}: ${JSON.stringify(result.body).slice(0, 300)}`).toBe(
    status,
  );
  if (code) expect(result.body.error?.code).toBe(code);
  return result.body;
}

async function setStatus(role: Role, raceId: string, status: string, extra: object = {}) {
  const { version } = await ok(api(role), "get", `/races/${raceId}`);
  return ok(api(role), "patch", `/races/${raceId}/status`, { status, version, ...extra });
}

const results = async (raceId: string) =>
  (await ok(api("pc"), "get", `/races/${raceId}/results`)) as unknown as Results;

const placings = (rows: ResultRow[]) => rows.map((row) => [row.raceNumber, row.overallPlace]);

/** Opens a browser signed in with a QR link, as on the official's own device. */
async function signInWithQr(browser: Browser, loginUrl: string, like: Page): Promise<Page> {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL!,
    viewport: like.viewportSize(),
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto(`/login${new URL(loginUrl).hash}`);
  await expect(page).toHaveURL(/\/meetings\//);
  return page;
}

/** Start list from the entries, closed by the Race Secretary, then started by the Judge. */
async function startRace(raceId: string, beforeStart?: () => Promise<void>) {
  const race = await ok(api("race_secretary"), "get", `/races/${raceId}`);
  await ok(api("race_secretary"), "put", `/races/${raceId}/start-list`, {
    entries: [],
    seed: true,
    version: race.version,
  });
  const { version } = await ok(api("race_secretary"), "get", `/races/${raceId}`);
  await ok(api("race_secretary"), "post", `/races/${raceId}/start-list/close`, { version });
  // The Race Secretary prepares the race but does not start it (SPEC.md 5.6).
  const closed = await ok(api("race_secretary"), "get", `/races/${raceId}`);
  await refused(403, null, api("race_secretary"), "patch", `/races/${raceId}/status`, {
    status: "racing",
    version: closed.version,
  });
  await beforeStart?.();
  await setStatus("judge", raceId, "racing");
}

/** The Judge Referee gives a rider a status code. */
async function setRiderStatus(raceId: string, raceNumber: string, status: string) {
  const list = (await ok(api("judge_referee"), "get", `/races/${raceId}/start-list`)) as {
    entries?: { entryId: string; version: number }[];
  };
  const row = list.entries!.find((item) => item.entryId === entry(raceNumber))!;
  await ok(api("judge_referee"), "patch", `/races/${raceId}/riders/${entry(raceNumber)}/status`, {
    status,
    version: row.version,
  });
}

test.describe("race day across the roles (#45)", () => {
  test.describe.configure({ mode: "serial" });
  // A wrong step should fail fast: every later test in this file waits for it.
  test.use({ storageState: { cookies: [], origins: [] }, actionTimeout: 7_000 });

  test.afterAll(async () => {
    for (const page of Object.values(pages)) await page.context().close();
    await slotJudge?.context().close();
  });

  test("System Admin sets up the meeting and hands the Race Secretary a QR code", async ({
    page,
    browser,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto("/admin/login");
    await page.getByTestId("admin-password").fill(ADMIN_PASSWORD);
    await page.getByTestId("admin-login-form").getByRole("button").click();
    await expect(page.getByRole("heading", { name: "Admin home" })).toBeVisible();

    await page.goto("/admin/setup");
    await page.locator("#meeting-name").fill(`Race day ${testInfo.project.name}`);
    const created = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/v1/meetings") && response.request().method() === "POST",
    );
    // The dates are left as offered: they must give a login code that still works today.
    await page.getByRole("button", { name: "Create meeting" }).click();
    meetingId = String(((await (await created).json()) as Json).id);
    await page.getByRole("button", { name: "Add official" }).click();
    await page.getByTestId("generate-qr").click();
    const link = page.getByTestId("qr-open-here");
    await checkPage(page, testInfo, {
      name: "race-day-setup-qr",
      keyControls: [link, page.getByTestId("qr-copy-link")],
      errors: errors.filter((message) => !/401/.test(message)),
    });
    const loginUrl = (await link.getAttribute("href"))!;
    pages.race_secretary = await signInWithQr(browser, loginUrl, page);
    const me = await ok(api("race_secretary"), "get", "/auth/me");
    expect(me.roles).toEqual(["race_secretary"]);
  });

  test("a single-use slot code signs in one judge's device and no other", async ({
    page,
    browser,
  }, testInfo) => {
    const minted = (await ok(api("race_secretary"), "post", `/meetings/${meetingId}/slot-codes`, {
      role: "judge",
      slots: 1,
    })) as { codes?: { loginUrl: string }[] };
    const loginUrl = minted.codes![0]!.loginUrl;
    slotJudge = await signInWithQr(browser, loginUrl, page);
    expect((await ok(slotJudge.request, "get", "/auth/me")).roles).toEqual(["judge"]);

    const other = await browser.newContext({
      baseURL: testInfo.project.use.baseURL!,
      viewport: page.viewportSize(),
      storageState: { cookies: [], origins: [] },
    });
    const second = await other.newPage();
    await second.goto(`/login${new URL(loginUrl).hash}`);
    await expect(second.getByText("already been used on a device")).toBeVisible();
    await refused(401, null, other.request, "get", "/auth/me");
    await other.close();
  });

  test("Race Secretary issues the other QR codes, takes entries and builds the programme", async ({
    page,
    browser,
  }) => {
    const secretary = api("race_secretary");
    for (const role of ROLES.filter((r) => r !== "race_secretary")) {
      const official = await ok(secretary, "post", `/meetings/${meetingId}/officials`, {
        personName: `Synthetic ${role}`,
        roles: [role],
      });
      const token = await ok(secretary, "post", `/meetings/${meetingId}/tokens/generate`, {
        officialId: official.id,
      });
      pages[role] = await signInWithQr(browser, String(token.loginUrl), page);
    }

    const addRider = async (raceNumber: string, categoryId: string, event: string) => {
      const created = await ok(secretary, "post", `/meetings/${meetingId}/entries`, {
        raceNumber,
        firstName: `Rider${raceNumber}`,
        lastName: "Sample",
        gender: categoryId.endsWith("women") ? "W" : "M",
        categoryId,
        events: [event],
      });
      entryIds.set(raceNumber, String(created.id));
    };
    // 19 and 20 are not in the SPEC.md example: they carry the DNF and DNS codes.
    for (const n of ["11", "13", "14", "16", "18", "19", "20"]) {
      await addRider(n, "elite-men", "points");
    }
    for (const n of ["12", "15", "17"]) await addRider(n, "u23-men", "points");
    for (const n of ["21", "22"]) await addRider(n, "junior-men", "scratch");
    for (const n of ["23", "24"]) await addRider(n, "u17-boys", "scratch");
    for (const n of ["41", "42", "43"]) await addRider(n, "elite-women", "1500m");

    const csv = [
      "Women's 1500m (Rolling Start)",
      "Category,Time,Competitor,Province,Location,Date",
      "Elite,1:50.00,Synthetic Holder,WC,Velodrome A,2020-01-15",
    ].join("\n");
    await ok(secretary, "post", `/meetings/${meetingId}/records/import`, {
      fileName: "synthetic.csv",
      fileBase64: Buffer.from(csv, "utf8").toString("base64"),
      scope: "national",
      sheetGender: "W",
    });

    const addRace = async (data: object) =>
      String((await ok(secretary, "post", `/meetings/${meetingId}/races`, data)).id);
    races.points = await addRace({
      eventNo: 1,
      discipline: "points",
      raceGroup: "Elite & U23 Men",
      categories: ["elite-men", "u23-men"],
      distanceValue: 20,
      distanceUnit: "km",
      sprintIntervalLaps: 10,
    });
    races.scratch = await addRace({
      eventNo: 2,
      discipline: "scratch",
      raceGroup: "Junior Men & U17 Boys",
      categories: ["junior-men", "u17-boys"],
      distanceValue: 5,
      distanceUnit: "km",
    });
    races.m1500 = await addRace({
      eventNo: 3,
      discipline: "1500m",
      raceGroup: "Elite Women",
      categories: ["elite-women"],
      distanceValue: 1500,
      distanceUnit: "m",
    });
  });

  test("after publication only the PC can change a distance, and only to shorten it", async () => {
    const meeting = await ok(api("race_secretary"), "get", `/meetings/${meetingId}`);
    await ok(api("race_secretary"), "post", `/meetings/${meetingId}/publish`, {
      version: meeting.version,
    });
    const shorter = { distanceValue: 10, distanceUnit: "km" };
    const { version } = await ok(api("pc"), "get", `/races/${races.points}`);
    await refused(
      409,
      "distances_locked",
      api("race_secretary"),
      "patch",
      `/races/${races.points}`,
      {
        ...shorter,
        version,
      },
    );
    const shorten = `/races/${races.points}/shorten`;
    const reason = "Rain is forecast";
    await refused(403, null, api("race_secretary"), "post", shorten, {
      ...shorter,
      reason,
      version,
    });
    await refused(400, null, api("pc"), "post", shorten, { ...shorter, version });
    const race = await ok(api("pc"), "post", shorten, { ...shorter, reason, version });
    expect(race.laps).toBe(40);
  });

  test("Points Race: sprints, laps, statuses and the combined split match the SPEC example", async () => {
    const testInfo = test.info();
    await startRace(races.points, () => setRiderStatus(races.points, "20", "DNS"));
    const url = `/meetings/${meetingId}/races/${races.points}`;

    // The Judge enters the first sprint on the phone and the rest the same way, over the API.
    const judge = pages.judge;
    const errors = trackConsoleErrors(judge);
    await judge.goto(`${url}/points-entry`);
    const pad = judge.getByTestId("sprint-1-pad");
    for (const n of ["11", "12", "13", "14"]) {
      await pad.getByRole("button", { name: new RegExp(`Rider ${n} `) }).click();
    }
    await judge.getByTestId("sprint-1-save").click();
    await expect(judge.getByTestId("points-notice")).toContainText("Sprint 1 saved");
    // Lap gains and losses belong to the Judge Referee.
    await refused(403, null, api("judge"), "post", `/races/${races.points}/lap-events`, {
      entryId: entry("16"),
      delta: 1,
    });
    const sprints = [
      ["12", "11", "15", "13"],
      ["11", "15", "12", "16"],
    ];
    for (const [index, places] of sprints.entries()) {
      const [first, second, third, fourth] = places.map(entry);
      await ok(api("judge"), "put", `/races/${races.points}/sprints/${index + 2}`, {
        firstEntryId: first,
        secondEntryId: second,
        thirdEntryId: third,
        fourthEntryId: fourth,
        version: 0,
      });
    }

    // The Judge Referee records the laps on screen, and the riders who are out.
    const referee = pages.judge_referee;
    await referee.goto(`${url}/points-entry`);
    for (const [n, button] of [
      ["16", "lap-gain"],
      ["14", "lap-loss"],
    ] as const) {
      await referee
        .getByTestId("lap-section")
        .getByRole("button", { name: new RegExp(`Rider ${n} `) })
        .click();
      await referee.getByTestId(button).click();
      await expect(referee.getByTestId("lap-events")).toContainText(`#${n}`);
    }
    await setRiderStatus(races.points, "19", "DNF");
    // DNS belongs before the start, so it is too late for another one.
    await refused(
      403,
      "status_before_start_only",
      api("judge_referee"),
      "patch",
      `/races/${races.points}/riders/${entry("18")}/status`,
      { status: "DNS", version: 1 },
    );

    // The big screen shows the race as it stands, on its own read-only login.
    const screen = pages.live_screen;
    const screenErrors = trackConsoleErrors(screen);
    await screen.goto(`/meetings/${meetingId}/live`);
    await expect(screen.getByTestId("live-race-title")).toContainText("Points Race");
    await expect(screen.getByTestId("live-table").first()).toContainText("Rider16");
    await checkPage(screen, testInfo, {
      name: "race-day-live-points",
      keyControls: [screen.getByTestId("live-table").first()],
      errors: screenErrors,
    });

    // An incomplete final-lap order warns; the full one decides the last sprint and the ties.
    const finish = ["15", "11", "12", "13", "17", "18", "16", "14"].map(entry);
    const finalLap = `/races/${races.points}/final-lap-order`;
    await ok(api("judge"), "put", finalLap, { entryIds: finish.slice(0, 6), version: 0 });
    const racing = await ok(api("judge"), "get", `/races/${races.points}`);
    await refused(
      409,
      "results_incomplete",
      api("judge"),
      "patch",
      `/races/${races.points}/status`,
      {
        status: "provisional",
        version: racing.version,
      },
    );
    await ok(api("judge"), "put", finalLap, { entryIds: finish, version: 1 });
    await judge.reload();
    await checkPage(judge, testInfo, {
      name: "race-day-points-entry",
      keyControls: [judge.getByTestId("points-provisional")],
      errors,
    });
    await judge.getByTestId("points-provisional").click();
    await expect(judge.getByTestId("points-race-status")).toContainText("provisional");

    const { overall, categories } = await results(races.points);
    expect(overall.slice(0, 8).map((r) => [r.overallPlace, r.raceNumber, r.totalPoints])).toEqual([
      [1, "16", 21],
      [2, "11", 19],
      [3, "15", 15],
      [4, "12", 14],
      [5, "13", 5],
      [6, "17", 0],
      [7, "18", 0],
      [8, "14", -19],
    ]);
    expect(
      overall
        .slice(8)
        .map((r) => [r.raceNumber, r.status, r.overallPlace])
        .sort(),
    ).toEqual([
      ["19", "DNF", null],
      ["20", "DNS", null],
    ]);
    // Combined Elite and U23: the U23 riders get their own places from the same order.
    const u23 = categories
      .flatMap((c) => c.subClassifications)
      .find((s) => s.categoryId === "u23-men");
    expect(u23?.results.map((r) => [r.raceNumber, r.subClassificationPlace])).toEqual([
      ["15", 1],
      ["12", 2],
      ["17", 3],
    ]);
  });

  test("Judge Referee signs off, the race is locked, and only the PC reopens it", async () => {
    const race = `/races/${races.points}`;
    const stale = (await results(races.points)).resultsVersion;
    // A correction after the referee opened the page: signing off the old results is refused.
    await ok(api("judge"), "put", `${race}/sprints/3`, {
      firstEntryId: entry("11"),
      secondEntryId: entry("15"),
      thirdEntryId: entry("12"),
      fourthEntryId: null,
      version: 1,
      reason: "Fourth place was misread",
    });
    const referee = api("judge_referee");
    await refused(409, "results_version_conflict", referee, "post", `${race}/sign-off`, {
      resultsVersion: stale,
    });
    for (const role of ["race_secretary", "judge", "live_screen"] as const) {
      await refused(403, null, api(role), "post", `${race}/sign-off`, { resultsVersion: stale });
    }

    const page = pages.judge_referee;
    await page.goto(`/meetings/${meetingId}/races/${races.points}/results`);
    await page.getByTestId("sign-off-button").click();
    await expect(page.getByTestId("race-state")).toHaveAttribute("data-state", "official");
    await refused(409, null, api("judge"), "put", `${race}/sprints/1`, {
      firstEntryId: entry("12"),
      secondEntryId: null,
      thirdEntryId: null,
      fourthEntryId: null,
      version: 1,
      reason: "Too late",
    });

    await refused(403, null, referee, "post", `${race}/reopen`, { reason: "Not my call" });
    await refused(400, null, api("pc"), "post", `${race}/reopen`, {});
    await ok(api("pc"), "post", `${race}/reopen`, { reason: "Sprint 3 had a fourth place" });
    await ok(api("pc"), "put", `${race}/sprints/3`, {
      firstEntryId: entry("11"),
      secondEntryId: entry("15"),
      thirdEntryId: entry("12"),
      fourthEntryId: entry("16"),
      version: 2,
      reason: "Checked against the finish photo",
    });
    await setStatus("pc", races.points, "provisional");
    const final = await results(races.points);
    expect(final.overall[0]).toMatchObject({ raceNumber: "16", totalPoints: 21 });
    await ok(api("pc"), "post", `${race}/sign-off`, { resultsVersion: final.resultsVersion });
    const screen = pages.live_screen;
    await expect(screen.getByTestId("live-banner")).toHaveText("OFFICIAL");
  });

  test("Scratch Race: a draw for second shares the place and the next rider is fourth", async () => {
    const testInfo = test.info();
    await startRace(races.scratch);
    const judge = pages.judge;
    const errors = trackConsoleErrors(judge);
    await judge.goto(`/meetings/${meetingId}/races/${races.scratch}/finish-order`);
    for (const n of ["21", "22", "23"]) {
      await judge.getByTestId(`finish-order-add-${entry(n)}`).click();
    }
    await judge.getByTestId(`finish-order-draw-${entry("23")}`).click();
    await judge.getByTestId("finish-order-save").click();
    await expect(judge.getByTestId("finish-order-notice")).toContainText("Finishing order saved");

    // A combined race needs every place, and rider 24 has none yet.
    const { version } = await ok(api("judge"), "get", `/races/${races.scratch}`);
    await refused(
      409,
      "results_incomplete",
      api("judge"),
      "patch",
      `/races/${races.scratch}/status`,
      {
        status: "provisional",
        version,
      },
    );
    expect(errors).toEqual([]);

    // The judge with the slot code adds it. That device signs the save (SPEC.md 5.2).
    const slotErrors = trackConsoleErrors(slotJudge);
    const orderUrl = `/races/${races.scratch}/finish-order`;
    await slotJudge.goto(`/meetings/${meetingId}${orderUrl}`);
    await slotJudge.getByTestId(`finish-order-add-${entry("24")}`).click();
    const saved = slotJudge.waitForResponse(
      (response) => response.request().method() === "PUT" && response.url().endsWith(orderUrl),
    );
    await slotJudge.getByTestId("finish-order-save").click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect(response.request().headers()["x-device-proof"]).toBeTruthy();
    // The signature is checked: the same login without it cannot save.
    await refused(403, "device_proof_failed", slotJudge.request, "put", orderUrl, {
      ...(response.request().postDataJSON() as Json),
    });
    await expect(slotJudge.getByTestId("finish-order-unsaved")).toHaveCount(0);
    await checkPage(slotJudge, testInfo, {
      name: "race-day-scratch-draw",
      keyControls: [slotJudge.getByTestId("finish-order-provisional")],
      errors: slotErrors,
    });
    await slotJudge.getByTestId("finish-order-provisional").click();
    await expect(slotJudge.getByTestId("finish-order-race-status")).toContainText("provisional");

    const { overall, categories, resultsVersion } = await results(races.scratch);
    expect(placings(overall)).toEqual([
      ["21", 1],
      ["22", 2],
      ["23", 2],
      ["24", 4],
    ]);
    expect(
      categories.find((c) => c.categoryId === "u17-boys")?.results.map((row) => row.categoryPlace),
    ).toEqual([1, 2]);
    await ok(api("judge_referee"), "post", `/races/${races.scratch}/sign-off`, { resultsVersion });
  });

  test("1500m: the winner's time is needed, and a record is flagged until it is signed off", async () => {
    const testInfo = test.info();
    await startRace(races.m1500);
    const race = `/races/${races.m1500}`;
    const judge = pages.judge;
    await ok(api("judge"), "put", `${race}/finish-order`, {
      entries: ["42", "41", "43"].map((n, i) => ({ entryId: entry(n), position: i + 1 })),
      version: 0,
    });
    const { version } = await ok(api("judge"), "get", race);
    await refused(409, null, api("judge"), "patch", `${race}/status`, {
      status: "provisional",
      version,
      acknowledgeWarnings: true,
    });
    await judge.goto(`/meetings/${meetingId}/races/${races.m1500}/finish-order`);
    await judge.getByTestId("winner-time-input").fill("1:49.80");
    await judge.getByTestId("winner-time-save").click();
    await expect(judge.getByTestId("finish-order-notice")).toContainText("saved");
    await judge.getByTestId("finish-order-provisional").click();
    await expect(judge.getByTestId("finish-order-race-status")).toContainText("provisional");

    const winner = (await results(races.m1500)).overall[0];
    expect(winner).toMatchObject({
      raceNumber: "42",
      recordFlag: "national_broken",
      recordSignedOff: false,
    });
    const screen = pages.live_screen;
    const errors = trackConsoleErrors(screen);
    await screen.goto(`/meetings/${meetingId}/live`);
    await expect(screen.getByTestId("live-banner")).toHaveText("PROVISIONAL");
    await expect(screen.getByTestId("live-record")).toBeVisible();
    await expect(screen.getByTestId("live-winner-time")).toContainText("1:49.80");
    await checkPage(screen, testInfo, {
      name: "race-day-live-record",
      keyControls: [screen.getByTestId("live-record")],
      errors,
    });

    const pc = pages.pc;
    await pc.goto(`/meetings/${meetingId}/races/${races.m1500}/results`);
    await pc.getByTestId("confirm-records").check();
    await pc.getByTestId("sign-off-button").click();
    await expect(pc.getByTestId("race-state")).toHaveAttribute("data-state", "official");
    expect((await results(races.m1500)).overall[0]!.recordSignedOff).toBe(true);
    await expect(screen.getByTestId("live-banner")).toHaveText("OFFICIAL");
  });
});
