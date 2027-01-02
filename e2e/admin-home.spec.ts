import { expect, test } from "@playwright/test";
import { checkPage, trackConsoleErrors } from "./checks";

test.describe("System Admin home at phone and desktop widths", () => {
  test("shows the backup warning and backs up on request (#43, #418)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    await page.goto("/admin");
    // The test server runs in local mode without TCS_BACKUP_DIR, so the warning always shows.
    const warning = page.getByTestId("backup-warning");
    await expect(warning).toContainText("TCS_BACKUP_DIR");
    await page.getByTestId("backup-now").click();
    await expect(page.getByTestId("backup-panel")).not.toContainText(
      "Last backup: none since the server started",
    );
    // A backup on the laptop's own disk does not clear it.
    await expect(warning).toBeVisible();
    await checkPage(page, testInfo, {
      name: "admin-home-backup",
      keyControls: [warning, page.getByTestId("backup-now")],
      errors,
    });
  });
});
