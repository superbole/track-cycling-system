import { expect, test, type Page } from "@playwright/test";
import { checkPage, trackConsoleErrors } from "./checks";
import { createDraftMeeting } from "./helpers";

/** A synthetic logo: a coloured box with a word in it, drawn by the browser itself. */
async function logoPng(page: Page, text: string, colour: string): Promise<Buffer> {
  const drawing = await page.context().newPage();
  await drawing.setContent(
    `<div id="l" style="width:240px;height:80px;background:${colour};color:white;font:bold 32px sans-serif;display:grid;place-items:center">${text}</div>`,
  );
  const png = await drawing.locator("#l").screenshot();
  await drawing.close();
  return png;
}

test("sets the event name, colours, logo and sponsors (#272)", async ({ page }, testInfo) => {
  const errors = trackConsoleErrors(page);
  const { meetingId } = await createDraftMeeting(page.request, "E2E Branding");
  await page.goto(`/meetings/${meetingId}/branding`);

  await expect(page.getByTestId("branding-no-sponsors")).toBeVisible();
  await page.getByTestId("branding-save-logo").click();
  await expect(page.getByTestId("branding-logo-error")).toHaveText("Choose an image first.");

  await page.getByTestId("branding-event-name").fill("Synthetic Track Cup");
  await page.getByTestId("branding-use-colours").check();
  await page.getByTestId("branding-primary").fill("#102a5c");
  await page.getByTestId("branding-accent").fill("#15306a");
  await expect(page.getByTestId("branding-contrast")).toBeVisible();
  await expect(page.getByTestId("branding-save-details")).toBeDisabled();
  await page.getByTestId("branding-accent").fill("#ffd23f");
  await page.getByTestId("branding-save-details").click();
  await expect(page.getByTestId("branding-details-saved")).toBeVisible();

  await page.getByTestId("branding-logo-file").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: await logoPng(page, "CUP", "#7a1f3d"),
  });
  await page.getByTestId("branding-save-logo").click();
  await expect(page.getByTestId("branding-logo-saved")).toBeVisible();

  for (const [name, colour] of [
    ["Sponsor One", "#14532d"],
    ["Sponsor Two", "#7c2d12"],
  ] as const) {
    await page.getByTestId("branding-sponsor-name").fill(name);
    await page.getByTestId("branding-sponsor-file").setInputFiles({
      name: "sponsor.png",
      mimeType: "image/png",
      buffer: await logoPng(page, name, colour),
    });
    await page.getByTestId("branding-add-sponsor").click();
    await expect(page.getByTestId("branding-sponsors")).toContainText(name);
  }
  await page.getByRole("button", { name: "Move Sponsor Two up" }).click();
  await expect(page.getByTestId("branding-sponsors").locator("li").first()).toContainText(
    "Sponsor Two",
  );

  // Everything is on the server, and the images load under the page's security policy.
  await page.reload();
  await expect(page.getByTestId("branding-event-name")).toHaveValue("Synthetic Track Cup");
  await expect(page.getByTestId("branding-sponsors").locator("li")).toHaveCount(2);
  await expect
    .poll(() =>
      page
        .locator("img.branding__image")
        .evaluateAll((imgs) => imgs.map((img) => (img as HTMLImageElement).naturalWidth > 0)),
    )
    .toEqual([true, true, true]);

  await checkPage(page, testInfo, {
    name: "branding",
    keyControls: [
      page.getByTestId("branding-save-details"),
      page.getByRole("button", { name: "Remove Sponsor One" }),
    ],
    errors,
  });

  // The same branding on the live screen (#273).
  await page.getByRole("link", { name: "Live screen" }).click();
  await expect(page.getByTestId("live-meeting")).toHaveText("Synthetic Track Cup");
  await expect(page.getByTestId("live-brand")).toHaveCSS("background-color", "rgb(16, 42, 92)");
  await expect(page.getByTestId("live-sponsors").locator("img")).toHaveCount(2);
  await checkPage(page, testInfo, {
    name: "live-screen-branded",
    keyControls: [page.getByTestId("live-brand"), page.getByTestId("live-sponsors")],
    errors,
  });
});
