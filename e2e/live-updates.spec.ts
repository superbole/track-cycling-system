import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";
import { createDraftMeeting, createRace, idempotencyKey, openAsOfficial } from "./helpers";

const { meetingId, pointsRaceId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

async function switchRole(page: Page, role: string) {
  await page.goto("/");
  const status = await page.evaluate(async (target) => {
    const response = await fetch("/api/v1/admin/demo/switch-role", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: target }),
    });
    return response.status;
  }, role);
  expect(status).toBe(200);
}

async function tapSprintOne(page: Page, riders: string[]) {
  await page.getByRole("button", { name: "Clear places" }).first().click();
  for (const n of riders) {
    await page
      .getByTestId("sprint-1-pad")
      .getByRole("button", { name: new RegExp(`Rider ${n} `) })
      .click();
  }
}

test.describe("live updates and the connection indicator (#39)", () => {
  test("goes offline, blocks saving, keeps the draft and reconnects", async ({
    page,
    context,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await switchRole(page, "judge_referee");
    try {
      await page.goto(`/meetings/${meetingId}/races/${pointsRaceId}/points-entry`);
      await expect(page.getByTestId("connection-indicator")).toHaveAttribute(
        "data-status",
        "connected",
      );

      await tapSprintOne(page, ["14", "15"]);
      await expect(page.getByTestId("sprint-1-save")).toBeEnabled();

      await context.setOffline(true);
      await expect(page.getByTestId("connection-indicator")).toHaveAttribute(
        "data-status",
        "offline",
      );
      await expect(page.getByTestId("offline-not-saved")).toContainText("Offline — not saved");
      await expect(page.getByTestId("sprint-1-save")).toBeDisabled();
      await expect(page.getByTestId("lap-gain")).toBeDisabled();
      // The draft is still on the screen.
      await expect(page.getByTestId("sprint-1-slot-1")).toContainText("#14");

      await checkPage(page, testInfo, {
        name: "points-entry-offline",
        keyControls: [page.getByTestId("offline-not-saved"), page.getByTestId("sprint-1-slot-1")],
        errors,
        allowedConsoleErrors: [/Failed to load resource|net::ERR/],
      });

      await context.setOffline(false);
      await expect(page.getByTestId("connection-indicator")).toHaveAttribute(
        "data-status",
        "connected",
        { timeout: 20_000 },
      );
      await expect(page.getByTestId("offline-not-saved")).toHaveCount(0);
      await expect(page.getByTestId("sprint-1-slot-1")).toContainText("#14");
      await expect(page.getByTestId("sprint-1-save")).toBeEnabled();
    } finally {
      await context.setOffline(false);
      await switchRole(page, "race_secretary");
    }
  });

  for (const screen of ["programme", "officials"] as const) {
    test(`blocks saving on the ${screen} screen while offline (#472)`, async ({
      page,
      context,
    }, testInfo) => {
      const errors = trackConsoleErrors(page);
      // Its own draft meeting, so the programme can still be edited.
      const draft = await createDraftMeeting(page.request, "E2E Offline Block");
      for (const eventNo of [1, 2, 3]) {
        await createRace(page.request, draft.meetingId, { eventNo, raceGroup: `Group ${eventNo}` });
      }
      await page.goto(`/meetings/${draft.meetingId}/${screen}`);
      const indicator = page.getByTestId("connection-indicator");
      await expect(indicator).toHaveAttribute("data-status", "connected");
      const save =
        screen === "programme" ? page.getByTestId("move-up-3") : page.getByTestId("slot-mint");
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeEnabled();
      try {
        await context.setOffline(true);
        await expect(indicator).toHaveAttribute("data-status", "offline");
        await expect(save).toBeDisabled();
        // The reason stays in view next to the blocked button, also far down the page.
        await save.scrollIntoViewIfNeeded();
        await expect(page.getByTestId("offline-not-saved")).toBeInViewport();
        await checkPage(page, testInfo, {
          name: `${screen}-offline`,
          keyControls: [page.getByTestId("offline-not-saved")],
          errors,
          allowedConsoleErrors: [/Failed to load resource|net::ERR/],
        });
      } finally {
        await context.setOffline(false);
      }
      await expect(indicator).toHaveAttribute("data-status", "connected", { timeout: 20_000 });
      await expect(save).toBeEnabled();
    });
  }

  test("a saved result reaches the live screen without a reload", async ({
    page,
    context,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await switchRole(page, "judge_referee");
    const entry = await context.newPage();
    try {
      await page.goto(`/meetings/${meetingId}/live`);
      await expect(page.getByTestId("connection-indicator")).toHaveAttribute(
        "data-status",
        "connected",
      );
      await page.evaluate(() => {
        (window as unknown as { __noReload: boolean }).__noReload = true;
      });
      const screenText = () => page.getByTestId("live-screen").innerText();
      const before = await screenText();

      // Each viewport project saves a different order, so the points always change.
      const order = testInfo.project.name === "phone-375" ? ["15", "14", "13"] : ["14", "15", "13"];
      await entry.goto(`/meetings/${meetingId}/races/${pointsRaceId}/points-entry`);
      await tapSprintOne(entry, order);
      await entry.getByTestId("sprint-1-save").click();
      await expect(entry.getByTestId("points-notice")).toContainText("Sprint 1 saved");

      await expect.poll(screenText, { timeout: 15_000 }).not.toBe(before);
      expect(
        await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload),
      ).toBe(true);
      await expect(page.getByTestId("live-table")).toBeVisible();
      await expect(page.locator("body")).not.toContainText(/csa/i);

      await checkPage(page, testInfo, {
        name: "live-screen-after-save",
        keyControls: [page.getByTestId("live-table")],
        errors,
      });
    } finally {
      await entry.close();
      await switchRole(page, "race_secretary");
    }
  });

  test("a revoked phone is told to sign in again and stops retrying (#19)", async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    const post = async (path: string, data: object) => {
      const response = await page.request.post(path, {
        headers: { "Idempotency-Key": idempotencyKey() },
        data,
      });
      expect(response.ok(), `${path} ${response.status()}`).toBe(true);
      return (await response.json()) as { id: string; loginUrl: string };
    };
    const { meetingId: draftId } = await createDraftMeeting(page.request, "E2E Revoked Phone");
    const official = await post(`/api/v1/meetings/${draftId}/officials`, {
      personName: "Synthetic Lost Phone",
      roles: ["race_secretary"],
    });
    const token = await post(`/api/v1/meetings/${draftId}/tokens/generate`, {
      officialId: official.id,
    });
    const phone = await openAsOfficial(
      browser,
      baseURL!,
      token.loginUrl,
      page.viewportSize()!,
      testInfo.project.name === "phone-375",
    );
    try {
      const errors = trackConsoleErrors(phone);
      const indicator = phone.getByTestId("connection-indicator");
      await expect(indicator).toHaveAttribute("data-status", "connected");
      await phone.getByTestId("entries-add").click();
      await phone.getByLabel("First name").fill("Synthetic");

      await post(`/api/v1/tokens/${token.id}/revoke`, { reason: "Lost phone" });
      await expect(indicator).toHaveAttribute("data-status", "signed_out");
      await expect(phone.getByTestId("offline-not-saved")).toContainText("Signed out — not saved");
      await expect(phone.getByLabel("First name")).toHaveValue("Synthetic");

      let requests = 0;
      phone.on("request", (request) => {
        if (/\/(auth\/me|live)\b/.test(request.url())) requests += 1;
      });
      await phone.waitForTimeout(3_000);
      expect(requests, "no more attempts with the revoked token").toBe(0);

      await checkPage(phone, testInfo, {
        name: "signed-out",
        keyControls: [phone.getByTestId("offline-not-saved")],
        errors,
        allowedConsoleErrors: [/Failed to load resource|net::ERR/],
      });
    } finally {
      await phone.context().close();
    }
  });
});
