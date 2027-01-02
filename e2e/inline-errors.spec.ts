import { expect, test, type Locator, type Page } from "@playwright/test";
import { checkPage, expectWithinViewportWidth, trackConsoleErrors } from "./checks";
import { createDraftMeeting, idempotencyKey } from "./helpers";
import { switchRole } from "./race-helpers";

const LONG =
  "The server refused this change because another official saved a newer version a moment ago. Reload the page and try again.";

/** Answers one call with a structured API error (SPEC.md 6.1 envelope). */
async function refuse(page: Page, pattern: RegExp, method: string, status = 409) {
  await page.route(pattern, (route) =>
    route.request().method() === method
      ? route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "e2e_forced", message: LONG } }),
        })
      : route.fallback(),
  );
}

/** The error is fully readable and sits right under the control that caused it. */
async function expectBeside(page: Page, error: Locator, control: Locator) {
  await expect(error).toContainText(LONG);
  await expectWithinViewportWidth(page, error);
  const clipped = await error.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(clipped, "error text is not cut off").toBeLessThanOrEqual(1);
  const colours = await error.evaluate((el) => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = "var(--error)";
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return [getComputedStyle(el).color, expected];
  });
  expect(colours[0], "shown in the error colour").toBe(colours[1]);
  const [a, b] = [await control.boundingBox(), await error.boundingBox()];
  const gap = b!.y - (a!.y + a!.height);
  expect(gap, "distance below the control").toBeGreaterThanOrEqual(0);
  expect(gap, "distance below the control").toBeLessThanOrEqual(150);
}

