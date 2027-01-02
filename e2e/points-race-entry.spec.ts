import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

const { meetingId, pointsRaceId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

test.describe("Points Race entry screens (#33)", () => {
  test("enter a sprint and the final-lap order, then see points", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    // Judge Referee may enter places and record lap gains and losses (SPEC.md 5.6).
    const switchRole = async (role: string) => {
      await page.goto("/");
      const status = await page.evaluate(async (target) => {
        const response = await fetch("/api/v1/admin/demo/switch-role", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: target }),
        });
        return response.status;
      }, role);
      expect(status).toBe(200);
    };
    await switchRole("judge_referee");
    try {
      await runEntry();
    } finally {
      await switchRole("race_secretary");
    }

    async function runEntry() {
      await page.goto(`/meetings/${meetingId}/races/${pointsRaceId}/points-entry`);
      await expect(page.getByTestId("points-race-status")).toContainText("racing");

      // Sprint 1: tap three riders into places 1 to 3.
      // Both viewport projects share one server, so start from empty places.
      await page.getByRole("button", { name: "Clear places" }).first().click();
      const sprintPad = page.getByTestId("sprint-1-pad");
      // Both viewport projects share one server, so each enters a different order.
      const sprintOrder =
        testInfo.project.name === "phone-375" ? ["13", "11", "12"] : ["12", "13", "11"];
      for (const n of sprintOrder) {
        await sprintPad.getByRole("button", { name: new RegExp(`Rider ${n} `) }).click();
      }
      await expect(page.getByTestId("sprint-1-slot-1")).toContainText(`#${sprintOrder[0]}`);
      await page.getByTestId("sprint-1-save").click();
      await expect(page.getByTestId("points-notice")).toContainText("Sprint 1 saved");
      await expect(page.getByTestId("points-table")).toContainText("Pointsrider13");

      // Final-lap order: four of five riders; the fifth is listed as missing.
      const removeButtons = page.getByRole("button", { name: /^Remove .* from the order$/ });
      while ((await removeButtons.count()) > 0) {
        await removeButtons.first().click();
      }
      const finalPad = page.getByTestId("final-pad");
      for (const n of testInfo.project.name === "phone-375"
        ? ["12", "11", "13", "14"]
        : ["14", "13", "11", "12"]) {
        await finalPad.getByRole("button", { name: new RegExp(`Rider ${n} `) }).click();
      }
      await expect(page.getByTestId("final-missing")).toContainText("#15");
      await page.getByTestId("final-save").click();
      await expect(page.getByTestId("points-notice")).toContainText("Final-lap order saved");

      await checkPage(page, testInfo, {
        name: "points-race-entry",
        keyControls: [
          page.getByTestId("sprint-1-slot-1"),
          page.getByTestId("final-pad").getByRole("button").first(),
          page.getByTestId("lap-gain"),
          page.getByTestId("points-provisional"),
        ],
        errors,
      });

      // Incomplete order: moving to provisional warns and lists the missing rider.
      // The 409 is logged by the browser, so this runs after the page check. Not acknowledged here, so the race stays racing for the other viewport project.
      await page.getByTestId("points-provisional").click();
      await expect(page.getByTestId("points-notice")).toContainText("missing 1 rider");
      await expect(page.getByTestId("points-provisional-anyway")).toBeVisible();
    }
  });
});
