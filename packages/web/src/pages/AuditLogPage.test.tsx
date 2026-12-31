import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditLogPage } from "./AuditLogPage";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AuditLogPage", () => {
  it("shows access denied when the API returns 403", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({
          error: { code: "forbidden", message: "System Admin access required" },
        }),
      }),
    );

    render(<AuditLogPage />);

    await waitFor(() => {
      expect(screen.getByTestId("audit-denied")).toHaveTextContent("System Admin access required");
    });
  });

  it("renders audit rows for System Admin", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          total: 1,
          entries: [
            {
              id: 1,
              at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
              meetingId: null,
              raceId: null,
              actorTokenId: null,
              actorRole: "system_admin",
              actorName: null,
              action: "backup.restore",
              entity: "database",
              entityId: "tcs.sqlite",
              before: null,
              after: { carriedRevocations: 1 },
              reason: null,
            },
          ],
        }),
      }),
    );

    render(<AuditLogPage />);

    await waitFor(() => {
      expect(screen.getByTestId("audit-table")).toBeInTheDocument();
    });
    expect(screen.getByText("backup.restore")).toBeInTheDocument();
    expect(screen.getByText("system_admin")).toBeInTheDocument();
  });
});
