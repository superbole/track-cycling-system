import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

const { meetingId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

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
});
