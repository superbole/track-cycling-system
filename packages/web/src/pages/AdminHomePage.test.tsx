import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminHomePage } from "./AdminHomePage";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubFetch(backup: { ok: boolean; body: unknown }) {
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
          }),
        };
      }
      return { ok: backup.ok, status: backup.ok ? 200 : 500, json: async () => backup.body };
    }),
  );
}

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
