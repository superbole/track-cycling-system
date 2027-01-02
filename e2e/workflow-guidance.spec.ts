import { expect, test, type Locator } from "@playwright/test";
import { checkPage, expectWithinViewportWidth, trackConsoleErrors } from "./checks";
import {
  createDraftMeeting,
  createEntry,
  createRace,
  issueOfficialLoginUrl,
  openAsOfficial,
} from "./helpers";

/** WCAG contrast ratio between an element's text and its own solid background. */
function contrast(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const luminance = (color: string) => {
      const [r, g, b] = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map((part) => {
        const value = Number(part) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    };
    const style = getComputedStyle(element);
    const [low, high] = [luminance(style.color), luminance(style.backgroundColor)].sort(
      (a, b) => a - b,
    );
    return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
  });
}

test.describe("Race Secretary guidance from programme to start lists (#453)", () => {
  test("checklist, publish notices, row counts and empty start lists are readable", async ({
    page: adminPage,
    browser,
    baseURL,
  }, testInfo) => {
    const { meetingId } = await createDraftMeeting(adminPage.request, "E2E Guidance");
    await createRace(adminPage.request, meetingId, { eventNo: 1, raceGroup: "Elite Men" });
    await createRace(adminPage.request, meetingId, {
      eventNo: 2,
      raceGroup: "Junior Men",
      categories: ["junior-men"],
    });
    await createEntry(adminPage.request, meetingId, "1");
    await createEntry(adminPage.request, meetingId, "2");
    const viewport = adminPage.viewportSize() ?? { width: 375, height: 812 };
    const page = await openAsOfficial(
      browser,
      baseURL ?? "",
      await issueOfficialLoginUrl(adminPage.request, meetingId),
      viewport,
      viewport.width <= 375,
    );
    const errors = trackConsoleErrors(page);
    try {
      // Home: the checklist with done, next and remaining steps.
      await page.goto("/");
      const checklist = page.getByTestId("workflow-checklist");
      await expect(checklist.locator('[data-state="done"]').first()).toBeVisible();
      await expect(checklist.locator('[data-state="next"]')).toHaveCount(1);
      await checkPage(page, testInfo, {
        name: "guidance-home",
        keyControls: [checklist.getByRole("link")],
        errors,
      });
      const ticked = checklist.locator('[data-state="done"] .workflow__marker').first();
      expect(await contrast(ticked)).toBeGreaterThanOrEqual(4.5);

      // Programme before publishing: explanation, and each row's Start list link with counts.
      await page.goto(`/meetings/${meetingId}/programme`);
      await expect(page.getByTestId("publish-explainer")).toBeVisible();
      const rowLink = page.getByRole("link", { name: /^Start list/ });
      await expect(rowLink.first()).toContainText("0 riders, 2 to add");
      // One box, not broken across lines with the count cut off.
      expect(await rowLink.first().evaluate((link) => link.getClientRects().length)).toBe(1);
      await expectWithinViewportWidth(page, page.getByTestId("publish-explainer"));
      await checkPage(page, testInfo, {
        name: "guidance-programme-draft",
        keyControls: [rowLink, checklist.getByRole("link")],
        errors,
      });

      // After publishing: confirmation, next step and the bulk dialog.
      await page.getByRole("button", { name: "Publish programme" }).click();
      await expect(page.getByTestId("publish-confirmation")).toBeVisible();
      await expect(page.getByTestId("start-list-next-step")).toBeVisible();
      await page.getByTestId("bulk-populate-open").click();
      const dialog = page.getByTestId("bulk-populate-confirm");
      await expect(dialog).toContainText("Add 2 eligible riders across 1 open start list");
      for (const notice of ["publish-confirmation", "start-list-next-step"]) {
        await expectWithinViewportWidth(page, page.getByTestId(notice));
      }
      await checkPage(page, testInfo, {
        name: "guidance-programme-published",
        keyControls: [dialog.getByRole("button")],
        errors,
      });
      await dialog.getByRole("button", { name: "Cancel" }).click();

      // Empty start lists: with eligible riders, and with none.
      await rowLink.first().click();
      await expect(page.getByTestId("start-list-empty-eligible")).toBeVisible();
      await checkPage(page, testInfo, {
        name: "guidance-start-list-eligible",
        keyControls: [page.getByRole("button", { name: /^Add 2 riders/ })],
        errors,
      });
      await page.goto(`/meetings/${meetingId}/programme`);
      await rowLink.nth(1).click();
      await expect(page.getByTestId("start-list-empty-none")).toBeVisible();
      await checkPage(page, testInfo, {
        name: "guidance-start-list-none",
        keyControls: [page.getByTestId("start-list-empty-none")],
        errors,
      });
    } finally {
      await page.context().close();
    }
  });
});
