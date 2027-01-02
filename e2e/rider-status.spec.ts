import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, expectWithinViewportWidth, trackConsoleErrors } from "./checks";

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
        keyControls: [
          panel.getByRole("button", { name: "Apply" }),
          panel.getByRole("combobox"),
          panel.getByRole("textbox"),
          panel.getByRole("spinbutton"),
        ],
        errors,
      });

      // Layout (#437): nothing in a row overlaps or sticks out, and all seven codes are readable.
      const overlaps = await panel.locator("li").evaluateAll((rows) =>
        rows.flatMap((item) => {
          const outer = item.getBoundingClientRect();
          const boxes = Array.from(item.children).map((child) => child.getBoundingClientRect());
          return boxes.flatMap((a, i) => [
            ...(a.left < outer.left + 8 || a.right > outer.right - 8 ? ["edge"] : []),
            ...boxes
              .slice(i + 1)
              .filter(
                (b) =>
                  a.left < b.right - 1 &&
                  b.left < a.right - 1 &&
                  a.top < b.bottom - 1 &&
                  b.top < a.bottom - 1,
              )
              .map(() => "overlap"),
          ]);
        }),
      );
      expect(overlaps).toEqual([]);
      const legend = page.getByTestId("status-legend").locator("dl > div");
      await expect(legend).toHaveCount(7);
      // SPEC.md 4.5: DNS is for the Judge Referee, not the Race Secretary.
      await expect(page.getByTestId("status-legend-DNS")).toContainText("Judge Referee before");
      for (const item of await legend.all()) await expectWithinViewportWidth(page, item);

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
