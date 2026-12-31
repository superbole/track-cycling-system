import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

const { meetingId, programmeMeetingId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

/** The browser logs a console line for every mocked 4xx/5xx reply; those are intended here. */
const FAILED_RESOURCE = /Failed to load resource/;

const LONG_MESSAGE =
  "Synthetic server problem: this message is deliberately long so that it has to wrap onto several lines on a phone screen without clipping or pushing the page sideways.";

/** Answer matching API calls with a structured error so the inline error states can be shown. */
async function failRequests(page: Page, urlGlob: string, method: string, message = LONG_MESSAGE) {
  await page.route(urlGlob, async (route) => {
    if (route.request().method() !== method) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "internal_error", message } }),
    });
  });
}

/** The element is fully inside the viewport horizontally (not clipped, not scrolled off). */
async function expectWithinViewportWidth(page: Page, locator: Locator) {
  const width = page.viewportSize()?.width ?? 0;
  const box = await locator.boundingBox();
  expect(box, "has a layout box").not.toBeNull();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width + 0.5);
}

/** Smooth scrolling settles after a moment; wait until the element is on screen vertically. */
async function expectInView(page: Page, locator: Locator) {
  const height = page.viewportSize()?.height ?? 0;
  await expect
    .poll(async () => {
      const box = await locator.boundingBox();
      return box !== null && box.y >= 0 && box.y + box.height <= height;
    })
    .toBe(true);
}

test.describe("programme page at phone and big-screen widths", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`/meetings/${programmeMeetingId}/programme`);
    await expect(page.getByRole("heading", { name: /^Programme/ })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Elite Men Points" })).toBeVisible();
  });

  test("simplified Distance column and ridden-distance note (#377)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const table = page.locator(".programme-races");

    await expect(table.getByText("10 km · 40 laps", { exact: true })).toBeVisible();
    // Entered in laps: only the lap count is shown.
    await expect(table.getByText("6 laps", { exact: true })).toBeVisible();
    await expect(table.getByText("1500 m · 6 laps", { exact: true })).toBeVisible();
    const note = table.locator(".programme-ridden-note");
    await expect(note).toHaveCount(1);
    await expect(note).toHaveText("Ridden 1480 m (differs from 6 laps)");

    for (const value of [
      table.getByText("10 km · 40 laps", { exact: true }),
      table.getByText("6 laps", { exact: true }),
      table.getByText("1500 m · 6 laps", { exact: true }),
      note,
    ]) {
      await expectWithinViewportWidth(page, value);
    }

    await checkPage(page, testInfo, {
      name: "programme-distance-column",
      keyControls: [page.getByRole("button", { name: "Add race" })],
      errors,
    });
  });

  test("inline errors beside the control that caused them (#349)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const keyControls = [page.getByRole("button", { name: "Add race" })];
    const options = { keyControls, errors, allowedConsoleErrors: [FAILED_RESOURCE] };

    // Rail and blue band checkbox error.
    await failRequests(page, "**/api/v1/meetings/*", "PATCH");
    await page.getByLabel("Use rail and blue band on start lists").click();
    const railError = page.getByTestId("rail-sides-error");
    await expect(railError).toBeVisible();
    await expectInView(page, railError);
    await expectWithinViewportWidth(page, railError);
    await checkPage(page, testInfo, { ...options, name: "programme-error-rail" });

    // Publish error beside the Publish button.
    await failRequests(page, "**/api/v1/meetings/*/publish", "POST");
    await page.getByRole("button", { name: "Publish programme" }).click();
    const publishError = page.getByTestId("publish-error");
    await expect(publishError).toBeVisible();
    await expectWithinViewportWidth(page, publishError);
    await checkPage(page, testInfo, { ...options, name: "programme-error-publish" });

    // Race row error under the status control (mobile card layout at 375px).
    await failRequests(page, "**/api/v1/races/*/status", "PATCH");
    const status = page.getByLabel("Status for event 1");
    const next = await status.evaluate((element) => {
      const select = element as HTMLSelectElement;
      return (
        Array.from(select.options).find(
          (option) => !option.disabled && option.value !== "cancelled",
        )?.value ?? ""
      );
    });
    expect(next, "an enabled status to switch to").not.toBe("");
    await status.selectOption(next);
    const rowError = page.getByTestId("race-row-error-1");
    await expect(rowError).toBeVisible();
    await expectInView(page, rowError);
    await expectWithinViewportWidth(page, rowError);
    await checkPage(page, testInfo, { ...options, name: "programme-error-row" });

    // Add race form: several field errors, focus moves to the first invalid field.
    await page.getByRole("button", { name: "Add race" }).click();
    const editor = page.getByTestId("race-editor");
    await editor.getByLabel("Event number").fill("1");
    await editor.getByLabel("Group name").fill("");
    await editor.getByLabel("Distance", { exact: true }).fill("");
    await editor.getByRole("button", { name: "Save race" }).click();
    await expect(page.getByTestId("race-event-no-error")).toContainText("already used");
    await expect(page.getByTestId("race-group-error")).toBeVisible();
    await expect(page.getByTestId("race-categories-error")).toBeVisible();
    await expect(page.getByTestId("race-distance-error")).toBeVisible();
    const eventNo = editor.getByLabel("Event number");
    await expect(eventNo).toBeFocused();
    await expectInView(page, eventNo);
    for (const id of [
      "race-event-no-error",
      "race-group-error",
      "race-categories-error",
      "race-distance-error",
    ]) {
      await expectWithinViewportWidth(page, page.getByTestId(id));
    }
    await checkPage(page, testInfo, {
      ...options,
      keyControls: [...keyControls, editor.getByRole("button", { name: "Save race" })],
      name: "programme-error-fields",
    });

    // Cancel panel: required reason, then a server error inside the panel.
    await editor.getByRole("button", { name: "Cancel" }).click();
    await page.getByLabel("Status for event 2").selectOption("cancelled");
    const cancel = page.getByTestId("cancel-dialog");
    await cancel.getByRole("button", { name: "Confirm cancel" }).click();
    await expect(page.getByTestId("cancel-error")).toContainText("required");
    await expect(cancel.getByLabel("Reason (required)")).toBeFocused();
    await expectInView(page, cancel.getByLabel("Reason (required)"));
    await cancel.getByLabel("Reason (required)").fill("Synthetic reason");
    await cancel.getByRole("button", { name: "Confirm cancel" }).click();
    await expect(page.getByTestId("cancel-error")).toContainText("Synthetic server problem");
    await expectWithinViewportWidth(page, page.getByTestId("cancel-error"));
    await checkPage(page, testInfo, {
      ...options,
      keyControls: [...keyControls, cancel.getByRole("button", { name: "Confirm cancel" })],
      name: "programme-error-cancel",
    });
  });

  test("Add several races with a large batch preview (#361)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.getByRole("button", { name: "Add several races" }).click();
    const batch = page.getByTestId("race-batch");
    await expect(batch).toBeVisible();

    for (const group of ["Disciplines", "Categories"]) {
      const boxes = batch.getByRole("group", { name: group }).getByRole("checkbox");
      const count = await boxes.count();
      for (let index = 0; index < count; index += 1) {
        await boxes.nth(index).check();
      }
    }
    for (const discipline of ["points", "scratch", "1500m"]) {
      await batch.locator(`#batch-distance-${discipline}`).fill("10");
    }
    await batch.getByRole("button", { name: "Preview races" }).click();
    const rows = page.locator(".batch-preview-list > li");
    await expect(page.getByTestId("batch-preview")).toBeVisible();
    expect(await rows.count(), "a larger batch (3 disciplines x many categories)").toBeGreaterThan(
      12,
    );

    for (const row of await rows.all()) {
      await expectWithinViewportWidth(page, row);
    }
    await checkPage(page, testInfo, {
      name: "programme-batch-preview",
      keyControls: [
        batch.getByRole("button", { name: "Regenerate preview" }),
        batch.locator(".checkbox-row"),
        batch.getByRole("button", { name: /^Remove / }),
        batch.getByRole("button", { name: /^Save \d+ races$/ }),
        batch.getByLabel("Event number"),
        batch.getByLabel("Group name"),
        batch.getByLabel(/^Distance \(/),
      ],
      errors,
    });
  });

  test("Duplicate opens a prefilled Add race form (#361)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.getByTestId("duplicate-race-1").click();
    const editor = page.getByTestId("race-editor");
    await expect(editor).toBeVisible();
    await expect(editor.getByLabel("Group name")).toHaveValue(/Elite Men Points/);
    await expect(editor.getByLabel("Event number")).toHaveValue("4");

    await checkPage(page, testInfo, {
      name: "programme-duplicate-form",
      keyControls: [
        editor.getByLabel("Event number"),
        editor.getByLabel("Group name"),
        editor.getByRole("button", { name: "Save race" }),
        editor.getByRole("button", { name: "Cancel" }),
      ],
      errors,
    });
  });
});

