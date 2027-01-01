import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

const { meetingId, pointsRaceId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

async function switchRole(page: Page, role: string) {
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
}

test.describe("Rider status panel (#35)", () => {
  test("set, change and clear status codes", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    // Judge Referee sets DNF, DSQ, WBC and REL (SPEC.md 5.6).
    await switchRole(page, "judge_referee");
    try {
      await page.goto(`/meetings/${meetingId}/races/${pointsRaceId}/start-list`);
      const panel = page.getByTestId("rider-status-panel");
      await expect(panel).toBeVisible();
      await expect(page.getByTestId("status-legend")).toContainText("WBC");

      // Two projects share one server, so each uses its own rider and ends clean.
      const [first, second] = testInfo.project.name === "phone-375" ? ["11", "12"] : ["13", "14"];
      const row = (n: string) => panel.locator("li", { hasText: `#${n}` });

      // WBC with a note.
      await page.getByLabel(`Status for rider ${first}`).selectOption("WBC");
      await page.getByLabel(`Status note for rider ${first}`).fill("Crash on lap 3");
      await row(first).getByRole("button", { name: "Apply" }).click();
      await expect(row(first).locator("strong")).toHaveText("WBC");

      // REL needs a place.
      await page.getByLabel(`Status for rider ${second}`).selectOption("REL");
      const apply = row(second).getByRole("button", { name: "Apply" });
      await expect(apply).toBeDisabled();
      await page.getByLabel(`Relegated to place for rider ${second}`).fill("4");
      await expect(apply).toBeEnabled();
      await apply.click();
      await expect(row(second).locator("strong")).toHaveText("REL");

      await checkPage(page, testInfo, {
        name: "rider-status",
        keyControls: [panel.getByRole("button", { name: "Apply" })],
        errors,
      });

      // Change WBC to DNF, then clear both.
      await page.getByLabel(`Status for rider ${first}`).selectOption("DNF");
      await row(first).getByRole("button", { name: "Apply" }).click();
      await expect(row(first).locator("strong")).toHaveText("DNF");

      for (const n of [first, second]) {
        await page.getByLabel(`Status for rider ${n}`).selectOption("");
        await row(n).getByRole("button", { name: "Apply" }).click();
        await expect(row(n).locator("strong")).toHaveCount(0);
      }
    } finally {
      await switchRole(page, "race_secretary");
    }
  });
});
