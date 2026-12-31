import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

const FAILED_RESOURCE = /Failed to load resource/;

function futureDate(daysFromNow: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

const { meetingId, programmeMeetingId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

test.describe("officials pages at phone and big-screen widths", () => {
  test("records mapping with unavailable-band rows (#319)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/records/mapping`);
    await expect(page.getByRole("heading", { name: "Record category mapping" })).toBeVisible();

    const eliteSelect = page.getByLabel("Record category for Elite Men");
    await expect(eliteSelect).toBeVisible();
    await expect(page.locator("#unavailable-elite-men")).toContainText("was not imported");

    await checkPage(page, testInfo, {
      name: "records-mapping",
      keyControls: [eliteSelect, page.getByRole("button", { name: "Save mapping" })],
      errors,
    });
  });

  test("officials QR sheet with Copy link and Open on this device (#321)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/officials`);
    await page.getByTestId("open-print-sheet").click();
    await expect(page.getByTestId("qr-sheet")).toBeVisible();

    const copy = page.getByTestId("qr-copy-link");
    const open = page.getByTestId("qr-open-here");
    await expect(copy.first()).toBeVisible();
    await expect(open.first()).toBeVisible();

    await checkPage(page, testInfo, {
      name: "officials-qr-sheet",
      keyControls: [copy, open, page.getByRole("button", { name: "Print", exact: true })],
      errors,
    });
  });

  test("rider form race number message and next free suggestion (#324)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/entries`);
    await page.getByTestId("entries-add").click();

    // Seeded rider holds number 1; the next free number is offered while the field is empty.
    const suggestion = page.getByTestId("entry-race-number-suggestion");
    await expect(suggestion).toContainText("Use next free number: 2");
    await suggestion.click();
    await expect(page.getByLabel(/race number/i).first()).toHaveValue("2");

    await page
      .getByLabel(/race number/i)
      .first()
      .fill("1");
    const message = page.getByTestId("entry-race-number-error");
    await expect(message).toContainText("Race number 1 is already used by Sam Sample.");

    await page
      .getByLabel(/race number/i)
      .first()
      .fill("");
    await expect(suggestion).toBeVisible();

    await checkPage(page, testInfo, {
      name: "entries-rider-form",
      keyControls: [suggestion, page.getByLabel(/race number/i).first()],
      errors,
    });
  });

  test("programme import page (#325)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/programme/import`);
    await expect(page.getByRole("heading", { name: "Import programme" })).toBeVisible();

    await checkPage(page, testInfo, {
      name: "programme-import",
      keyControls: [
        page.getByTestId("download-sample-programme"),
        page.getByTestId("programme-file"),
        page.getByTestId("dry-run-import"),
      ],
      errors,
    });
  });
  test("first-run setup QR step actions and sign-in warning (#321)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto("/admin/setup");
    await page.getByLabel("Name").first().fill("E2E Setup Meeting");
    await page.locator("#start-date").fill(futureDate(60));
    await page.locator("#end-date").fill(futureDate(61));
    await page.getByRole("button", { name: /create meeting/i }).click();
    await page.getByRole("button", { name: "Add official" }).click();
    await page.getByTestId("generate-qr").click();
    await expect(page.getByTestId("qr-print")).toBeVisible();

    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByTestId("qr-copy-link").click();
    await expect(page.getByTestId("qr-copy-status")).toHaveText("Copied");
    await expect(page.getByTestId("qr-sign-in-warning")).toContainText("signs this browser in");

    await checkPage(page, testInfo, {
      name: "setup-qr-step",
      keyControls: [
        page.getByTestId("qr-copy-link"),
        page.getByTestId("qr-open-here"),
        page.getByRole("button", { name: "Print", exact: true }),
      ],
      errors,
    });

    // The new actions are print-hidden.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("qr-copy-link")).toBeHidden();
    await expect(page.getByTestId("qr-open-here")).toBeHidden();
  });

  test("QR sheet actions are hidden when printing (#321)", async ({ page }) => {
    await page.goto(`/meetings/${meetingId}/officials`);
    await page.getByTestId("open-print-sheet").click();
    await expect(page.getByTestId("qr-copy-link").first()).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("qr-sheet")).toBeVisible();
    await expect(page.getByTestId("qr-copy-link").first()).toBeHidden();
    await expect(page.getByTestId("qr-open-here").first()).toBeHidden();
  });

  test("edit rider form and server duplicate race number (#324)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/entries`);
    await page.getByRole("button", { name: "Edit" }).first().click();
    const raceNumber = page.locator("#entry-race-number");
    await expect(raceNumber).toHaveValue("1");

    // Another rider cannot hold number 1: edit to an unused number first, then make the
    // server reject it as taken so the server message under the field is shown.
    await page.route("**/api/v1/meetings/*/entries/*", async (route) => {
      if (route.request().method() === "PUT" || route.request().method() === "PATCH") {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "race_number_taken",
              message: "Race number 9 is already used by another rider in this meeting.",
            },
          }),
        });
        return;
      }
      await route.continue();
    });
    await raceNumber.fill("9");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByTestId("entry-race-number-error")).toContainText(
      "Race number 9 is already used by another rider",
    );

    await checkPage(page, testInfo, {
      name: "entries-edit-rider-server-duplicate",
      keyControls: [raceNumber, page.getByRole("button", { name: "Save changes" })],
      errors,
      allowedConsoleErrors: [FAILED_RESOURCE],
    });
  });

  test("programme import dry runs: preview and errors (#325)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/programme/import`);

    const download = page.waitForEvent("download");
    await page.getByTestId("download-sample-programme").click();
    const sample = await readFile((await (await download).path()) ?? "", "utf8");
    expect(sample).toContain("scratch");

    await page.getByTestId("programme-file").setInputFiles({
      name: "programme.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(sample, "utf8"),
    });
    await page.getByTestId("dry-run-import").click();
    await expect(page.getByTestId("import-preview")).toBeVisible();
    await expect(page.getByTestId("import-preview")).toContainText("Ridden (m)");
    await checkPage(page, testInfo, {
      name: "programme-import-preview",
      keyControls: [
        page.getByTestId("download-sample-programme"),
        page.getByTestId("programme-file"),
        page.getByTestId("dry-run-import"),
        page.getByTestId("commit-import"),
      ],
      errors,
    });

    // Break the file: unknown discipline and a bad unit give row and column errors.
    const broken = sample.replace("scratch", "not-a-discipline").replace(",km,", ",furlongs,");
    await page.getByTestId("programme-file").setInputFiles({
      name: "broken.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(broken, "utf8"),
    });
    await page.getByTestId("dry-run-import").click();
    await expect(page.getByTestId("import-errors")).toBeVisible();
    await checkPage(page, testInfo, {
      name: "programme-import-errors",
      keyControls: [page.getByTestId("programme-file"), page.getByTestId("dry-run-import")],
      errors,
    });
  });

  test("draft programme page lists races (#325)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${programmeMeetingId}/programme`);
    await expect(page.getByTestId("programme-page")).toBeVisible();
    await checkPage(page, testInfo, {
      name: "programme-draft-page",
      keyControls: [
        page.getByRole("button", { name: "Add race" }),
        page.getByRole("link", { name: "Import programme" }),
      ],
      errors,
    });
  });
});
