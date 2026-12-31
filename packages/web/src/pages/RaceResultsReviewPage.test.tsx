import { RaceResponseSchema, RaceResultsResponseSchema, type AuthMeResponse } from "@tcs/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RaceResultsReviewPage } from "./RaceResultsReviewPage";

const meetingId = "00000000-0000-4000-8000-0000000000aa";
const raceId = "00000000-0000-4000-8000-0000000000bb";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchRace: vi.fn(),
  fetchRaceResults: vi.fn(),
  isApiError: () => false,
}));

import * as api from "../api";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

afterEach(() => {
  vi.restoreAllMocks();
});

const race = RaceResponseSchema.parse({
  id: raceId,
  meetingId,
  eventNo: 4,
  day: 1,
  discipline: "points",
  round: null,
  raceGroup: "Elite & U23 Men",
  categories: ["elite-men", "u23-men"],
  distanceValue: 10,
  distanceUnit: "km",
  laps: 40,
  riddenDistanceM: 10_000,
  sprintIntervalLaps: 10,
  startTime: null,
  status: "provisional",
  cancelReason: null,
  startListClosedAt: null,
  version: 3,
});

function row(
  n: number,
  categoryId: string,
  overall: number | null,
  cat: number | null,
  sub: number | null,
) {
  const hex = String(n).padStart(2, "0");
  return {
    id: `00000000-0000-4000-8000-0000000001${hex}`,
    raceId,
    entryId: `00000000-0000-4000-8000-0000000002${hex}`,
    raceNumber: String(100 + n),
    firstName: "Rider",
    lastName: String(100 + n),
    categoryId,
    overallPlace: overall,
    categoryPlace: cat,
    subClassificationPlace: sub,
    totalPoints: null,
    finishOrderFinalLap: null,
    winnerTimeMs: null,
    recordFlag: "none",
    recordSignedOff: false,
    status: null,
    version: 0,
  };
}

const e1 = row(1, "elite-men", 1, 1, null);
const u1 = row(2, "u23-men", 2, 2, 1);
const u2 = row(3, "u23-men", 3, 3, 2);

const results = RaceResultsResponseSchema.parse({
  raceId,
  resultsVersion: 1,
  overall: [e1, u1, u2],
  categories: [
    {
      categoryId: "elite-men",
      name: "Elite Men",
      results: [e1, u1, u2],
      subClassifications: [{ categoryId: "u23-men", name: "U23 Men", results: [u1, u2] }],
    },
  ],
});

const pcAuth = { kind: "official", meetingId, roles: ["pc"] } as unknown as AuthMeResponse;

describe("RaceResultsReviewPage", () => {
  it("shows the overall result, the category split and the U23 sub-classification", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(pcAuth);
    vi.mocked(api.fetchRace).mockResolvedValue(race);
    vi.mocked(api.fetchRaceResults).mockResolvedValue(results);
    render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);

    await waitFor(() => expect(screen.getByTestId("results-overall-table")).toBeTruthy());
    const overall = within(screen.getByTestId("results-overall-table"));
    expect(overall.getAllByRole("row")).toHaveLength(4);

    const elite = within(screen.getByTestId("results-category-table-elite-men"));
    expect(elite.getAllByRole("row")[2]?.textContent).toContain("2");
    const sub = within(screen.getByTestId("results-sub-table-u23-men"));
    const subRows = sub.getAllByRole("row");
    expect(subRows).toHaveLength(3);
    // U23 rider 2nd overall is 1st in the U23 sub-classification.
    expect(subRows[1]?.textContent).toContain("102");
    expect(subRows[1]?.firstElementChild?.textContent).toBe("1");
  });

  it("shows an empty state before results exist", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(pcAuth);
    vi.mocked(api.fetchRace).mockResolvedValue(race);
    vi.mocked(api.fetchRaceResults).mockResolvedValue({
      raceId,
      resultsVersion: 0,
      overall: [],
      categories: [],
    });
    render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => expect(screen.getByTestId("results-empty")).toBeTruthy());
  });

  it("denies a session from another meeting", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      meetingId: "00000000-0000-4000-8000-0000000000ff",
      roles: ["pc"],
    } as unknown as AuthMeResponse);
    render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => expect(screen.getByText(/outside your session scope/)).toBeTruthy());
  });

  it("announces loading as a status and denied/error as alerts", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(pcAuth);
    vi.mocked(api.fetchRace).mockResolvedValue(race);
    vi.mocked(api.fetchRaceResults).mockReturnValue(new Promise(() => {}));
    const loading = render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    expect(screen.getByRole("status").textContent).toContain("Loading results");
    loading.unmount();

    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      meetingId: "00000000-0000-4000-8000-0000000000ff",
      roles: ["pc"],
    } as unknown as AuthMeResponse);
    const denied = render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/outside your session/),
    );
    denied.unmount();

    vi.mocked(api.fetchAuthMe).mockResolvedValue(pcAuth);
    vi.mocked(api.fetchRaceResults).mockRejectedValue(new Error("boom"));
    render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Unable to load"));
  });
});
