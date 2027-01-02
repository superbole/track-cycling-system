import { expect, test } from "@playwright/test";
import { checkPage, trackConsoleErrors } from "./checks";
import { createDraftMeeting, createRace } from "./helpers";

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

  test("warns after an interrupted restore, before anything is entered (#577)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    // The shared test server has meetings, so the state is answered here instead.
    await page.route("**/api/v1/admin/setup/status", (route) =>
      route.fulfill({
        json: {
          empty: true,
          meetingCount: 0,
          demoMode: true,
          publicUrlConfigured: true,
          restoreInterrupted: true,
        },
      }),
    );
    const warning = page.getByTestId("interrupted-restore-warning");
    for (const [url, name, control] of [
      ["/admin", "admin-home-restore-warning", "Back up now"],
      ["/admin/setup", "admin-setup-restore-warning", "Create meeting"],
    ] as const) {
      await page.goto(url);
      await expect(warning).toContainText("Do not create a meeting or enter anything yet");
      await checkPage(page, testInfo, {
        name,
        keyControls: [warning, page.getByRole("button", { name: control })],
        errors,
      });
    }
  });

  test("wipe asks for the phrase and password, and shows what is left (#444)", async ({
    page,
  }, testInfo) => {
    await page.goto("/admin");
    await page.getByTestId("wipe-open").click();
    await page.getByLabel("Type WIPE THIS LAPTOP").fill("WIPE THIS LAPTOP");
    await page.getByLabel("System Admin password").fill("wrong-password");
    const confirm = page.getByTestId("wipe-confirm");
    await confirm.click();
    // The real server refuses it.
    const error = page.getByTestId("wipe-error");
    await expect(error).toContainText("nothing was wiped");
    await checkPage(page, testInfo, {
      name: "admin-home-wipe",
      keyControls: [error, confirm],
      errors: [],
    });

    // The other specs share this server, so a successful wipe is answered here instead.
    await page.route("**/api/v1/admin/wipe", (route) =>
      route.fulfill({
        json: {
          wiped: true,
          wipedAt: new Date().toISOString(),
          removed: ["database", "audit_log", "backups", "sessions", "signing_keys"],
          cannotReach: [
            {
              kind: "backup_dir",
              location: "/mnt/usb/tcs-backups",
              message:
                "Backups in TCS_BACKUP_DIR (/mnt/usb/tcs-backups) were not touched. Wipe that location separately.",
            },
            {
              kind: "cloud_copy",
              location: null,
              message:
                "Any copy on a cloud server or cloud storage was not touched. Wipe it separately.",
            },
          ],
          restartRequired: true,
        },
      }),
    );
    await page.getByLabel("System Admin password").fill("synthetic-password");
    await confirm.click();
    await expect(page.getByTestId("wipe-result")).toBeVisible();
    await checkPage(page, testInfo, {
      name: "admin-home-wiped",
      keyControls: [page.getByRole("link", { name: "Sign in again" })],
      errors: [],
    });
  });

  test("audit log filters by meeting and race, and pages back (#72)", async ({
    page,
  }, testInfo) => {
    const errors = trackConsoleErrors(page);
    const name = `Audit meeting ${testInfo.project.name}`;
    const { meetingId } = await createDraftMeeting(page.request, name);
    await createRace(page.request, meetingId, { eventNo: 1, raceGroup: "Elite Men Scratch" });
    await page.goto("/admin/audit");
    await page.getByLabel("Meeting", { exact: true }).selectOption({ label: name });
    await page.getByLabel("Race", { exact: true }).selectOption({ index: 1 });
    await page.getByLabel("Action").fill("race.create");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByTestId("audit-range")).toHaveText("1 to 1 of 1 entries");
    await expect(page.getByTestId("audit-table")).toContainText("race.create");
    await checkPage(page, testInfo, {
      name: "audit-filtered",
      keyControls: [page.getByRole("button", { name: "Apply" }), page.getByLabel("From (UTC)")],
      errors,
    });

    await page.getByTestId("audit-table").getByText("Show").click();
    await expect(page.getByText('"raceGroup": "Elite Men Scratch"')).toBeVisible();

    await page.getByLabel("Action").fill("no.such_action");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByTestId("audit-range")).toHaveText("No entries match these filters");
  });
});
