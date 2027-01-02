import { expect, test } from "@playwright/test";
import { checkPage, expectWithinViewportWidth, trackConsoleErrors } from "./checks";
import { createDraftMeeting, createEntry, createRace } from "./helpers";

test("Entries form: connected, reconnecting and offline (#431)", async ({
  page,
  context,
}, testInfo) => {
  const errors = trackConsoleErrors(page);
  const { meetingId } = await createDraftMeeting(page.request, "E2E Connection States");
  await createRace(page.request, meetingId, { eventNo: 1, raceGroup: "Elite Men Scratch" });
  await createEntry(page.request, meetingId, "21");
  await page.goto(`/meetings/${meetingId}/entries`);
  const pill = page.getByTestId("connection-indicator");
  const banner = page.getByTestId("offline-not-saved").first();
  const form = page.getByTestId("entry-rider-form");
  const check = async (name: string) => {
    await expectWithinViewportWidth(page, pill);
    // Scrolled to the end, the pill leaves the last button of the page free.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const overlap = await pill.evaluate((el) => {
      const a = el.getBoundingClientRect();
      return Array.from(document.querySelectorAll("button, a, input, select")).filter((control) => {
        const b = control.getBoundingClientRect();
        return (
          b.width > 0 &&
          a.left < b.right &&
          b.left < a.right &&
          a.top < b.bottom &&
          b.top < a.bottom
        );
      }).length;
    });
    expect(overlap, "controls under the pill at the end of the page").toBe(0);
    await checkPage(page, testInfo, {
      name,
      keyControls: [form.getByRole("button")],
      errors,
      allowedConsoleErrors: [/Failed to load resource|net::ERR/],
    });
  };

  await expect(pill).toHaveText("Connected");
  await page.getByRole("button", { name: /^Edit/ }).first().click();
  await page.getByLabel("Last name").fill("Draftname");
  await check("entries-connected");

  try {
    await context.setOffline(true);
    await expect(pill).toHaveText("Offline — results are not saved");
    await expect(banner).toContainText("Offline — not saved");
    const marker = page.getByTestId("entry-draft-marker");
    await expect(marker).toBeVisible();
    await marker.scrollIntoViewIfNeeded();
    await expectWithinViewportWidth(page, banner);
    // The banner and the draft marker can show together without covering each other.
    await page.evaluate(() => window.scrollTo(0, 0));
    const [a, b] = [await banner.boundingBox(), await marker.boundingBox()];
    expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 1);
    await check("entries-offline-draft");

    // The network is back, but the server does not answer yet.
    await page.route(/\/events\?/, (route) => route.abort("connectionreset"));
    await context.setOffline(false);
    await expect(pill).toHaveText("Reconnecting…", { timeout: 20_000 });
    await expectWithinViewportWidth(page, pill);
    await page.screenshot({
      path: `e2e-results/screenshots/${testInfo.project.name}-entries-reconnecting.png`,
    });
  } finally {
    await page.unroute(/\/events\?/);
    await context.setOffline(false);
  }
  await expect(pill).toHaveText("Connected", { timeout: 30_000 });
  await expect(page.getByLabel("Last name")).toHaveValue("Draftname");
});
