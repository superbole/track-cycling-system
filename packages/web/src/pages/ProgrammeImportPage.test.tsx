import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProgrammeImportPage } from "./ProgrammeImportPage";

const meetingId = "00000000-0000-4000-8000-000000000001";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  fetchRaces: vi.fn(),
  downloadSampleProgrammeCsv: vi.fn(),
  dryRunProgrammeImport: vi.fn(),
  commitProgrammeImport: vi.fn(),
  isApiError: (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "code" in error &&
    "message" in error,
}));

import * as api from "../api";

const secretary = {
  kind: "official" as const,
  sessionId: "sess-1",
  meetingId,
  officialId: "off-1",
  tokenId: "tok-1",
  name: "Demo Secretary",
  roles: ["race_secretary" as const],
  tokenRoles: ["race_secretary" as const],
};

function meeting(publishedAt: string | null = null) {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const day = start.toISOString().slice(0, 10);
  return {
    id: meetingId,
    name: "Demo Meeting",
    startDate: day,
    endDate: day,
    venue: "Track",
    trackLengthM: 250,
    level: "national" as const,
    province: null,
    publishedAt,
    closedAt: null,
    startListUseRailSides: false,
    version: 0,
  };
}

const previewRace = {
  row: 2,
  eventNo: 1,
  discipline: "scratch" as const,
  raceGroup: "Elite Men",
  raceGroupGenerated: true,
  categories: ["elite-men"],
  distanceValue: 10,
  distanceUnit: "km" as const,
  laps: 40,
  riddenDistanceM: 10000,
  sprintIntervalLaps: null,
  day: null,
};

afterEach(() => {
  vi.resetAllMocks();
});

async function pickFile() {
  await waitFor(() => expect(screen.getByTestId("dry-run-import")).toBeInTheDocument());
  const file = new File(["event_no\n1\n"], "programme.csv", { type: "text/csv" });
  fireEvent.change(screen.getByTestId("programme-file"), { target: { files: [file] } });
  await waitFor(() => expect(screen.getByText("programme.csv")).toBeInTheDocument());
}

describe("ProgrammeImportPage", () => {
  it("previews computed laps and commits only after the dry run is valid", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(secretary);
    vi.mocked(api.fetchMeeting).mockResolvedValue(meeting());
    vi.mocked(api.fetchRaces).mockResolvedValue({ races: [] });
    vi.mocked(api.dryRunProgrammeImport).mockResolvedValue({
      dryRun: true,
      valid: true,
      rowCount: 1,
      errors: [],
      races: [previewRace],
    });
    vi.mocked(api.commitProgrammeImport).mockResolvedValue({
      dryRun: false,
      importedCount: 1,
      eventNos: [1],
    });

    render(<ProgrammeImportPage meetingId={meetingId} />);
    await pickFile();
    expect(screen.getByTestId("commit-import")).toBeDisabled();

    fireEvent.click(screen.getByTestId("dry-run-import"));
    await waitFor(() => expect(screen.getByTestId("import-preview")).toBeInTheDocument());
    expect(screen.getByText("Elite Men (generated)")).toBeInTheDocument();
    expect(screen.getByText("40")).toBeInTheDocument();
    expect(api.commitProgrammeImport).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("commit-import"));
    await waitFor(() =>
      expect(screen.getByTestId("import-message")).toHaveTextContent("Imported 1 race."),
    );
  });

  it("shows display names in the preview Discipline column", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(secretary);
    vi.mocked(api.fetchMeeting).mockResolvedValue(meeting());
    vi.mocked(api.fetchRaces).mockResolvedValue({ races: [] });
    vi.mocked(api.dryRunProgrammeImport).mockResolvedValue({
      dryRun: true,
      valid: true,
      rowCount: 3,
      errors: [],
      races: [
        { ...previewRace, row: 2, eventNo: 1, discipline: "points" as const },
        { ...previewRace, row: 3, eventNo: 2, discipline: "scratch" as const },
        { ...previewRace, row: 4, eventNo: 3, discipline: "1500m" as const },
      ],
    });

    render(<ProgrammeImportPage meetingId={meetingId} />);
    await pickFile();
    fireEvent.click(screen.getByTestId("dry-run-import"));
    const preview = await screen.findByTestId("import-preview");
    const cells = Array.from(preview.querySelectorAll("tbody tr")).map(
      (row) => row.querySelectorAll("td")[1]?.textContent,
    );
    expect(cells).toEqual(["Points Race", "Scratch Race", "1500"]);
  });

  it("shows row and column errors and keeps import disabled", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(secretary);
    vi.mocked(api.fetchMeeting).mockResolvedValue(meeting());
    vi.mocked(api.fetchRaces).mockResolvedValue({ races: [] });
    vi.mocked(api.dryRunProgrammeImport).mockResolvedValue({
      dryRun: true,
      valid: false,
      rowCount: 1,
      errors: [{ row: 2, column: "categories", message: 'Unknown category "Nope"' }],
      races: [],
    });

    render(<ProgrammeImportPage meetingId={meetingId} />);
    await pickFile();
    fireEvent.click(screen.getByTestId("dry-run-import"));
    await waitFor(() => expect(screen.getByTestId("import-errors")).toBeInTheDocument());
    expect(screen.getByText('Unknown category "Nope"')).toBeInTheDocument();
    expect(screen.getByTestId("commit-import")).toBeDisabled();
  });

  it("refuses the page after publication", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(secretary);
    vi.mocked(api.fetchMeeting).mockResolvedValue(
      meeting(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()),
    );
    vi.mocked(api.fetchRaces).mockResolvedValue({ races: [] });
    render(<ProgrammeImportPage meetingId={meetingId} />);
    await waitFor(() =>
      expect(screen.getByTestId("programme-import-denied")).toHaveTextContent("published"),
    );
  });

  it("refuses roles that cannot build the programme", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      ...secretary,
      roles: ["judge" as const],
      tokenRoles: ["judge" as const],
    });
    render(<ProgrammeImportPage meetingId={meetingId} />);
    await waitFor(() => expect(screen.getByTestId("programme-import-denied")).toBeInTheDocument());
  });
});
