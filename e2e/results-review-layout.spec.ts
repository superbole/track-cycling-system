import { expect, test } from "@playwright/test";
import { checkPage, expectWithinViewportWidth, trackConsoleErrors } from "./checks";
import { call, seedRace, setStatus, switchRole } from "./race-helpers";

test.describe("results review layout", () => {
  test.afterEach(async ({ page }) => {
    await switchRole(page.request, "race_secretary");
  });

  test("combined race: empty, then overall, category and U23 tables (#392)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const api = page.request;
    const { meetingId, raceId, riders } = await seedRace(api, "E2E Category Split", {
      discipline: "scratch",
      distanceValue: 10,
      distanceUnit: "km",
      raceGroup: "Elite & U23 & Junior Men",
      categories: ["elite-men", "u23-men", "junior-men"],
    });
    const links = page.locator(".shell__nav").getByRole("link");
    await page.goto(`/meetings/${meetingId}/races/${raceId}/results`);
    await expect(page.getByTestId("results-empty")).toHaveText("No results yet for this race.");
    await checkPage(page, testInfo, { name: "results-empty", keyControls: [links], errors });

    await call(api, "put", `/races/${raceId}/finish-order`, {
      entries: riders.map((entryId, i) => ({ entryId, position: i + 1 })),
      version: 0,
    });
    await setStatus(api, raceId, "provisional");
    await page.reload();
    for (const id of [
      "results-overall-table",
      "results-category-table-elite-men",
      "results-sub-table-u23-men",
      "results-category-table-junior-men",
    ]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    const headings = page.getByTestId("results-review-page").locator("h1, h2, h3");
    for (const heading of await headings.all()) await expectWithinViewportWidth(page, heading);
    await checkPage(page, testInfo, { name: "results-combined", keyControls: [links], errors });
  });
});
