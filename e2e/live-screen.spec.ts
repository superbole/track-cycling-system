import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";
import { createDraftMeeting } from "./helpers";

const { meetingId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

/** A stubbed display response with 25 riders, the record banner, the winner's time and full branding. */
async function stubLongList(
  page: Page,
  race: Record<string, unknown> = {},
  { riders = 25, sponsors = true, nextRaces = [] as unknown[] } = {},
) {
  const overall = Array.from({ length: riders }, (_, i) => ({
    position: i + 1,
    raceNumber: String(101 + i),
    name: `Synthetic Rider ${101 + i}`,
    categoryId: "elite-men",
    categoryName: "Elite Men",
    provinceOrClub: "Club A",
    totalPoints: null,
    lastSprintPoints: null,
    winnerTimeMs: i === 0 ? 118_420 : null,
    status: null,
    recordFlag: i === 0 ? "national_broken" : "none",
    recordSignedOff: false,
  }));
  // A stubbed display response: 25 riders, with the record banner and winner's time that take
  // the most room, without seeding a second full race.
  await page.route(`**/api/v1/live/${meetingId}/display*`, (route) =>
    route.fulfill({
      json: {
        meetingName: "E2E Demo Meeting",
        // Full branding, because the header band and sponsor strip also take room (#273).
        branding: {
          eventName: "Synthetic Track Cup",
          logoUrl: "/e2e-logo.svg",
          primaryColour: "#102a5c",
          accentColour: "#ffd23f",
          primaryTextColour: "#ffffff",
          sponsors: sponsors
            ? [
                { name: "Sponsor One", imageUrl: "/e2e-logo.svg?1" },
                { name: "Sponsor Two", imageUrl: "/e2e-logo.svg?2" },
              ]
            : [],
        },
        race: {
          eventNo: 4,
          discipline: "1500m",
          round: null,
          raceGroup: "Elite Men",
          categories: ["elite-men"],
          distanceValue: 1500,
          distanceUnit: "m",
          status: "provisional",
          cancelReason: null,
          sprintNo: null,
          sprintCount: null,
          overall,
          categoryGroups: null,
          recordCheckMessage: null,
          ...race,
        },
        nextRaces,
      },
    }),
  );
  await page.route("**/e2e-logo.svg*", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80"><rect width="240" height="80" fill="#7a1f3d"/><text x="120" y="52" text-anchor="middle" font-family="sans-serif" font-size="32" fill="#fff">LOGO</text></svg>',
    }),
  );
}

