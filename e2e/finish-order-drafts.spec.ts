import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

const { meetingId, scratchRaceId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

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

const draftKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("tcs:draft:")));

test.describe("Scratch / 1500m finish order: drafts, Not confirmed retry and 409 choice (#34, #464)", () => {
  test("a finishing-order draft survives a reload, a dropped save and a real 409", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    // Both viewport projects share one server, so each uses different riders.
    const phone = testInfo.project.name === "phone-375";
    const [first, second] = phone ? ["31", "32"] : ["33", "34"];
    const rival = phone ? "34" : "31";
    await switchRole(page, "judge");
    try {
      await page.goto(`/meetings/${meetingId}/races/${scratchRaceId}/finish-order`);
      await expect(page.getByTestId("finish-order-race-status")).toContainText("racing");
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await expect(page.getByTestId("finish-order-unplaced")).toBeVisible();

      // Start from an empty order (the other viewport project may have saved one).
      const remove = page.getByRole("button", { name: /^Remove / });
      while ((await remove.count()) > 0) {
        await remove.first().click();
      }
      const pick = async (n: string) =>
        page
          .getByTestId("finish-order-unplaced")
          .getByRole("button", { name: new RegExp(`^${n} `) })
          .click();

      // 1. A half-entered order is a draft marked "Not saved" and survives a reload.
      await pick(first);
      await pick(second);
      await expect(page.getByTestId("finish-order-unsaved")).toBeVisible();
      await page.reload();
      const rows = page.getByTestId("finish-order-list").getByRole("listitem");
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText(`${first} Scratchrider${first}`);
      await expect(rows.nth(1)).toContainText(`${second} Scratchrider${second}`);
      await expect(page.getByTestId("finish-order-unsaved")).toBeVisible();

      // 2. A save with no answer shows "Not confirmed"; the retry reuses the same key.
      const keys: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "PUT" && request.url().includes("/finish-order")) {
          keys.push(request.headers()["idempotency-key"] ?? "");
        }
      });
      await page.route("**/api/v1/races/*/finish-order", (route) =>
        route.request().method() === "PUT" ? route.abort("connectionreset") : route.continue(),
      );
      await page.getByTestId("finish-order-save").click();
      await expect(page.getByTestId("finish-order-not-confirmed")).toBeVisible();
      await expect(page.getByTestId("finish-order-unsaved")).toBeVisible();
      expect(await draftKeys(page)).not.toHaveLength(0);
      await page.unroute("**/api/v1/races/*/finish-order");
      await page.getByTestId("finish-order-not-confirmed-retry").click();
      await expect(page.getByTestId("finish-order-notice")).toContainText("Finishing order saved");
      await expect(page.getByTestId("finish-order-not-confirmed")).toHaveCount(0);
      await expect(page.getByTestId("finish-order-unsaved")).toHaveCount(0);
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
      expect(await draftKeys(page)).toHaveLength(0);

      // 3. Another official saves the order first: the draft stays beside the new server copy
      //    until the official chooses.
      await page
        .getByRole("button", { name: /^Remove / })
        .first()
        .click();
      await expect(page.getByTestId("finish-order-unsaved")).toBeVisible();
      const rivalStatus = await page.evaluate(
        async ({ raceId, rivalNumber }) => {
          const current = (await (await fetch(`/api/v1/races/${raceId}/finish-order`)).json()) as {
            finishOrderVersion: number;
          };
          const start = (await (await fetch(`/api/v1/races/${raceId}/start-list`)).json()) as {
            entries: { entryId: string; entry: { raceNumber: string } }[];
          };
          const entryId = start.entries.find((e) => e.entry.raceNumber === rivalNumber)?.entryId;
          const response = await fetch(`/api/v1/races/${raceId}/finish-order`, {
            method: "PUT",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
            body: JSON.stringify({
              entries: [{ entryId, position: 1 }],
              version: current.finishOrderVersion,
            }),
          });
          return response.status;
        },
        { raceId: scratchRaceId, rivalNumber: rival },
      );
      expect(rivalStatus).toBe(200);

      const panel = page.getByTestId("finish-order-conflict");
      await expect(panel).toBeVisible();
      await expect(panel).toContainText("This was changed by");
      await expect(page.getByTestId("finish-order-conflict-server")).toContainText(rival);
      await expect(page.getByTestId("finish-order-save")).toBeDisabled();

      await page.reload();
      await expect(page.getByTestId("finish-order-conflict")).toBeVisible();

      await checkPage(page, testInfo, {
        name: "finish-order-conflict-choice",
        keyControls: [
          page.getByTestId("finish-order-conflict-keep-draft"),
          page.getByTestId("finish-order-conflict-use-server"),
        ],
        errors: errors.filter((entry) => !/Failed to load resource|ERR_/.test(entry)),
      });

      // Use server copy drops the draft; the server copy is the rival's order.
      await page.getByTestId("finish-order-conflict-use-server").click();
      await expect(page.getByTestId("finish-order-conflict")).toHaveCount(0);
      await expect(page.getByTestId("finish-order-unsaved")).toHaveCount(0);
      expect(await draftKeys(page)).toHaveLength(0);

      // Keep my draft: change again, conflict again, keep and save.
      await page
        .getByRole("button", { name: /^Remove / })
        .first()
        .click();
      await pick(first);
      const again = await page.evaluate(
        async ({ raceId }) => {
          const current = (await (await fetch(`/api/v1/races/${raceId}/finish-order`)).json()) as {
            finishOrderVersion: number;
            entries: { entryId: string }[];
          };
          const response = await fetch(`/api/v1/races/${raceId}/finish-order`, {
            method: "PUT",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
            body: JSON.stringify({ entries: [], version: current.finishOrderVersion }),
          });
          return response.status;
        },
        { raceId: scratchRaceId },
      );
      expect(again).toBe(200);
      await expect(page.getByTestId("finish-order-conflict")).toBeVisible();
      await page.getByTestId("finish-order-conflict-keep-draft").click();
      await expect(page.getByTestId("finish-order-conflict")).toHaveCount(0);
      await page.getByTestId("finish-order-save").click();
      await expect(page.getByTestId("finish-order-notice")).toContainText("Finishing order saved");
      expect(await draftKeys(page)).toHaveLength(0);
    } finally {
      await switchRole(page, "race_secretary");
    }
  });
});
