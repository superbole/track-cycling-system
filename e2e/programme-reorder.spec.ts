import { expect, test, type Locator, type Page } from "@playwright/test";
import { MIN_TAP_TARGET_PX, checkPage, trackConsoleErrors } from "./checks";
import { createDraftMeeting, createRace } from "./helpers";

const groups = (page: Page) =>
  page.locator('.programme-races tbody td[data-label="Group"]').allInnerTexts();

async function expectOrder(page: Page, letters: string) {
  await expect
    .poll(async () => (await groups(page)).map((text) => text.match(/Group (\w)/)?.[1]).join(""))
    .toBe(letters);
}

/** A finger on the screen, sent through the browser's own touch handling. */
async function touchDrag(page: Page, from: Locator, toY: number) {
  const box = (await from.boundingBox())!;
  const x = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  const client = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y: number) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  await touch("touchStart", startY);
  for (let step = 1; step <= 12; step += 1) {
    await touch("touchMove", startY + ((toY - startY) * step) / 12);
  }
  await touch("touchEnd", toY);
  await client.detach();
}

test("reorder races with buttons, arrow keys and dragging (#438)", async ({ page }, testInfo) => {
  const phone = testInfo.project.name === "phone-375";
  const errors = trackConsoleErrors(page);
  const { meetingId } = await createDraftMeeting(page.request, "E2E Programme Reorder");
  for (const [index, letter] of ["A", "B", "C"].entries()) {
    await createRace(page.request, meetingId, {
      eventNo: index + 1,
      raceGroup: `Group ${letter}`,
    });
  }
  await page.goto(`/meetings/${meetingId}/programme`);
  await expectOrder(page, "ABC");

  const handles = page.getByTestId(/^drag-handle-/);
  const controls = page.locator(".programme-col-order").getByRole("button");
  await expect(controls).toHaveCount(9);
  for (const control of await controls.all()) {
    const box = (await control.boundingBox())!;
    expect(box.width, "reorder control width").toBeGreaterThanOrEqual(MIN_TAP_TARGET_PX);
    expect(box.height, "reorder control height").toBeGreaterThanOrEqual(MIN_TAP_TARGET_PX);
  }
  await checkPage(page, testInfo, { name: "programme-reorder", keyControls: [controls], errors });

  await page.getByTestId("move-up-2").click();
  await expectOrder(page, "BAC");
  await expect(page.getByTestId("move-down-1")).toBeEnabled();
  await page.getByTestId("move-down-1").click();
  await expectOrder(page, "ABC");

  await expect(handles.nth(2)).toBeEnabled();
  await handles.nth(2).focus();
  await page.keyboard.press("ArrowUp");
  await expectOrder(page, "ACB");
  await expect(handles.nth(1)).toBeEnabled();
  await handles.nth(1).focus();
  await page.keyboard.press("ArrowDown");
  await expectOrder(page, "ABC");
  await expect(handles.first()).toBeEnabled();

  // Drag the second race above the first.
  await handles.first().scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const row = document.querySelector("tr[data-race-id]")!;
    window.scrollTo(0, window.scrollY + row.getBoundingClientRect().top - 40);
  });
  const target = (await page.locator("tr[data-race-id]").first().boundingBox())!.y + 4;
  if (phone) {
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await touchDrag(page, handles.nth(1), target);
    await expectOrder(page, "BAC");
    expect(await page.evaluate(() => window.scrollY), "dragging the handle does not scroll").toBe(
      scrollBefore,
    );
    // Anywhere else in the row, a finger still scrolls the page and moves nothing.
    const label = page.locator('tr[data-race-id] td[data-label="Group"]').nth(1);
    await touchDrag(page, label, target);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore);
    await expectOrder(page, "BAC");
  } else {
    const box = (await handles.nth(1).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, target, { steps: 8 });
    await page.mouse.up();
    await expectOrder(page, "BAC");
  }
  // The order is saved, not only shown.
  await page.reload();
  await expectOrder(page, "BAC");
});
