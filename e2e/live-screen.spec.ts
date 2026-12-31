import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SEED_PATH, type SeedData } from "./global-setup";
import { checkPage, trackConsoleErrors } from "./checks";

const { meetingId } = JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedData;

test.describe("combined live screen at phone and big-screen widths (#40)", () => {
  test("shows the meeting, the empty race state and the next races list", async ({
    page,
  }, testInfo) => {
    const created = await page.request.post(`/api/v1/meetings/${meetingId}/races`, {
      headers: { "Idempotency-Key": `e2e-live-${testInfo.project.name}` },
      data: {
        eventNo: testInfo.project.name === "phone-375" ? 91 : 92,
        discipline: "scratch",
        raceGroup: "Elite Men",
        categories: ["elite-men"],
        distanceValue: 10,
        distanceUnit: "km",
      },
    });
    expect(created.status()).toBe(201);

    const errors = trackConsoleErrors(page);
    await page.goto(`/meetings/${meetingId}/live`);

    await expect(page.getByTestId("live-meeting")).toHaveText("E2E Demo Meeting");
    await expect(page.getByText("No race to show yet")).toBeVisible();
    await expect(page.getByTestId("live-next")).toContainText("Scratch Race");
    await expect(page.getByTestId("connection-indicator")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/csa/i);

    await checkPage(page, testInfo, {
      name: "live-screen",
      keyControls: [page.getByTestId("live-next")],
      errors,
    });
  });
});
