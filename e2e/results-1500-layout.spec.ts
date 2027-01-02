import { expect, test } from "@playwright/test";
import { checkPage, expectWithinViewportWidth, trackConsoleErrors } from "./checks";
import { call, seedRace, setStatus, switchRole } from "./race-helpers";

test.describe("1500m results review: Time, Record and record notes (#422)", () => {
  test.afterEach(async ({ page }) => {
    await switchRole(page.request, "race_secretary");
  });

  for (const race of [
    { name: "pending", distanceValue: 1500, categories: ["elite-men"], note: null },
    {
      name: "combined",
      distanceValue: 1500,
      categories: ["elite-men", "u23-men"],
      note: "Not checked against records: combined race",
    },
    {
      name: "distance",
      distanceValue: 2000,
      categories: ["elite-men"],
      note: "Not checked against records: distance ridden 2000 m",
    },
  ]) {
    test(race.name, async ({ page }, testInfo) => {
      const errors = trackConsoleErrors(page);
      const api = page.request;
      const { meetingId, raceId, riders } = await seedRace(api, `E2E 1500 ${race.name}`, {
        discipline: "1500m",
        distanceValue: race.distanceValue,
        distanceUnit: "m",
        categories: race.categories,
      });
      await call(api, "put", `/races/${raceId}/finish-order`, {
        entries: riders.map((entryId, i) => ({ entryId, position: i + 1 })),
        version: 0,
      });
      await call(api, "put", `/races/${raceId}/winner-time`, { overallMs: 109_800, version: 0 });
      await setStatus(api, raceId, "provisional");
      await page.goto(`/meetings/${meetingId}/races/${raceId}/results`);

      const table = page.getByTestId("results-overall-table");
      await expect(table.getByRole("columnheader", { name: "Time" })).toBeVisible();
      await expect(table.getByRole("columnheader", { name: "Record" })).toBeVisible();
      const note = page.getByTestId(race.note ? "record-check-note" : "record-pending");
      await expect(note).toContainText(race.note ?? "Record? — awaiting sign-off");
      await expectWithinViewportWidth(page, note);

      const record = table.locator('tbody tr:first-child td[data-label="Record"]');
      if (!race.note) await expect(record).toContainText("awaiting sign-off");
      // Readable: no cell cuts off its text, and the last column can be scrolled into view.
      const cut = await table
        .locator("th, td")
        .evaluateAll((cells) => cells.filter((c) => c.scrollWidth > c.clientWidth + 1).length);
      expect(cut).toBe(0);
      await table.locator("tbody tr:first-child td").last().scrollIntoViewIfNeeded();
      await expectWithinViewportWidth(page, table.locator("tbody tr:first-child td").last());

      await checkPage(page, testInfo, {
        name: `results-1500-${race.name}`,
        keyControls: [page.locator(".shell__nav").getByRole("link")],
        errors,
      });
    });
  }
});
