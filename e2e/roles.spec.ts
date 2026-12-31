import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { canPerform } from "@tcs/shared";
import { checkPage, trackConsoleErrors } from "./checks";

/**
 * Cross-role E2E (issue #45): each official role signs in through the QR login
 * link, lands on its first screen, and hits the permission walls from
 * SPEC.md 8.6 example 5. Synthetic data only.
 */
const { meetingId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;
const ADMIN_PASSWORD = "e2e-only-admin-password";

type Role = "race_secretary" | "judge" | "judge_referee" | "pc" | "live_screen";
const ROLES: Role[] = ["race_secretary", "judge", "judge_referee", "pc", "live_screen"];
const WRITE_ROLES_WITHOUT_SIGN_OFF: Role[] = ["race_secretary", "judge", "live_screen"];

let counter = 0;
const idem = () => ({ "Idempotency-Key": `e2e-roles-${Date.now()}-${(counter += 1)}` });

async function adminApi(browser: Browser): Promise<APIRequestContext> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const api = context.request;
  const login = await api.post("/api/v1/admin/login", {
    data: { password: ADMIN_PASSWORD, deviceLabel: "e2e-roles" },
  });
  expect(login.ok()).toBe(true);
  return api;
}

/** Create an official with one role and return its QR login URL. */
async function issueLoginUrl(admin: APIRequestContext, role: Role): Promise<string> {
  const created = await admin.post(`/api/v1/meetings/${meetingId}/officials`, {
    headers: idem(),
    data: { personName: `Synthetic ${role}`, roles: [role] },
  });
  expect(created.ok()).toBe(true);
  const official = (await created.json()) as { id: string };
  const token = await admin.post(`/api/v1/meetings/${meetingId}/tokens/generate`, {
    headers: idem(),
    data: { officialId: official.id },
  });
  expect(token.ok()).toBe(true);
  return ((await token.json()) as { loginUrl: string }).loginUrl;
}

async function createRace(admin: APIRequestContext, eventNo: number): Promise<string> {
  // Demo-mode admin acts as Race Secretary to create the race.
  await admin.post("/api/v1/admin/demo/switch-role", { data: { role: "race_secretary" } });
  const response = await admin.post(`/api/v1/meetings/${meetingId}/races`, {
    headers: idem(),
    data: {
      eventNo,
      discipline: "points",
      raceGroup: "Elite Men",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
      sprintIntervalLaps: 4,
    },
  });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return ((await response.json()) as { id: string }).id;
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("QR login per role", () => {
  for (const role of ROLES) {
    test(`${role} signs in through the QR link`, async ({ browser, page }, testInfo) => {
      const admin = await adminApi(browser);
      const loginUrl = await issueLoginUrl(admin, role);
      expect(new URL(loginUrl).search, "token must not be in the query string").toBe("");

      const errors = trackConsoleErrors(page);
      await page.goto(loginUrl);
      if (role === "live_screen") {
        // Live-screen logins land on the combined live screen (issue #40).
        await expect(page.getByTestId("live-screen")).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/meetings/${meetingId}/live`));
        // The read-only entries page stays reachable for the checks below.
        await page.goto(`/meetings/${meetingId}/entries`);
        await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();
      } else {
        await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/meetings/${meetingId}/entries`));
      }
      expect(page.url(), "token fragment removed from the address bar").not.toContain("#t=");

      const me = await page.request.get("/api/v1/auth/me");
      expect(me.ok()).toBe(true);
      const body = (await me.json()) as { kind: string; roles: string[] };
      expect(body.kind).toBe("official");
      expect(body.roles).toEqual([role]);

      // Write controls follow the shared permission matrix (SPEC.md 5.6).
      const addRider = page.getByTestId("entries-add");
      const canAdd =
        canPerform([role], "add_scratch_before_close") ||
        canPerform([role], "add_scratch_after_close");
      if (canAdd) {
        await expect(addRider).toBeVisible();
      } else {
        await expect(page.getByTestId("entries-readonly")).toBeVisible();
        await expect(addRider).toHaveCount(0);
      }

      await checkPage(page, testInfo, {
        name: `role-${role}-entries`,
        keyControls: canAdd ? [addRider] : [],
        errors,
      });
    });
  }

  test("a garbage QR token shows an error and no session", async ({ page }) => {
    await page.goto("/login#t=not-a-real-token");
    await expect(page.getByTestId("login-error")).toBeVisible();
    const me = await page.request.get("/api/v1/auth/me");
    expect(me.status()).toBe(401);
  });

  test("login page without a token explains how to proceed", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByTestId("login-error")).toContainText("Open the login link");
  });
});