test.describe("entries page programme hints at phone and big-screen widths", () => {
  test("no programme: order hint, note and Open Programme link (#375)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/entries`);
    const hint = page.getByTestId("entries-order-hint");
    await expect(hint).toContainText("Recommended order");
    await expect(page.getByTestId("entries-programme-link")).toBeVisible();
    await expectWithinViewportWidth(page, hint);

    await page.getByTestId("entries-add").click();
    const note = page.getByTestId("entry-events-no-programme");
    await expect(note).toBeVisible();
    await expect(note.getByRole("link", { name: "Open Programme" })).toBeVisible();
    await expectWithinViewportWidth(page, note);

    await checkPage(page, testInfo, {
      name: "entries-no-programme-hints",
      keyControls: [
        page.getByTestId("entries-programme-link"),
        page.getByTestId("entry-rider-form").locator(".form__check"),
      ],
      errors,
    });
  });

  test("programme without a race for the category (#375)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${programmeMeetingId}/entries`);
    await page.getByTestId("entries-add").click();
    await page.locator("#entry-gender").selectOption("W");
    await page.locator("#entry-category").selectOption("elite-women");
    const hint = page.getByTestId("entry-events-none-for-category");
    await expect(hint).toBeVisible();
    await expectWithinViewportWidth(page, hint);

    await checkPage(page, testInfo, {
      name: "entries-no-race-for-category",
      keyControls: [page.locator("#entry-category"), page.locator("#entry-gender")],
      errors,
    });
  });

  test("stored event with no matching race is marked (#375)", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${programmeMeetingId}/entries`);
    await page.getByRole("button", { name: "Edit" }).first().click();
    const marker = page.getByTestId("entry-event-unmatched-scratch");
    await expect(marker).toContainText("(no matching race in the programme)");
    await expectWithinViewportWidth(page, marker);
    await expect(page.getByTestId("entry-event-unmatched-points")).toHaveCount(0);

    await checkPage(page, testInfo, {
      name: "entries-unmatched-event-marker",
      keyControls: [page.getByTestId("entry-rider-form").locator(".form__check")],
      errors,
    });
  });
});
