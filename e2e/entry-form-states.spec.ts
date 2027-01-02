import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  checkPage,
  expectNoSidewaysScroll,
  expectWithinViewportWidth,
  trackConsoleErrors,
} from "./checks";
import { createDraftMeeting, createEntry, createRace } from "./helpers";
import { call } from "./race-helpers";

/** A meeting with one rider, opened in the Edit rider form. */
async function openEditForm(page: Page, name: string) {
  const { meetingId } = await createDraftMeeting(page.request, name);
  await createRace(page.request, meetingId, { eventNo: 1, raceGroup: "Elite Men Scratch" });
  await createEntry(page.request, meetingId, "21");
  await page.goto(`/meetings/${meetingId}/entries`);
  await page.getByRole("button", { name: /^Edit/ }).first().click();
  const list = (await call(page.request, "get", `/meetings/${meetingId}/entries`)) as {
    entries: { id: string; version: number; riderVersion: number }[];
  };
  return { meetingId, entry: list.entries[0]!, form: page.getByTestId("entry-rider-form") };
}

test.describe("Entries form: drafts, conflicts and Not confirmed (#413)", () => {
  test("draft marker, 409 choice, stale draft, retry and discard", async ({ page }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const check = async (name: string, keyControls: Locator[], readable: Locator) => {
      await expectWithinViewportWidth(page, readable);
      await checkPage(page, testInfo, {
        name,
        keyControls,
        errors,
        allowedConsoleErrors: [/409|net::ERR/],
      });
    };
    const { meetingId, entry, form } = await openEditForm(page, "E2E Entry Drafts");
    const lastName = page.getByLabel("Last name");
    const marker = page.getByTestId("entry-draft-marker");
    const discard = form.getByRole("button", { name: "Discard draft" });
    const save = form.getByRole("button", { name: "Save changes" });
    const changeOnServer = async (firstName: string) => {
      const list = (await call(page.request, "get", `/meetings/${meetingId}/entries`)) as {
        entries: { version: number; riderVersion: number }[];
      };
      const { version, riderVersion } = list.entries[0]!;
      await call(page.request, "patch", `/meetings/${meetingId}/entries/${entry.id}`, {
        firstName,
        version,
        riderVersion,
      });
    };

    await expect(marker).toHaveCount(0);
    await lastName.fill("Draftname");
    await expect(marker).toContainText("Not saved");
    await check("entry-draft-marker", [discard, save], marker);

    // No answer from the server: the draft is kept and can be sent again.
    const url = `**/api/v1/meetings/*/entries/${entry.id}`;
    await page.route(url, (route) =>
      route.request().method() === "PATCH" ? route.abort("connectionreset") : route.fallback(),
    );
    await save.click();
    const notConfirmed = page.getByTestId("entry-not-confirmed");
    await expect(notConfirmed).toBeVisible();
    await check("entry-not-confirmed", [page.getByTestId("entry-retry"), discard], notConfirmed);
    await page.unroute(url);

    // Another official saved first: a real 409.
    await changeOnServer("Otherofficial");
    await page.getByTestId("entry-retry").click();
    const conflict = page.getByTestId("entry-conflict");
    await expect(conflict).toContainText("Otherofficial");
    await check(
      "entry-conflict",
      [
        page.getByTestId("entry-conflict-keep-draft"),
        page.getByTestId("entry-conflict-use-server"),
      ],
      conflict,
    );
    await page.getByTestId("entry-conflict-keep-draft").click();
    await expect(conflict).toHaveCount(0);
    await expect(lastName).toHaveValue("Draftname");

    // The draft is older than the server copy after a reload.
    await page.reload();
    await changeOnServer("Thirdofficial");
    await page.reload();
    await page.getByRole("button", { name: /^Edit/ }).first().click();
    const stale = page.getByTestId("entry-draft-stale");
    await expect(stale).toContainText("Thirdofficial");
    await check(
      "entry-draft-stale",
      [page.getByTestId("entry-draft-keep"), page.getByTestId("entry-draft-use-server")],
      stale,
    );
    await page.getByTestId("entry-draft-keep").click();
    await expect(lastName).toHaveValue("Draftname");

    await discard.click();
    await expect(form).toHaveCount(0);
    await page.getByRole("button", { name: /^Edit/ }).first().click();
    await expect(marker).toHaveCount(0);
    await expect(lastName).toHaveValue("Rider 21");

    // The Add rider form shows the same marker.
    await form.getByRole("button", { name: "Cancel" }).click();
    await page.getByTestId("entries-add").click();
    await page.getByLabel("First name").fill("Synthetic");
    await expect(marker).toBeVisible();
    await expectWithinViewportWidth(page, marker);
    await expectNoSidewaysScroll(page);
  });
});