test.describe("combined live screen at phone and big-screen widths (#40)", () => {
  test("shows the meeting, the current race and the next races list", async ({
    page,
  }, testInfo) => {
    const created = await page.request.post(`/api/v1/meetings/${meetingId}/races`, {
      headers: { "Idempotency-Key": `e2e-live-${testInfo.project.name}` },
      data: {
        eventNo: testInfo.project.name === "phone-375" ? 91 : 92,
        discipline: "scratch",
        raceGroup: "Elite Men",
        categories: ["elite-men"],
        distanceValue: 10,
        distanceUnit: "km",
      },
    });
    expect(created.status()).toBe(201);

    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/live`);

    await expect(page.getByTestId("live-meeting")).toHaveText("E2E Demo Meeting");
    // The seeded racing Points Race (global-setup, #33) is the current race. Whether it has
    // results depends on earlier specs, so only the title is asserted here.
    await expect(page.getByTestId("live-race-title")).toContainText("Points Race");
    await expect(page.getByTestId("live-next")).toContainText("Scratch Race");
    await expect(page.getByTestId("connection-indicator")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/csa/i);

    await checkPage(page, testInfo, {
      name: "live-screen",
      keyControls: [page.getByTestId("live-next")],
      errors,
    });
  });

  test("shows the empty state for a meeting with no current race (#451)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const { meetingId: emptyId } = await createDraftMeeting(page.request, "E2E Empty Live");
    await page.goto(`/meetings/${emptyId}/live`);
    await expect(page.getByTestId("live-meeting")).toHaveText("E2E Empty Live");
    await expect(page.getByRole("heading", { name: "No race to show yet" })).toBeVisible();
    await checkPage(page, testInfo, {
      name: "live-screen-empty",
      keyControls: [page.getByTestId("live-screen")],
      errors,
    });
  });

  test("pages a long list on the big screen and scrolls it on a phone", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await stubLongList(page);
    await page.clock.install();
    await page.goto(`/meetings/${meetingId}/live`);
    const riders = page.getByTestId("live-table").locator("tbody tr");
    const indicator = page.getByTestId("live-page-indicator");
    if (testInfo.project.name === "phone-375") {
      await expect(riders).toHaveCount(25);
      await expect(indicator).toHaveCount(0);
    } else {
      await expect(indicator).toHaveText("Page 1 of 3");
      await expect(riders).toHaveCount(10);
      // The header, banner and a full page fit above the sponsor strip on a 1080p screen.
      const box = await indicator.boundingBox();
      const strip = await page.getByTestId("live-sponsors").boundingBox();
      expect(strip!.y + strip!.height).toBeLessThanOrEqual(1080);
      expect(box!.y + box!.height).toBeLessThanOrEqual(strip!.y);
    }
    await checkPage(page, testInfo, {
      name: "live-screen-long-list",
      keyControls: [page.getByTestId("live-table")],
      errors,
    });
    if (testInfo.project.name !== "phone-375") {
      await page.clock.runFor(8_000);
      await expect(indicator).toHaveText("Page 2 of 3");
      await page.clock.runFor(8_000);
      await expect(indicator).toHaveText("Page 3 of 3");
      await expect(riders).toHaveCount(5);
      await page.clock.runFor(8_000);
      await expect(indicator).toHaveText("Page 1 of 3");
    }
  });

  test("keeps the next races on screen under ten riders (#526)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const nextRaces = [5, 6, 7].map((eventNo) => ({
      eventNo,
      discipline: "points",
      round: null,
      raceGroup: "Elite Women and U23 Women",
      startTime: "10:30",
      status: "scheduled",
    }));
    await stubLongList(page, {}, { riders: 10, sponsors: false, nextRaces });
    await page.goto(`/meetings/${meetingId}/live`);
    await expect(page.getByTestId("live-table").locator("tbody tr")).toHaveCount(10);
    const panel = page.getByRole("region", { name: "Next races" });
    await expect(panel).toContainText("Event 5");
    if (testInfo.project.name !== "phone-375") {
      const box = (await panel.boundingBox())!;
      const first = (await page.getByTestId("live-next").locator("li").first().boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(1080);
      expect(first.y + first.height).toBeLessThanOrEqual(box.y + box.height);
    }
    await checkPage(page, testInfo, {
      name: "live-screen-next-races",
      keyControls: [page.getByTestId("live-next")],
      errors,
    });
  });

  for (const [what, race] of [
    [
      "the record check note shows",
      { recordCheckMessage: "Not checked against records: combined race" },
    ],
    [
      "the race title wraps",
      { raceGroup: "Elite Men, U23 Men, Junior Men and Masters Men 35-39, 40-44 and 45-49" },
    ],
  ] as const) {
    test(`keeps the last rider and page number above the sponsors when ${what} (#502)`, async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name === "phone-375", "Phones scroll and have no pages");
      await stubLongList(page, race);
      await page.goto(`/meetings/${meetingId}/live`);
      const indicator = page.getByTestId("live-page-indicator");
      await expect(indicator).toContainText("Page 1 of");
      const strip = (await page.getByTestId("live-sponsors").boundingBox())!;
      const number = (await indicator.boundingBox())!;
      const last = (await page.getByTestId("live-table").locator("tbody tr").last().boundingBox())!;
      expect(number.y + number.height).toBeLessThanOrEqual(strip.y);
      expect(last.y + last.height).toBeLessThanOrEqual(number.y);
      // Still a useful page, not a handful of riders.
      expect(await page.getByTestId("live-table").locator("tbody tr").count()).toBeGreaterThan(6);
      await page.screenshot({
        path: `e2e-results/screenshots/live-${race && "raceGroup" in race ? "wrapped-title" : "note"}.png`,
      });
    });
  }
});
