import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";
import { switchRole } from "./race-helpers";

const seed = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;
const meeting = `/meetings/${seed.meetingId}`;
const points = `${meeting}/races/${seed.pointsRaceId}`;
const scratch = `${meeting}/races/${seed.scratchRaceId}`;

test.describe("default theme on the main officials' screens (#388)", () => {
  test.afterEach(async ({ page }) => {
    await switchRole(page.request, "race_secretary");
  });

  for (const [name, path] of [
    ["home", "/"],
    ["entries", `${meeting}/entries`],
    ["officials", `${meeting}/officials`],
    ["branding", `${meeting}/branding`],
    ["programme", `/meetings/${seed.programmeMeetingId}/programme`],
    ["records", `${meeting}/records`],
    ["start-list", `${points}/start-list`],
    ["points-entry", `${points}/points-entry`],
    ["finish-order", `${scratch}/finish-order`],
    ["results", `${points}/results`],
    ["live", `${meeting}/live`],
    ["admin-home", "/admin"],
    ["audit", "/admin/audit"],
  ] as const) {
    test(name, async ({ page }, testInfo) => {
      const errors = trackConsoleErrors(page);
      await switchRole(page.request, "pc");
      await page.goto(path);
      await expect(page.getByRole("heading").first()).toBeVisible();
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
      // Contrast and sideways scrolling are part of the shared check.
      await checkPage(page, testInfo, { name: `theme-${name}`, keyControls: [], errors });

      // Small buttons are still a full tap target both ways (SPEC.md 6.5).
      const tooSmall = await page.locator(".button--small").evaluateAll((buttons) =>
        buttons
          .map((button) => ({ text: button.textContent, box: button.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
          .map(({ text, box }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`),
      );
      expect(tooSmall).toEqual([]);

      // Only main actions are filled; the other buttons are outlined with a line that shows.
      const outlined = page.locator(".button--ghost, .button--secondary");
      const wrong = await outlined.evaluateAll((buttons) =>
        buttons
          .filter((button) => {
            const style = getComputedStyle(button);
            return (
              style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
              style.borderTopStyle !== "solid" ||
              parseFloat(style.borderTopWidth) < 1
            );
          })
          .map((button) => button.textContent),
      );
      expect(wrong).toEqual([]);
    });
  }
});
