import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectInlineError } from "../test/expectInlineError";
import { EntriesImportPage } from "./EntriesImportPage";

const meetingId = "00000000-0000-4000-8000-000000000001";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  fetchEntries: vi.fn(),
  downloadSampleEntriesCsv: vi.fn(),
  dryRunEntriesImport: vi.fn(),
  commitEntriesImport: vi.fn(),
  isApiError: (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "code" in error &&
    "message" in error,
}));

import * as api from "../api";

const officialMe = {
  kind: "official" as const,
  sessionId: "sess-1",
  meetingId,
  officialId: "off-1",
  tokenId: "tok-1",
  name: "Demo Secretary",
  roles: ["race_secretary" as const],
  tokenRoles: ["race_secretary" as const],
};

const csvText =
  "race_number,first_name,last_name,gender,category,province_or_club,events\n99,X,Y,M,elite-men,Club,points\n";

function meetingDatesFromNow(): { startDate: string; endDate: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EntriesImportPage", () => {
  it("re-runs dry run when commit returns csv_invalid so row errors are shown", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    vi.mocked(api.fetchMeeting).mockResolvedValue({
      id: meetingId,
      name: "Demo Meeting",
      ...meetingDatesFromNow(),
      venue: "Track",
      trackLengthM: 250,
      level: "national",
      province: null,
      publishedAt: null,
      closedAt: null,
      startListUseRailSides: false,
      version: 0,
    });
    vi.mocked(api.fetchEntries).mockResolvedValue({ entries: [] });
    vi.mocked(api.dryRunEntriesImport)
      .mockResolvedValueOnce({
        dryRun: true,
        valid: true,
        rowCount: 1,
        errors: [],
      })
      .mockResolvedValueOnce({
        dryRun: true,
        valid: false,
        rowCount: 1,
        errors: [{ row: 2, column: "race_number", message: "Race number already in meeting" }],
      });
    vi.mocked(api.commitEntriesImport).mockRejectedValue({
      status: 400,
      code: "csv_invalid",
      message: "CSV no longer valid for this meeting",
    });

    render(<EntriesImportPage meetingId={meetingId} />);
    await waitFor(() => {
      expect(screen.getByTestId("dry-run-import")).toBeInTheDocument();
    });

    const fileInput = screen.getByTestId("entries-csv-file");
    const file = new File([csvText], "entries.csv", { type: "text/csv" });
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => {
      expect(screen.getByText("entries.csv")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("dry-run-import"));
    await waitFor(() => {
      expect(screen.getByTestId("commit-import")).not.toBeDisabled();
    });

    for (const id of ["dry-run-import", "commit-import"]) {
      expect(screen.getByTestId(id)).not.toHaveAttribute("aria-describedby");
    }
    fireEvent.click(screen.getByTestId("commit-import"));

    await waitFor(() => {
      expect(api.dryRunEntriesImport).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("import-errors")).toBeInTheDocument();
    });
    expect(screen.getByText(/Race number already in meeting/i)).toBeInTheDocument();
    expect(screen.queryByText(/Imported/i)).not.toBeInTheDocument();
    // The error belongs to both buttons until the next try (#435).
    const message = screen.getByTestId("import-message");
    expectInlineError(message, screen.getByTestId("commit-import"));
    const shown = message.textContent!;
    for (const id of ["dry-run-import", "commit-import"]) {
      expect(screen.getByTestId(id)).toHaveAccessibleDescription(shown);
    }
  });
});
