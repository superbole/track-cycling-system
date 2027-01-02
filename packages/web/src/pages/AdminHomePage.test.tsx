import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminHomePage } from "./AdminHomePage";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const meetingId = "00000000-0000-4000-8000-0000000000aa";
const syntheticMeeting = {
  id: meetingId,
  name: "Synthetic Champs",
  startDate: "2030-01-05",
  endDate: "2030-01-06",
  venue: "Synthetic Velodrome",
  trackLengthM: 250,
  level: "national",
  province: null,
  publishedAt: null,
  closedAt: null,
  startListUseRailSides: false,
  version: 0,
};

function stubFetch(
  backup: { ok: boolean; body: unknown },
  meetings: unknown[] = [],
  restoreInterrupted = false,
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/auth/me")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            kind: "system_admin",
            sessionId: "s1",
            roles: ["system_admin"],
            demoMode: false,
            demoRole: null,
          }),
        };
      }
      if (url.includes("/setup/status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            empty: false,
            meetingCount: 1,
            demoMode: false,
            publicUrlConfigured: true,
            restoreInterrupted,
          }),
        };
      }
      if (url.endsWith("/api/v1/meetings")) {
        return { ok: true, status: 200, json: async () => ({ meetings }) };
      }
      return { ok: backup.ok, status: backup.ok ? 200 : 500, json: async () => backup.body };
    }),
  );
}

describe("AdminHomePage actions", () => {
  const healthy = { warnings: [], lastBackupAt: null, lastSecondaryCopyAt: null };

  it.each([true, false])("interrupted restore %s: warns only then (#577)", async (interrupted) => {
    stubFetch({ ok: true, body: healthy }, [], interrupted);
    render(<AdminHomePage />);
    await screen.findByTestId("backup-panel");
    const warning = screen.queryByTestId("interrupted-restore-warning");
    if (interrupted) {
      expect(warning).toHaveTextContent("Do not create a meeting or enter anything yet");
    } else {
      expect(warning).not.toBeInTheDocument();
    }
  });

  it("links to the branding screen of each meeting (#510)", async () => {
    stubFetch({ ok: true, body: healthy }, [syntheticMeeting]);
    render(<AdminHomePage />);
    expect(await screen.findByRole("link", { name: "Branding: Synthetic Champs" })).toHaveAttribute(
      "href",
      `/meetings/${meetingId}/branding`,
    );
  });

  it("keeps the other actions when the meetings cannot be read", async () => {
    stubFetch({ ok: true, body: healthy }, [{ id: "not a meeting" }]);
    render(<AdminHomePage />);
    expect(await screen.findByText("Audit log")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Branding/ })).toBeNull();
  });
});

describe("AdminHomePage backup warning", () => {
  it("shows the warning returned by the server", async () => {
    stubFetch({
      ok: true,
      body: {
        warnings: [{ code: "secondary_copy_failed", message: "Secondary backup copy failed: EIO" }],
        lastBackupAt: null,
        lastSecondaryCopyAt: null,
      },
    });
    render(<AdminHomePage />);
    await waitFor(() => {
      expect(screen.getByTestId("backup-warning")).toHaveTextContent(
        "Secondary backup copy failed: EIO",
      );
    });
  });

  it("shows no warning when backups are healthy", async () => {
    stubFetch({
      ok: true,
      body: { warnings: [], lastBackupAt: null, lastSecondaryCopyAt: null },
    });
    render(<AdminHomePage />);
    await screen.findByText("Audit log");
    expect(screen.queryByTestId("backup-warning")).toBeNull();
  });

  it("backs up now and clears the warning once a copy reaches the second disk", async () => {
    stubFetch({
      ok: true,
      body: {
        warnings: [{ code: "secondary_missing", message: "TCS_BACKUP_DIR is missing" }],
        lastBackupAt: null,
        lastSecondaryCopyAt: null,
      },
    });
    render(<AdminHomePage />);
    await screen.findByTestId("backup-warning");
    const now = new Date().toISOString();
    stubFetch({ ok: true, body: { warnings: [], lastBackupAt: now, lastSecondaryCopyAt: now } });
    fireEvent.click(screen.getByTestId("backup-now"));
    await waitFor(() => expect(screen.queryByTestId("backup-warning")).toBeNull());
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      "/api/v1/admin/backup",
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByTestId("backup-panel")).not.toHaveTextContent("none since");
  });

  it("says so when the backup fails, and keeps the warning", async () => {
    const warnings = [{ code: "secondary_missing", message: "TCS_BACKUP_DIR is missing" }];
    stubFetch({ ok: true, body: { warnings, lastBackupAt: null, lastSecondaryCopyAt: null } });
    render(<AdminHomePage />);
    await screen.findByTestId("backup-warning");
    stubFetch({
      ok: false,
      body: { error: { code: "backup_failed", message: "The backup failed." } },
    });
    fireEvent.click(screen.getByTestId("backup-now"));
    expect(await screen.findByText("The backup failed.")).toBeInTheDocument();
    expect(screen.getByTestId("backup-warning")).toBeInTheDocument();
  });

  it("warns when the backup status cannot be read", async () => {
    stubFetch({ ok: false, body: { error: { code: "internal", message: "boom" } } });
    render(<AdminHomePage />);
    await waitFor(() => {
      expect(screen.getByTestId("backup-warning")).toHaveTextContent(
        /Could not read backup status/,
      );
    });
  });
});
