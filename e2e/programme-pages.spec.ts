import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import {
  checkPage,
  expectNoSidewaysScroll,
  expectWithinViewportWidth,
  trackConsoleErrors,
} from "./checks";
import { createDraftMeeting, createRace } from "./helpers";

const { programmeMeetingId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

/** Answers a mutating programme call with a structured API error (SPEC.md 6.1 envelope). */
async function failWith(page: Page, urlPattern: RegExp, status: number, message: string) {
  await page.route(urlPattern, (route) => {
    if (route.request().method() === "GET") {
      return route.fallback();
    }
    return route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "e2e_forced", message } }),
    });
  });
}

async function expectInViewport(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect(box, `${selector} has a layout box`).not.toBeNull();
  // Focus handling scrolls the error or its field into view (#349).
  const top = await page
    .locator(selector)
    .first()
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThan(height);
}

test.describe("programme inline errors (#349)", () => {
  test("field, rail, row, publish and cancel errors stay readable", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const { meetingId } = await createDraftMeeting(page.request, "E2E Programme Errors");
    for (let eventNo = 1; eventNo <= 3; eventNo += 1) {
      await createRace(page.request, meetingId, { eventNo, raceGroup: `Group ${eventNo}` });
    }
    await page.goto(`/meetings/${meetingId}/programme`);
    await expect(page.getByTestId("programme-page")).toBeVisible();

    // Under a field: duplicate event number, then focus lands on the first invalid field.
    await page.getByRole("button", { name: "Add race", exact: true }).click();
    const editor = page.getByTestId("race-editor");
    await editor.getByLabel("Event number", { exact: true }).fill("1");
    await editor.getByRole("button", { name: /^save/i }).click();
    const fieldError = page.getByTestId("race-event-no-error");
    await expect(fieldError).toContainText("already used");
    await expectInViewport(page, '[data-testid="race-event-no-error"]');
    await expectWithinViewportWidth(page, fieldError);
    await checkPage(page, testInfo, {
      name: "programme-field-error",
      keyControls: [fieldError],
      errors,
    });

    // Beside Publish.
    await failWith(page, /\/api\/v1\/meetings\/[^/]+\/publish$/, 409, "Publish was refused.");
    await page.getByRole("button", { name: "Publish programme" }).click();
    const publishError = page.getByTestId("publish-error");
    await expect(publishError).toContainText("Publish was refused.");
    await expectWithinViewportWidth(page, publishError);

    // Under the rail and blue band checkbox.
    await failWith(
      page,
      new RegExp(`/api/v1/meetings/${meetingId}$`),
      409,
      "Start list setting could not be saved.",
    );
    await page.getByLabel("Use rail and blue band on start lists").click();
    const railError = page.getByTestId("rail-sides-error");
    await expect(railError).toContainText("could not be saved");
    await expectWithinViewportWidth(page, railError);

    // Under a race row (mobile card layout at 375px).
    await failWith(page, /\/api\/v1\/races\/[^/]+\/status$/, 409, "Status change refused.");
    await page.getByLabel("Status for event 2").selectOption("start_list");
    const rowError = page.getByTestId("race-row-error-2");
    await expect(rowError).toContainText("Status change refused.");
    await expectWithinViewportWidth(page, rowError);

    // Inside the cancel panel.
    await page.getByLabel("Status for event 3").selectOption("cancelled");
    const cancelDialog = page.getByTestId("cancel-dialog");
    await cancelDialog.getByRole("button", { name: "Confirm cancel" }).click();
    const cancelError = page.getByTestId("cancel-error");
    await expect(cancelError).toContainText("Cancel reason is required.");
    await expectInViewport(page, '[data-testid="cancel-error"]');
    await expectWithinViewportWidth(page, cancelError);

    await checkPage(page, testInfo, {
      name: "programme-inline-errors",
      keyControls: [cancelDialog.getByRole("button", { name: "Confirm cancel" })],
      errors: errors.filter((message) => !message.includes("409")),
    });
  });
});