test.describe("inline errors beside their control (#433)", () => {
  test.afterEach(async ({ page }) => {
    await switchRole(page.request, "race_secretary");
  });

  test("officials: card, editor and confirm panel", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const check = (name: string, keyControls: Locator[]) =>
      checkPage(page, testInfo, { name, keyControls, errors, allowedConsoleErrors: [/409/] });
    const { meetingId } = await createDraftMeeting(page.request, "E2E Officials Errors");
    const created = await page.request.post(`/api/v1/meetings/${meetingId}/officials`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: { personName: "Synthetic Judge", roles: ["judge"] },
    });
    const { id } = (await created.json()) as { id: string };
    await page.goto(`/meetings/${meetingId}/officials`);
    const reissue = page.getByTestId(`official-reissue-${id}`);

    await refuse(page, /\/tokens\/generate$/, "POST");
    await reissue.click();
    const cardError = page.getByTestId(`official-error-${id}`);
    await expectBeside(page, cardError, reissue);
    // On a row of its own, as wide as the card.
    const card = page.locator(".officials-list__item", { hasText: "Synthetic Judge" });
    const [cardBox, errorBox] = [await card.boundingBox(), await cardError.boundingBox()];
    expect(errorBox!.width).toBeGreaterThan(cardBox!.width * 0.8);
    await check("error-officials-card", [card.getByRole("button")]);
    await page.unroute(/\/tokens\/generate$/);

    await refuse(page, /\/officials$/, "POST");
    await page.getByRole("button", { name: "Add official" }).click();
    const editor = page.getByTestId("officials-editor");
    await editor.getByRole("textbox").first().fill("Synthetic Starter");
    const save = editor.getByRole("button", { name: /save|add|create/i }).first();
    await save.click();
    await expectBeside(page, page.getByTestId("officials-form-error"), save);
    await check("error-officials-editor", [editor.getByRole("button")]);
    await editor.getByRole("button", { name: "Cancel" }).click();

    // A real code first, so that Re-issue asks for a confirmation.
    await reissue.click();
    await expect(page.getByTestId("issued-code")).toBeVisible();
    await expect(reissue).toHaveText("Re-issue QR");
    await refuse(page, /\/(revoke|generate)$/, "POST");
    await reissue.click();
    const accept = page.getByTestId("officials-confirm-accept");
    await accept.click();
    await expectBeside(page, page.getByTestId("officials-confirm-error"), accept);
    await check("error-officials-confirm", [
      page.getByTestId("officials-confirm").getByRole("button"),
    ]);
  });

  test("entries import, records import, lock and mapping", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const check = (name: string, keyControls: Locator[]) =>
      checkPage(page, testInfo, { name, keyControls, errors, allowedConsoleErrors: [/409/] });
    const { meetingId } = await createDraftMeeting(page.request, "E2E Import Errors");
    await switchRole(page.request, "pc");

    await page.goto(`/meetings/${meetingId}/entries/import`);
    await refuse(page, /\/entries\/import/, "POST");
    await page.getByTestId("entries-csv-file").setInputFiles({
      name: "synthetic.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("race_number,first_name\n1,Synthetic"),
    });
    const dryRun = page.getByTestId("dry-run-import");
    await dryRun.click();
    await expectBeside(page, page.getByTestId("import-message"), page.getByTestId("commit-import"));
    await check("error-entries-import", [dryRun, page.getByTestId("commit-import")]);

    const records = {
      name: "synthetic.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        [
          "Men's 1500m (Rolling Start)",
          "Category,Time,Competitor,Province,Location,Date",
          "Elite,1:50.00,Synthetic Holder,WC,Velodrome A,2020-01-15",
        ].join("\n"),
      ),
    };
    const imported = await page.request.post(`/api/v1/meetings/${meetingId}/records/import`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        fileName: records.name,
        fileBase64: records.buffer.toString("base64"),
        scope: "national",
        sheetGender: "M",
      },
    });
    expect(imported.ok()).toBe(true);

    await refuse(page, /\/records\/(import|lock|mapping)/, "POST");
    await refuse(page, /\/records\/mapping/, "PUT");
    await page.goto(`/meetings/${meetingId}/records/import`);
    const file = page.locator('input[type="file"]');
    await file.setInputFiles(records);
    await expectBeside(page, page.getByTestId("records-import-error"), file);
    await check("error-records-import", [file]);

    await page.goto(`/meetings/${meetingId}/records`);
    const lock = page.getByRole("button", { name: /Lock all records/ });
    await lock.click();
    await expectBeside(page, page.getByTestId("records-lock-error"), lock);
    await check("error-records-lock", [lock]);

    await page.goto(`/meetings/${meetingId}/records/mapping`);
    const save = page.getByRole("button", { name: "Save mapping" });
    await save.click();
    const mappingError = page.getByTestId("records-mapping-error");
    await expect(mappingError).toContainText(LONG);
    await expectWithinViewportWidth(page, mappingError);
    // This one sits just above Save.
    const [a, b] = [await mappingError.boundingBox(), await save.boundingBox()];
    expect(b!.y - (a!.y + a!.height)).toBeLessThanOrEqual(40);
    await check("error-records-mapping", [save]);
  });

  test("audit log and admin login", async ({ page, browser, baseURL }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await refuse(page, /\/admin\/audit\?/, "GET", 500);
    await page.goto("/admin/audit");
    const auditError = page.getByTestId("audit-error");
    await expect(auditError).toContainText(LONG);
    await expectWithinViewportWidth(page, auditError);
    await checkPage(page, testInfo, {
      name: "error-audit-log",
      keyControls: [page.getByRole("button", { name: "Try again" })],
      errors,
      allowedConsoleErrors: [/500/],
    });

    const signedOut = await browser.newContext({
      baseURL: baseURL!,
      viewport: page.viewportSize()!,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const login = await signedOut.newPage();
      const loginErrors = trackConsoleErrors(login);
      // Mocked: real wrong passwords would count towards the login rate limit.
      await refuse(login, /\/admin\/login$/, "POST", 401);
      await login.goto("/admin/login");
      await login.getByTestId("admin-password").fill("synthetic-wrong-password");
      const signIn = login.getByTestId("admin-login-form").getByRole("button").first();
      await signIn.click();
      await expectBeside(login, login.getByTestId("admin-login-error"), signIn);
      await checkPage(login, testInfo, {
        name: "error-admin-login",
        keyControls: [signIn, login.getByTestId("admin-password")],
        errors: loginErrors,
        allowedConsoleErrors: [/401/],
      });
    } finally {
      await signedOut.close();
    }
  });
});
