import { expect, test } from "@playwright/test";
import { checkPage, expectNoSidewaysScroll, expectWithinViewportWidth } from "./checks";
import { createDraftMeeting, issueOfficialLoginUrl, openAsOfficial } from "./helpers";

test.describe("home page session banner (#374)", () => {
  test("not-confirmed banner wraps without sideways scroll", async ({
    page: adminPage,
    browser,
    baseURL,
  }, testInfo) => {
    const { meetingId } = await createDraftMeeting(adminPage.request, "E2E Home Session");
    const loginUrl = await issueOfficialLoginUrl(adminPage.request, meetingId);
    const viewport = adminPage.viewportSize() ?? { width: 375, height: 812 };
    const page = await openAsOfficial(
      browser,
      baseURL ?? "",
      loginUrl,
      viewport,
      viewport.width <= 375,
    );

    // Fake timers so the 15 s session recheck can be triggered at once.
    await page.clock.install();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Your session" })).toBeVisible();
    await expect(page.getByTestId("session-unconfirmed")).toHaveCount(0);

    await page.route("**/api/v1/auth/me", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "internal", message: "Server error" } }),
      }),
    );
    await page.clock.runFor(15_000);

    const banner = page.getByTestId("session-unconfirmed");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Offline or session not confirmed");
    await expect(page.getByText("Synthetic Home Official")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectWithinViewportWidth(page, banner);

    await checkPage(page, testInfo, {
      name: "home-session-unconfirmed",
      keyControls: [banner],
      errors: [],
    });
    await page.context().close();
  });
});