test.describe("permission denials (SPEC.md 8.6 example 5)", () => {
  test("write endpoints answer 403 for roles without the permission", async ({ browser }) => {
    const admin = await adminApi(browser);
    const raceId = await createRace(admin, 900 + Math.floor(Math.random() * 90_000));

    const sessions = new Map<Role, APIRequestContext>();
    for (const role of ROLES) {
      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const loginUrl = await issueLoginUrl(admin, role);
      const token = new URL(loginUrl).hash.replace(/^#t=/, "");
      const login = await context.request.post("/api/v1/auth/qr", {
        data: { token: decodeURIComponent(token), deviceLabel: "e2e" },
      });
      expect(login.ok()).toBe(true);
      sessions.set(role, context.request);
    }

    // Record-flag sign-off: Judge and Live Screen (and Race Secretary) get 403.
    for (const role of WRITE_ROLES_WITHOUT_SIGN_OFF) {
      const response = await sessions.get(role)!.post(`/api/v1/races/${raceId}/record-sign-off`, {
        headers: idem(),
        data: {},
      });
      expect(response.status(), `${role} sign-off`).toBe(403);
    }

    // Any write from a Live Screen session is refused.
    const live = sessions.get("live_screen")!;
    const liveWrites = [
      live.patch(`/api/v1/races/${raceId}/status`, {
        headers: idem(),
        data: { status: "racing" },
      }),
      live.put(`/api/v1/races/${raceId}/sprints/1`, {
        headers: idem(),
        data: {
          firstEntryId: null,
          secondEntryId: null,
          thirdEntryId: null,
          fourthEntryId: null,
        },
      }),
      live.post(`/api/v1/races/${raceId}/lap-events`, {
        headers: idem(),
        data: { entryId: "00000000-0000-4000-8000-000000000000", delta: 1 },
      }),
      live.post(`/api/v1/meetings/${meetingId}/entries`, {
        headers: idem(),
        data: {},
      }),
    ];
    for (const response of await Promise.all(liveWrites)) {
      expect(response.status()).toBe(403);
    }

    // Sprint places and lap gain/loss are not Race Secretary actions.
    const secretary = sessions.get("race_secretary")!;
    const sprint = await secretary.put(`/api/v1/races/${raceId}/sprints/1`, {
      headers: idem(),
      data: { firstEntryId: null, secondEntryId: null, thirdEntryId: null, fourthEntryId: null },
    });
    expect(sprint.status()).toBe(403);

    // Lap gain/loss belongs to Judge Referee and PC, not Judge.
    const lap = await sessions.get("judge")!.post(`/api/v1/races/${raceId}/lap-events`, {
      headers: idem(),
      data: { entryId: "00000000-0000-4000-8000-000000000000", delta: 1 },
    });
    expect(lap.status()).toBe(403);

    // Live Screen may read.
    const read = await live.get(`/api/v1/races/${raceId}/results`);
    expect(read.status()).toBe(200);

    // `official` can never be set through the status endpoint, for any role.
    for (const role of ROLES) {
      const response = await sessions.get(role)!.patch(`/api/v1/races/${raceId}/status`, {
        headers: idem(),
        data: { status: "official" },
      });
      expect([400, 403], `${role} setting official`).toContain(response.status());
    }
    const pc = sessions.get("pc")!;
    const pcOfficial = await pc.patch(`/api/v1/races/${raceId}/status`, {
      headers: idem(),
      data: { status: "official" },
    });
    expect(pcOfficial.status()).toBe(400);
  });

  test("unauthenticated requests get 401", async ({ request }) => {
    const response = await request.get(`/api/v1/meetings/${meetingId}/races`);
    expect(response.status()).toBe(401);
  });

  test("a Live Screen session cannot add riders through the UI", async ({ browser, page }) => {
    const admin = await adminApi(browser);
    await page.goto(await issueLoginUrl(admin, "live_screen"));
    await expect(page.getByTestId("live-screen")).toBeVisible();
    await page.goto(`/meetings/${meetingId}/entries`);
    await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();
    await expect(page.getByTestId("entries-readonly")).toBeVisible();
    await expect(page.getByTestId("entries-add")).toHaveCount(0);
  });
});
