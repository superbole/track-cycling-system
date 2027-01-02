import { expect, test } from "@playwright/test";
import { checkPage, trackConsoleErrors } from "./checks";
import { call, seedRace, switchRole } from "./race-helpers";

test.describe("Scratch and 1500m Judge screen layout (#455)", () => {
  test.afterEach(async ({ page }) => {
    await switchRole(page.request, "race_secretary");
  });

  for (const race of [
    { discipline: "scratch", distanceValue: 10, distanceUnit: "km" },
    {
      discipline: "1500m",
      distanceValue: 1500,
      distanceUnit: "m",
      raceGroup: "Elite & U23 Men",
      categories: ["elite-men", "u23-men"],
    },
  ] as const) {
    test(`${race.discipline}: order, unplaced riders, times and warnings`, async ({
      page,
    }, testInfo) => {
      const errors = trackConsoleErrors(page);
      const api = page.request;
      const { meetingId, raceId, riders } = await seedRace(api, `E2E Layout ${race.discipline}`, {
        ...race,
        categories: "categories" in race ? [...race.categories] : ["elite-men"],
      });
      await call(api, "put", `/races/${raceId}/finish-order`, {
        entries: riders.slice(0, 2).map((entryId, i) => ({ entryId, position: i + 1 })),
        version: 0,
      });
      await switchRole(api, "judge");
      await page.goto(`/meetings/${meetingId}/races/${raceId}/finish-order`);
      const screen = page.getByTestId("finish-order-page");
      const issues = page.getByTestId("finish-order-issues");
      await expect(page.getByTestId("finish-order-list").locator("li")).toHaveCount(2);
      await expect(page.getByTestId("finish-order-unplaced").locator("li")).toHaveCount(2);
      await expect(issues).toContainText("Missing");

      await checkPage(page, testInfo, {
        name: `finish-order-${race.discipline}`,
        keyControls: [screen.getByRole("button"), screen.getByRole("textbox")],
        errors,
      });

      // The sections keep apart: each one starts clearly below the one before it.
      const gaps = await screen.locator("section").evaluateAll((sections) => {
        const boxes = sections.map((section) => section.getBoundingClientRect());
        return boxes.slice(1).map((box, i) => box.top - boxes[i]!.bottom);
      });
      expect(gaps.length).toBeGreaterThanOrEqual(3);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(12);
    });
  }
});
