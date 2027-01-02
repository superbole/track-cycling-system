import { expect, test, type Page } from "@playwright/test";
import { checkPage, trackConsoleErrors } from "./checks";
import { call, seedRace, setStatus, switchRole } from "./race-helpers";

/** The browser logs a line for each 409 these tests provoke on purpose. */
const PROVOKED_409 = [/Failed to load resource.*409/];

const resultsUrl = (meetingId: string, raceId: string) =>
  `/meetings/${meetingId}/races/${raceId}/results`;

/** Every control in the Race state panel, for the tap-target check. */
const panelButtons = (page: Page) => page.getByTestId("signoff-panel").getByRole("button");

test.describe("PC review, sign-off and reopen (#38, #468)", () => {
  test.afterEach(async ({ page }) => {
    await switchRole(page.request, "race_secretary");
  });

  test("1500m: record flag and gaps, official, reopen, correct, sign off again", async ({
    page,
  }, testInfo) => {
    const api = page.request;
    const errors = trackConsoleErrors(page);
    const check = (name: string, keyControls = [panelButtons(page)]) =>
      checkPage(page, testInfo, {
        name,
        keyControls,
        errors,
        allowedConsoleErrors: PROVOKED_409,
      });
    const { meetingId, raceId, riders } = await seedRace(api, "E2E Sign-off 1500", {
      discipline: "1500m",
      distanceValue: 1500,
      distanceUnit: "m",
    });
    // Rider 34 is left without a place: a gap the official must confirm.
    await call(api, "put", `/races/${raceId}/finish-order`, {
      entries: riders.slice(0, 3).map((entryId, i) => ({ entryId, position: i + 1 })),
      version: 0,
    });
    await call(api, "put", `/races/${raceId}/winner-time`, { overallMs: 109_800, version: 0 });
    await setStatus(api, raceId, "provisional");

    await page.goto(`/meetings/${meetingId}/live`);
    await expect(page.getByTestId("live-banner")).toHaveText("PROVISIONAL");

    // A Judge sees the state but cannot sign off.
    await switchRole(api, "judge");
    await page.goto(resultsUrl(meetingId, raceId));
    await expect(page.getByTestId("race-state")).toContainText("Provisional");
    await expect(page.getByTestId("sign-off-button")).toHaveCount(0);

    await switchRole(api, "judge_referee");
    await page.reload();
    await expect(page.getByTestId("record-pending")).toBeVisible();
    await expect(page.getByTestId("review-finish-missing")).toContainText("#34");
    await page.getByTestId("confirm-records").check();
    await check("signoff-provisional");

    await page.getByTestId("sign-off-button").click();
    await expect(page.getByTestId("signoff-gaps")).toContainText("34 Reviewrider34");
    await expect(page.getByTestId("sign-off-button")).toBeDisabled();
    await check("signoff-gaps");
    await page.getByTestId("confirm-gaps").check();
    await page.getByTestId("sign-off-button").click();
    await expect(page.getByTestId("race-state")).toHaveAttribute("data-state", "official");
    await expect(page.getByTestId("results-overall-table")).toContainText(
      "National record broken (signed off)",
    );
    // Only the PC reopens.
    await expect(page.getByTestId("reopen-button")).toHaveCount(0);

    await switchRole(api, "pc");
    await page.reload();
    await expect(page.getByTestId("reopen-button")).toBeDisabled();
    await expect(page.getByTestId("correct-finish")).toHaveCount(0);
    await page.getByTestId("reopen-reason").fill("Rider 34 finished fourth");
    await check("signoff-official", [panelButtons(page), page.getByTestId("reopen-reason")]);
    await page.getByTestId("reopen-button").click();
    await expect(page.getByTestId("race-state")).toHaveAttribute("data-state", "corrected");

    // The entry screen asks for the reason too, and saves nothing without it (#482).
    await page.goto(`/meetings/${meetingId}/races/${raceId}/finish-order`);
    await page.getByTestId(`finish-order-add-${riders[3]}`).click();
    await page.getByTestId("finish-order-save").click();
    await expect(page.getByTestId("correction-reason")).toBeFocused();
    await check("finish-order-reason", [page.getByTestId("correction-reason")]);
    await page.evaluate(() => localStorage.clear());
    await page.goto(resultsUrl(meetingId, raceId));

    await page.getByTestId("correct-finish").click();
    await page.getByTestId("order-editor-add").selectOption(riders[3]!);
    await expect(page.getByTestId("correction-finish-save")).toBeDisabled();
    await page.getByTestId("correction-finish-reason").fill("Added from the judges' sheet");
    await check("signoff-corrected", [
      panelButtons(page),
      page.getByTestId("correction-finish").getByRole("button"),
    ]);
    await page.getByTestId("correction-finish-save").click();
    await expect(page.getByTestId("correct-finish")).toBeVisible();
    await expect(page.getByTestId("review-finish-missing")).toHaveCount(0);

    await page.getByTestId("back-to-provisional-button").click();
    await expect(page.getByTestId("race-state")).toContainText("Provisional");
    await page.getByTestId("sign-off-button").click();
    await expect(page.getByTestId("race-state")).toHaveAttribute("data-state", "official");

    await page.goto(`/meetings/${meetingId}/live`);
    await expect(page.getByTestId("live-banner")).toHaveText("OFFICIAL");
  });

  test("Points Race: review sections and corrections with a reason", async ({ page }, testInfo) => {
    const api = page.request;
    const errors = trackConsoleErrors(page);
    const { meetingId, raceId, riders } = await seedRace(api, "E2E Review Points", {
      discipline: "points",
      distanceValue: 10,
      distanceUnit: "km",
    });
    await call(api, "put", `/races/${raceId}/sprints/1`, {
      firstEntryId: riders[0],
      secondEntryId: riders[1],
      thirdEntryId: null,
      fourthEntryId: null,
      version: 0,
    });
    await call(api, "post", `/races/${raceId}/lap-events`, { entryId: riders[3], delta: 1 });
    await call(api, "put", `/races/${raceId}/final-lap-order`, { entryIds: riders, version: 0 });
    await setStatus(api, raceId, "provisional");

    await page.goto(resultsUrl(meetingId, raceId));
    const firstRow = page.getByTestId("results-overall-table").locator("tbody tr").first();
    await expect(firstRow).toContainText("34");
    await expect(page.getByTestId("review-laps")).toContainText("#34");

    await page.getByTestId("correct-sprint").click();
    await page.getByTestId("correction-sprint-place-3").selectOption(riders[2]!);
    await page.getByTestId("correct-status").click();
    await page.getByTestId("correct-lap").click();
    await checkPage(page, testInfo, {
      name: "review-points-corrections",
      keyControls: [
        page.getByTestId("correction-sprint").getByRole("combobox"),
        page.getByTestId("correction-sprint").getByRole("button"),
        page.getByTestId("correction-lap").getByRole("button"),
      ],
      errors,
    });
    await page.getByTestId("correction-sprint-reason").fill("Judge's sheet");
    await page.getByTestId("correction-sprint-save").click();
    await expect(page.getByTestId("correct-sprint")).toBeVisible();
    await expect(page.getByTestId("review-sprints")).toContainText("#33");

    // A disqualification changes the places at once.
    await page.getByTestId("correction-status-rider").selectOption(riders[3]!);
    await page.getByTestId("correction-status-code").selectOption("DSQ");
    await page.getByTestId("correction-status-reason").fill("Jury decision");
    await page.getByTestId("correction-status-save").click();
    await expect(page.getByTestId("review-entries")).toContainText("DSQ");
    await expect(firstRow).toContainText("31");

    await page.getByTestId("sign-off-button").click();
    await expect(page.getByTestId("race-state")).toHaveAttribute("data-state", "official");
  });
});
