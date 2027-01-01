import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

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

const draftKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("tcs:draft:")));

test.describe("Safe saving: drafts, Not confirmed retry and 409 choice (#32)", () => {
  test("a sprint draft survives a reload, a dropped save and a real 409", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    // Both viewport projects share one server, so each uses a different order.
    const phone = testInfo.project.name === "phone-375";
    await switchRole(page, "judge_referee");
    try {
      await page.goto(`/meetings/${meetingId}/races/${pointsRaceId}/points-entry`);
      await expect(page.getByTestId("points-race-status")).toContainText("racing");
      await page.evaluate(() => localStorage.clear());
      await page.reload();

      const sprint = page.getByTestId("sprint-2");
      const pad = page.getByTestId("sprint-2-pad");
      const tap = async (n: string) =>
        pad.getByRole("button", { name: new RegExp(`Rider ${n} `) }).click();

      // 1. A half-entered form is a draft marked "Not saved" and survives a reload.
      await sprint.getByRole("button", { name: "Clear places" }).click();
      const first = phone ? "15" : "14";
      const second = phone ? "12" : "13";
      await tap(first);
      await tap(second);
      await expect(page.getByTestId("sprint-2-not-saved")).toBeVisible();
      await page.reload();
      await expect(page.getByTestId("sprint-2-slot-1")).toContainText(`#${first}`);
      await expect(page.getByTestId("sprint-2-slot-2")).toContainText(`#${second}`);
      await expect(page.getByTestId("sprint-2-not-saved")).toBeVisible();

      // 2. A save with no answer shows "Not confirmed"; the retry reuses the same key.
      const keys: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "PUT" && request.url().includes("/sprints/2")) {
          keys.push(request.headers()["idempotency-key"] ?? "");
        }
      });
      await page.route("**/api/v1/races/*/sprints/2", (route) => route.abort("connectionreset"));
      await page.getByTestId("sprint-2-save").click();
      await expect(page.getByTestId("points-not-confirmed")).toBeVisible();
      await expect(page.getByTestId("sprint-2-not-saved")).toBeVisible();
      expect(await draftKeys(page)).not.toHaveLength(0);
      await page.unroute("**/api/v1/races/*/sprints/2");
      await page.getByTestId("points-not-confirmed-retry").click();
      await expect(page.getByTestId("points-notice")).toContainText("Sprint 2 saved");
      await expect(page.getByTestId("points-not-confirmed")).toHaveCount(0);
      await expect(page.getByTestId("sprint-2-not-saved")).toHaveCount(0);
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
      expect(await draftKeys(page)).toHaveLength(0);

      // 3. Another official saves the same sprint first: the stale save gets a 409 and the
      //    draft stays beside the new server copy until the official chooses.
      await sprint.getByRole("button", { name: "Clear places" }).click();
      await tap(phone ? "13" : "12");
      await expect(page.getByTestId("sprint-2-not-saved")).toBeVisible();
      const rivalStatus = await page.evaluate(
        async ({ raceId, rival }) => {
          const list = (await (await fetch(`/api/v1/races/${raceId}/points-race`)).json()) as {
            sprints: { sprintNo: number; version: number }[];
          };
          const version = list.sprints.find((s) => s.sprintNo === 2)?.version ?? 0;
          const start = (await (await fetch(`/api/v1/races/${raceId}/start-list`)).json()) as {
            entries: { entryId: string; entry: { raceNumber: string } }[];
          };
          const entryId = start.entries.find((e) => e.entry.raceNumber === rival)?.entryId;
          const response = await fetch(`/api/v1/races/${raceId}/sprints/2`, {
            method: "PUT",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
            body: JSON.stringify({
              firstEntryId: entryId,
              secondEntryId: null,
              thirdEntryId: null,
              fourthEntryId: null,
              version,
            }),
          });
          return response.status;
        },
        { raceId: pointsRaceId, rival: "11" },
      );
      expect(rivalStatus).toBe(200);

      // The live update brings the new server copy beside the draft without a save attempt (#39).
      const panel = page.getByTestId("sprint-2-conflict");
      await expect(panel).toBeVisible();
      await expect(panel).toContainText("This was changed by");
      await expect(page.getByTestId("sprint-2-conflict-draft")).toContainText(
        phone ? "#13" : "#12",
      );
      await expect(page.getByTestId("sprint-2-conflict-server")).toContainText("#11");
      await expect(page.getByTestId("sprint-2-save")).toBeDisabled();

      // Still named after a reload (#462). Demo sessions are audited as System Admin.
      await page.reload();
      await expect(page.getByTestId("sprint-2-conflict")).toContainText(
        "This was changed by System Admin; reload and check",
      );

      await checkPage(page, testInfo, {
        name: "draft-conflict-choice",
        keyControls: [
          page.getByTestId("sprint-2-conflict-keep-draft"),
          page.getByTestId("sprint-2-conflict-use-server"),
        ],
        // The dropped save and the 409 are expected network-level console noise.
        errors: errors.filter((entry) => !/Failed to load resource|ERR_/.test(entry)),
      });

      await page.getByTestId("sprint-2-conflict-keep-draft").click();
      await expect(page.getByTestId("sprint-2-conflict")).toHaveCount(0);
      await page.getByTestId("sprint-2-save").click();
      await expect(page.getByTestId("points-notice")).toContainText("Sprint 2 saved");
      expect(await draftKeys(page)).toHaveLength(0);
    } finally {
      await switchRole(page, "race_secretary");
    }
  });
});
