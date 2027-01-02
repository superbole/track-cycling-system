import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

const { officialLoginUrl } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

// A real official session (Race Secretary from the QR login), not the shared demo admin state.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("home page at phone and big-screen widths", () => {
  test("not-confirmed session banner (#374)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const token = new URLSearchParams(new URL(officialLoginUrl).hash.slice(1)).get("t");
    expect(token, "seeded login link carries a token").toBeTruthy();
    const login = await page.request.post("/api/v1/auth/qr", { data: { token } });
    expect(login.ok()).toBe(true);

    // The home page rechecks the session every 15 s; make that recheck fail with a non-401 error.
    let failRecheck = false;
    await page.route("**/api/v1/auth/me", async (route) => {
      if (!failRecheck) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "unavailable", message: "Service unavailable" } }),
      });
    });
    await page.clock.install();
    await page.goto("/");
    await expect(page.getByText("Signed in to")).toBeVisible();
    await expect(page.getByText("race_secretary")).toHaveCount(0);
    await expect(page.getByTestId("session-unconfirmed")).toHaveCount(0);

    failRecheck = true;
    await page.clock.runFor(15_000);
    const banner = page.getByTestId("session-unconfirmed");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Offline or session not confirmed");
    // The last known session stays visible beneath the banner.
    await expect(page.getByText("Signed in to")).toBeVisible();

    const viewportWidth = page.viewportSize()?.width ?? 0;
    const box = await banner.boundingBox();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewportWidth);

    await checkPage(page, testInfo, {
      name: "home-session-unconfirmed",
      keyControls: [page.getByRole("link", { name: "Entries" })],
      errors,
      allowedConsoleErrors: [/Failed to load resource/],
    });
  });
});
