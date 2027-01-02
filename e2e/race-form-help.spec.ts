import { expect, test } from "@playwright/test";
import {
  MIN_TAP_TARGET_PX,
  checkPage,
  expectNoSidewaysScroll,
  expectWithinViewportWidth,
  trackConsoleErrors,
} from "./checks";
import { createDraftMeeting } from "./helpers";

test("race form: generated group name and field help (#459)", async ({ page }, testInfo) => {
  const phone = testInfo.project.name === "phone-375";
  const errors = trackConsoleErrors(page);
  const { meetingId } = await createDraftMeeting(page.request, "E2E Race Form Help");
  await page.goto(`/meetings/${meetingId}/programme`);
  await page.getByRole("button", { name: "Add race", exact: true }).click();
  const editor = page.getByTestId("race-editor");
  await editor.getByLabel("Discipline").selectOption("points");

  const groupName = editor.getByLabel("Group name", { exact: true });
  await editor.getByRole("checkbox", { name: "Elite Men", exact: true }).check();
  await editor.getByRole("checkbox", { name: "Elite Women", exact: true }).check();
  await expect(groupName).toHaveValue("Elite Men / Elite Women");
  await groupName.fill("Evening Elite");
  const restore = page.getByTestId("race-group-restore");
  await expect(restore).toBeVisible();

  const buttons = editor.getByRole("button", { name: /^Help: / });
  await expect(buttons).toHaveCount(5);
  for (const button of await buttons.all()) {
    const text = page.locator(`#${await button.getAttribute("aria-controls")}`);
    const box = await button.boundingBox();
    expect(box!.width, "help button width").toBeGreaterThanOrEqual(MIN_TAP_TARGET_PX);
    expect(box!.height, "help button height").toBeGreaterThanOrEqual(MIN_TAP_TARGET_PX);

    await expect(text).toBeHidden();
    if (phone) {
      // There is no hover on a phone: one tap opens the help and the next one closes it.
      await button.tap();
      await expect(text).toBeVisible();
      await button.tap();
      await expect(text).toBeHidden();
      await button.tap();
    } else {
      await button.hover();
      await expect(text).toBeVisible();
      await button.click();
    }
    await expect(text).toBeVisible();
    await expectWithinViewportWidth(page, text);
    await expectNoSidewaysScroll(page);
  }

  await checkPage(page, testInfo, {
    name: "race-form-help-open",
    keyControls: [buttons, restore, groupName],
    errors,
  });

  await restore.click();
  await expect(groupName).toHaveValue("Elite Men / Elite Women");
  await expect(restore).toHaveCount(0);
});
