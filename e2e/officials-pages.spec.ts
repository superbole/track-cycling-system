import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import {
  checkPage,
  expectNoSidewaysScroll,
  expectWithinViewportWidth,
  trackConsoleErrors,
} from "./checks";
import { createDraftMeeting, createEntry, createRace } from "./helpers";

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

  test("issued codes: generate, scan one, and show the rest again (#208)", async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const { meetingId } = await createDraftMeeting(
      page.request,
      `Codes meeting ${testInfo.project.name}`,
    );
    await page.goto(`/meetings/${meetingId}/officials`);
    await page.getByLabel(/Number of slots/).fill("3");
    await page.getByLabel("Label for slot 1").fill("Judge 1");
    await page.getByLabel("Label for slot 2").fill("Judge 2");
    await page.getByLabel("Label for slot 3").fill("Judge 3");
    await page.getByTestId("slot-mint").click();
    const cards = page.getByTestId("slot-code");
    await expect(cards).toHaveCount(3);

    // One phone scans the first code.
    const link = await cards.first().getByTestId("qr-open-here").getAttribute("href");
    const phone = await browser.newContext({
      baseURL: baseURL!,
      storageState: { cookies: [], origins: [] },
    });
    const official = await phone.newPage();
    await official.goto(link!);
    await expect(official).toHaveURL(/\/entries/);
    await phone.close();

    // After leaving the page, the used code has no link any more and the other one still has.
    await page.reload();
    await page.getByTestId("slot-show-issued").click();
    await expect(cards).toHaveCount(3);
    const used = cards.filter({ hasText: "Judge 1" });
    await expect(used).toContainText("In use since");
    await expect(used.getByTestId("qr-copy-link")).toHaveCount(0);
    await expect(cards.filter({ hasText: "Judge 2" }).getByTestId("qr-copy-link")).toBeVisible();

    await expect(page.getByTestId("qr-copy-link")).toHaveCount(2);
    await expect(page.getByTestId("qr-open-here")).toHaveCount(2);

    await checkPage(page, testInfo, {
      name: "officials-issued-codes",
      keyControls: [
        // Every unused code, not only the first (#383).
        page.getByTestId("qr-copy-link"),
        page.getByTestId("qr-open-here"),
        page.getByTestId("slot-reissue"),
        page.getByRole("button", { name: "Print codes" }),
      ],
      errors,
    });

    // Paper shows the unused codes only, without buttons or the form.
    await page.emulateMedia({ media: "print" });
    await expect(cards.filter({ hasText: "Judge 2" })).toBeVisible();
    await expect(used).toBeHidden();
    await expect(page.getByTestId("qr-login-actions").first()).toBeHidden();
    await expect(page.getByTestId("slot-mint")).toBeHidden();
    await page.emulateMedia({ media: "screen" });
  });

  test("a copied login cookie cannot change anything without the device key (#208)", async ({
    page: adminPage,
    browser,
    baseURL,
  }, testInfo) => {
    const { meetingId } = await createDraftMeeting(
      adminPage.request,
      `Device proof meeting ${testInfo.project.name}`,
    );
    await adminPage.goto(`/meetings/${meetingId}/officials`);
    await adminPage.getByTestId("slot-codes-panel").getByRole("combobox").selectOption("pc");
    await adminPage.getByTestId("slot-mint").click();
    const link = await adminPage.getByTestId("qr-open-here").first().getAttribute("href");

    const viewport = adminPage.viewportSize()!;
    const phone = await browser.newContext({
      baseURL: baseURL!,
      viewport,
      storageState: { cookies: [], origins: [] },
    });
    const pc = await phone.newPage();
    await pc.goto(link!);
    await expect(pc).toHaveURL(/\/entries/);

    // The same phone scans a used code by mistake: it keeps the login and the key it has.
    await pc.goto(link!);
    await expect(pc.getByText("already been used on a device")).toBeVisible();

    // The real phone can write.
    await pc.goto(`/meetings/${meetingId}/officials`);
    await pc.getByTestId("slot-mint").click();
    await expect(pc.getByTestId("slot-code")).toHaveCount(1);

    await pc.getByTestId("slot-show-issued").click();
    await expect(pc.getByTestId("qr-copy-link").first()).toBeVisible();

    // Another browser with a copy of the cookie can read, but its writes are refused.
    const thief = await browser.newContext({
      baseURL: baseURL!,
      viewport,
      storageState: { cookies: await phone.cookies(), origins: [] },
    });
    const copy = await thief.newPage();
    await copy.goto(`/meetings/${meetingId}/officials`);
    await copy.getByTestId("slot-show-issued").click();
    await expect(copy.getByTestId("slot-error")).toContainText("could not prove");
    await expect(copy.getByTestId("qr-copy-link")).toHaveCount(0);
    await copy.reload();
    await copy.getByTestId("slot-mint").click();
    const message = copy.getByText("could not prove that the login belongs to it");
    await expect(message).toBeVisible();
    await expect(copy.getByTestId("slot-code")).toHaveCount(0);
    await checkPage(copy, testInfo, {
      name: "officials-device-proof-refused",
      keyControls: [message],
      errors: [],
    });
    await thief.close();
    await phone.close();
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

  test("setup QR step: Copy link, Open on this device, status and warning (#321)", async ({
    page,
    context,
  }, testInfo) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
    const errors = trackConsoleErrors(page);
    await page.goto("/admin/setup");
    await expect(page.getByRole("heading", { name: "First-run setup" })).toBeVisible();

    // Setup defaults are fixed calendar dates; use dates relative to now.
    const day = (offset: number) => {
      const date = new Date();
      date.setUTCDate(date.getUTCDate() + offset);
      return date.toISOString().slice(0, 10);
    };
    await page.getByLabel("Start date").fill(day(40));
    await page.getByLabel("End date").fill(day(41));
    await page.getByRole("button", { name: "Create meeting" }).click();
    await page.getByRole("button", { name: "Add official" }).click();
    await page.getByTestId("generate-qr").click();

    const actions = page.getByTestId("qr-login-actions");
    await expect(actions).toBeVisible();
    await expect(page.getByTestId("qr-sign-in-warning")).toBeVisible();

    const copy = page.getByTestId("qr-copy-link");
    await copy.click();
    await expect(page.getByTestId("qr-copy-status")).toContainText(/Copied|Could not copy/);
    await expectWithinViewportWidth(page, actions);
    await expectNoSidewaysScroll(page);

    await checkPage(page, testInfo, {
      name: "setup-qr-step",
      keyControls: [copy, page.getByTestId("qr-open-here")],
      errors,
    });

    await page.emulateMedia({ media: "print" });
    await expect(actions).toBeHidden();
    await page.emulateMedia({ media: "screen" });
  });

  test("rider form: Edit rider and server duplicate message (#324)", async ({ page }, testInfo) => {
    // Its own meeting: the form only offers events once the category has a race.
    const { meetingId } = await createDraftMeeting(
      page.request,
      `Rider form meeting ${testInfo.project.name}`,
    );
    await createRace(page.request, meetingId, { eventNo: 1, raceGroup: "Elite Men Scratch" });
    await createEntry(page.request, meetingId, "1");

    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/entries`);

    // Edit rider: the used-number message names the other rider.
    const editButton = page.getByRole("button", { name: /^Edit/ }).first();
    await editButton.click();
    const raceNumber = page.getByLabel(/race number/i).first();
    await raceNumber.fill("01");
    await expect(page.getByTestId("entry-race-number-error")).toHaveCount(0);
    await raceNumber.fill("1");
    // Same rider keeps its own number, so no message; "Use next free number" is create-only.
    await expect(page.getByTestId("entry-race-number-suggestion")).toHaveCount(0);
    await expectNoSidewaysScroll(page);

    // Server duplicate message under Race number.
    await page.reload();
    await page.getByTestId("entries-add").click();
    await page.route(`**/api/v1/meetings/${meetingId}/entries`, (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 409,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "race_number_taken", message: "Race number 9 was just taken." },
            }),
          })
        : route.fallback(),
    );
    const form = page.getByTestId("entry-rider-form");
    await form.getByLabel(/race number/i).fill("9");
    await form.getByLabel("First name").fill("Taylor");
    await form.getByLabel("Last name").fill("Example");
    await form
      .locator("select")
      .first()
      .selectOption({ index: 1 })
      .catch(() => undefined);
    await form
      .getByRole("button", { name: /save|add/i })
      .last()
      .click();
    const message = page.getByTestId("entry-race-number-error");
    await expect(message).toContainText("was just taken");
    await expectWithinViewportWidth(page, message);

    await checkPage(page, testInfo, {
      name: "entries-rider-form-server-duplicate",
      keyControls: [form.getByLabel(/race number/i)],
      errors: errors.filter((entry) => !entry.includes("409")),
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