test.describe("programme batch and duplicate (#361)", () => {
  test("Add several races preview with a large batch, then Duplicate", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const { meetingId } = await createDraftMeeting(page.request, "E2E Programme Batch");
    await createRace(page.request, meetingId, { eventNo: 1, raceGroup: "Seed group" });
    await page.goto(`/meetings/${meetingId}/programme`);

    await page.getByRole("button", { name: "Add several races" }).click();
    const panel = page.getByTestId("race-batch");
    await expect(panel).toBeVisible();

    for (const discipline of ["Points Race", "Scratch Race", "1500"]) {
      await panel.getByRole("checkbox", { name: discipline }).check();
    }
    const categoryBoxes = panel
      .locator("fieldset", { hasText: "Categories" })
      .getByRole("checkbox");
    const categoryCount = Math.min(await categoryBoxes.count(), 10);
    for (let index = 0; index < categoryCount; index += 1) {
      await categoryBoxes.nth(index).check();
    }
    for (const discipline of ["Points Race", "Scratch Race", "1500"]) {
      await panel.getByLabel(`Distance for ${discipline}`).fill("5");
    }

    const preview = panel.getByRole("button", { name: "Preview races", exact: true });
    await preview.click();
    const rows = page.getByTestId("batch-preview").locator("li");
    await expect(rows).toHaveCount(3 * categoryCount);
    await expectNoSidewaysScroll(page);

    const remove = rows.first().getByRole("button", { name: /^Remove/ });
    const save = page.getByRole("button", { name: /^Save \d+ races$/ });
    await expect(remove).toBeVisible();
    await checkPage(page, testInfo, {
      name: "programme-batch-preview",
      keyControls: [
        panel.locator("label.checkbox-row", { hasText: "Scratch Race" }),
        panel.getByLabel("Distance for Scratch Race"),
        panel.getByRole("button", { name: "Regenerate preview" }),
        rows.first().getByLabel("Event number"),
        remove,
        save,
      ],
      errors,
    });

    await panel.getByRole("button", { name: "Cancel" }).click();
    await expect(panel).toBeHidden();

    // Duplicate prefills the Add race form with the next free event number.
    await page.getByTestId("duplicate-race-1").click();
    const editor = page.getByTestId("race-editor");
    await expect(editor.getByLabel("Group name", { exact: true })).toHaveValue("Seed group");
    await expect(editor.getByLabel("Event number", { exact: true })).toHaveValue("2");
    await checkPage(page, testInfo, {
      name: "programme-duplicate-form",
      keyControls: [
        editor.getByLabel("Event number", { exact: true }),
        editor.getByLabel("Group name", { exact: true }),
        editor.getByRole("button", { name: /^save/i }),
      ],
      errors,
    });
  });
});

test.describe("programme import workflow (#325)", () => {
  test("sample download, valid dry run preview and error table", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const { meetingId } = await createDraftMeeting(page.request, "E2E Programme Import");

    // Draft programme page links to the import page.
    await page.goto(`/meetings/${meetingId}/programme`);
    const importLink = page.getByRole("link", { name: "Import programme" });
    await expect(importLink).toBeVisible();
    await importLink.click();
    await expect(page.getByRole("heading", { name: "Import programme" })).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByTestId("download-sample-programme").click();
    await expect((await download).suggestedFilename()).toBe("sample-programme.csv");

    const sample = await (await page.request.get("/api/v1/programme/sample.csv")).text();
    const header = sample.split(/\r?\n/)[0] ?? "";

    // Valid dry run: the preview includes the "Ridden (m)" column.
    await page.getByTestId("programme-file").setInputFiles({
      name: "sample-programme.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(sample, "utf8"),
    });
    await page.getByTestId("dry-run-import").click();
    const previewTable = page.getByTestId("import-preview");
    await expect(previewTable).toBeVisible();
    await expect(previewTable.getByRole("columnheader", { name: "Ridden (m)" })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await checkPage(page, testInfo, {
      name: "programme-import-preview",
      keyControls: [page.getByTestId("commit-import"), page.getByTestId("dry-run-import")],
      errors,
    });

    // Dry run with row and column errors.
    await page.getByTestId("programme-file").setInputFiles({
      name: "bad-programme.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(`${header}\nx,not-a-discipline,,,-1,furlong\n`, "utf8"),
    });
    await page.getByTestId("dry-run-import").click();
    const errorTable = page.getByTestId("import-errors");
    await expect(errorTable).toBeVisible();
    await expectNoSidewaysScroll(page);
    await checkPage(page, testInfo, {
      name: "programme-import-errors",
      keyControls: [page.getByTestId("dry-run-import")],
      errors,
    });
  });
});

test.describe("programme distance column at phone and big-screen widths", () => {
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

    if (testInfo.project.name === "phone-375") {
      // Card layout: everything in a cell sits beside its label, never under it.
      const misplaced = await table.locator("tbody td").evaluateAll((cells) =>
        cells.flatMap((cell) => {
          const { left, right } = cell.getBoundingClientRect();
          return Array.from(cell.children)
            .filter((child) => child.getClientRects().length > 0 && child.tagName !== "BR")
            .filter((child) => {
              const box = child.getBoundingClientRect();
              return box.left < left + 100 || box.right > right;
            })
            .map((child) => `${cell.getAttribute("data-label")}: ${child.textContent}`);
        }),
      );
      expect(misplaced).toEqual([]);
    } else {
      // The whole table fits on a big screen, Status and Actions included.
      const hidden = await table
        .locator("table")
        .evaluate((el) => el.scrollWidth - (el.parentElement?.clientWidth ?? 0));
      expect(hidden, "columns cut off at the right").toBeLessThanOrEqual(1);
    }

    await checkPage(page, testInfo, {
      name: "programme-distance-column",
      keyControls: [page.getByRole("button", { name: "Add race" })],
      errors,
    });
  });
});

test.describe("entries page programme hints at phone and big-screen widths", () => {
  test("no programme: order hint, note and Open Programme link (#375)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    // A fresh meeting: the seeded demo meeting now has a racing Points Race (#449).
    const { meetingId } = await createDraftMeeting(page.request, "E2E Entries No Programme");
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
    await expectNoSidewaysScroll(page);
    const scratch = page.getByRole("checkbox", { name: /Scratch Race/ });
    await expect(scratch).toBeChecked();

    await checkPage(page, testInfo, {
      name: "entries-unmatched-event-marker",
      keyControls: [page.getByTestId("entry-rider-form").locator(".form__check")],
      errors,
    });

    // The marker is part of the label: a tap on it unticks the event, which then leaves the list.
    await marker.click();
    await expect(scratch).toHaveCount(0);
  });
});
