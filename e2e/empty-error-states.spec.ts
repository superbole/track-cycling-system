import { expect, test, type Page } from "@playwright/test";
import { checkPage, expectWithinViewportWidth, trackConsoleErrors } from "./checks";
import { createDraftMeeting } from "./helpers";
import { switchRole } from "./race-helpers";

const LONG =
  "The server could not finish this request just now. Nothing was changed. Wait a moment and try again.";

async function refuse(page: Page, pattern: RegExp, method: string) {
  await page.route(pattern, (route) =>
    route.request().method() === method
      ? route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "e2e_forced", message: LONG } }),
        })
      : route.fallback(),
  );
}

test.describe("empty and error states of the officials' pages (#386)", () => {
  test.afterEach(async ({ page }) => {
    await switchRole(page.request, "race_secretary");
  });

  const open = async (page: Page, name: string, path: string) => {
    const { meetingId } = await createDraftMeeting(page.request, name);
    await switchRole(page.request, "pc");
    await page.goto(`/meetings/${meetingId}/${path}`);
  };
  const allowed = [/503/];

  test("records and records mapping", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await open(page, "E2E Empty Records", "records");
    // The empty text shows once.
    await expect(page.getByText(/No records imported yet/)).toHaveCount(1);
    const mappingLink = page.getByRole("link", { name: "Category mapping" });
    await checkPage(page, testInfo, { name: "empty-records", keyControls: [mappingLink], errors });

    await mappingLink.click();
    const select = page.getByLabel("Record category for Elite Men");
    await expect(select).toBeVisible();
    await checkPage(page, testInfo, {
      name: "empty-records-mapping",
      keyControls: [select, page.getByRole("button", { name: "Save mapping" })],
      errors,
    });

    await refuse(page, /\/records\/mapping$/, "GET");
    await page.reload();
    const message = page.getByText(LONG);
    await expectWithinViewportWidth(page, message);
    await checkPage(page, testInfo, {
      name: "error-records-mapping-load",
      keyControls: [page.getByRole("link", { name: "Back to records" })],
      errors,
      allowedConsoleErrors: allowed,
    });
  });

  test("officials and login codes", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await open(page, "E2E Empty Officials", "officials");
    const mint = page.getByTestId("slot-mint");
    await expectWithinViewportWidth(page, page.getByTestId("officials-empty"));
    await expect(page.getByTestId("slot-code")).toHaveCount(0);
    await checkPage(page, testInfo, { name: "empty-officials", keyControls: [mint], errors });

    await refuse(page, /\/slot-codes$/, "POST");
    await mint.click();
    const message = page.getByTestId("slot-error");
    await expect(message).toContainText(LONG);
    await expectWithinViewportWidth(page, message);
    await checkPage(page, testInfo, {
      name: "error-officials-codes",
      keyControls: [mint],
      errors,
      allowedConsoleErrors: allowed,
    });
  });

  test("entries list and rider form", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await open(page, "E2E Empty Entries", "entries");
    await expectWithinViewportWidth(page, page.getByTestId("entries-empty"));
    const add = page.getByTestId("entries-add");
    await checkPage(page, testInfo, { name: "empty-entries", keyControls: [add], errors });

    // Names made of spaces pass the browser's own check, so the form marks them itself.
    await add.click();
    const form = page.getByTestId("entry-rider-form");
    await form.getByLabel(/race number/i).fill("5");
    await form.getByLabel("First name").fill("  ");
    await form.getByLabel("Last name").fill("  ");
    await page.locator("#entry-gender").selectOption("M");
    await page.locator("#entry-category").selectOption("elite-men");
    await form.getByRole("button", { name: "Add entry" }).click();
    const invalid = form.locator('input[aria-invalid="true"]');
    await expect(invalid).toHaveCount(1);
    await expect(invalid).toBeFocused();
    const message = page.getByTestId("entry-form-error");
    await expect(message).toHaveText("Enter a first name.");
    await expectWithinViewportWidth(page, message);
    await checkPage(page, testInfo, {
      name: "error-rider-form",
      keyControls: [invalid, form.getByRole("button")],
      errors,
    });
  });

  test("programme import", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await open(page, "E2E Empty Import", "programme/import");
    const dryRun = page.getByTestId("dry-run-import");
    await expect(dryRun).toBeDisabled();
    await expect(page.getByTestId("commit-import")).toBeDisabled();
    await checkPage(page, testInfo, {
      name: "empty-programme-import",
      keyControls: [dryRun, page.getByTestId("commit-import")],
      errors,
    });

    await refuse(page, /\/programme\/import/, "POST");
    await page.getByTestId("programme-file").setInputFiles({
      name: "synthetic.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("event_no,discipline\n1,scratch"),
    });
    await dryRun.click();
    const message = page.getByTestId("import-message");
    await expect(message).toContainText(LONG);
    await expectWithinViewportWidth(page, message);
    await checkPage(page, testInfo, {
      name: "error-programme-import",
      keyControls: [dryRun],
      errors,
      allowedConsoleErrors: allowed,
    });
  });
});
