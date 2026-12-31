import { RaceResponseSchema, RaceResultsResponseSchema, type AuthMeResponse } from "@tcs/shared";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatWinnerTime, recordCell } from "../lib/recordLabels";
import { RaceResultsReviewPage } from "./RaceResultsReviewPage";

const meetingId = "00000000-0000-4000-8000-0000000000aa";
const raceId = "00000000-0000-4000-8000-0000000000bb";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchRace: vi.fn(),
  fetchRaceResults: vi.fn(),
  isApiError: () => false,
  isSignOffConflict: (e: unknown) =>
    typeof e === "object" && e !== null && "results" in e
      ? true
      : (e as { gaps?: unknown })?.gaps !== undefined,
  signOffRace: vi.fn(),
  reopenRace: vi.fn(),
  updateRaceStatus: vi.fn(),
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
  recordCheck: { status: "not_applicable", message: null, pendingSignOff: false },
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
      recordCheck: { status: "not_applicable", message: null, pendingSignOff: false },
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

  it("shows a pending record flag and the combined-race message for a 1500m", async () => {
    const flagged = {
      ...row(1, "elite-men", 1, 1, null),
      winnerTimeMs: 109_800,
      recordFlag: "national_broken" as const,
    };
    vi.mocked(api.fetchAuthMe).mockResolvedValue(pcAuth);
    vi.mocked(api.fetchRace).mockResolvedValue({
      ...race,
      discipline: "1500m",
      categories: ["elite-men"],
    });
    vi.mocked(api.fetchRaceResults).mockResolvedValue(
      RaceResultsResponseSchema.parse({
        raceId,
        resultsVersion: 2,
        recordCheck: { status: "checked", message: null, pendingSignOff: true },
        overall: [flagged],
        categories: [
          {
            categoryId: "elite-men",
            name: "Elite Men",
            results: [flagged],
            subClassifications: [],
          },
        ],
      }),
    );
    render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => expect(screen.getByTestId("record-pending")).toBeTruthy());
    const table = within(screen.getByTestId("results-overall-table"));
    expect(table.getByText("1:49.80")).toBeTruthy();
    expect(table.getByText(/Record\? — awaiting sign-off \(National record broken\)/)).toBeTruthy();
    expect(screen.queryByTestId("record-check-note")).toBeNull();
  });

  it("shows why a 1500m was not checked against records", async () => {
    const message = "Not checked against records: distance ridden 1371 m";
    vi.mocked(api.fetchAuthMe).mockResolvedValue(pcAuth);
    vi.mocked(api.fetchRace).mockResolvedValue({
      ...race,
      discipline: "1500m",
      categories: ["elite-men"],
    });
    vi.mocked(api.fetchRaceResults).mockResolvedValue({
      raceId,
      resultsVersion: 1,
      recordCheck: { status: "not_checked_distance", message, pendingSignOff: false },
      overall: [],
      categories: [],
    });
    render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => expect(screen.getByTestId("record-check-note").textContent).toBe(message));
    expect(screen.queryByTestId("record-pending")).toBeNull();
  });

  it("formats times and the signed-off label", () => {
    expect(formatWinnerTime(110_000)).toBe("1:50.00");
    expect(formatWinnerTime(null)).toBe("");
    const signed = {
      ...row(1, "elite-men", 1, 1, null),
      recordFlag: "national_equalled" as const,
      recordSignedOff: true,
    };
    expect(recordCell(signed)).toBe("National record equalled (signed off)");
  });

  describe("sign-off and reopen", () => {
    const jrAuth = {
      kind: "official",
      meetingId,
      roles: ["judge_referee"],
    } as unknown as AuthMeResponse;
    const judgeAuth = {
      kind: "official",
      meetingId,
      roles: ["judge"],
    } as unknown as AuthMeResponse;

    function setup(auth: AuthMeResponse, status: "provisional" | "official" | "corrected") {
      vi.mocked(api.fetchAuthMe).mockResolvedValue(auth);
      vi.mocked(api.fetchRace).mockResolvedValue({ ...race, status });
      vi.mocked(api.fetchRaceResults).mockResolvedValue(results);
      render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    }

    it("signs off a provisional race with the results version", async () => {
      setup(jrAuth, "provisional");
      const button = await screen.findByTestId("sign-off-button");
      vi.mocked(api.signOffRace).mockResolvedValue({} as never);
      fireEvent.click(button);
      await waitFor(() => expect(api.signOffRace).toHaveBeenCalled());
      const call = vi.mocked(api.signOffRace).mock.calls[0]!;
      expect(call[1]).toMatchObject({ resultsVersion: 1, recordFlagsConfirmed: false });
    });

    it("lists gaps and requires confirmation before signing off again", async () => {
      setup(pcAuth, "provisional");
      vi.mocked(api.signOffRace).mockRejectedValueOnce({
        status: 409,
        code: "sign_off_gaps_unconfirmed",
        message: "gaps",
        gaps: [
          {
            entryId: "00000000-0000-4000-8000-000000000299",
            raceNumber: "103",
            firstName: "Rider",
            lastName: "103",
            gap: "final_lap_order",
          },
        ],
      });
      fireEvent.click(await screen.findByTestId("sign-off-button"));
      const list = await screen.findByTestId("signoff-gaps");
      expect(list.textContent).toContain("103");
      const button = screen.getByTestId("sign-off-button") as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      fireEvent.click(screen.getByTestId("confirm-gaps"));
      expect(button.disabled).toBe(false);
      vi.mocked(api.signOffRace).mockResolvedValueOnce({} as never);
      fireEvent.click(button);
      await waitFor(() => expect(api.signOffRace).toHaveBeenCalledTimes(2));
      expect(vi.mocked(api.signOffRace).mock.calls[1]![1]).toMatchObject({ confirmGaps: true });
    });

    it("shows the new results when the results version changed", async () => {
      setup(pcAuth, "provisional");
      vi.mocked(api.signOffRace).mockRejectedValueOnce({
        status: 409,
        code: "results_version_conflict",
        message: "changed",
        results: { ...results, resultsVersion: 2 },
      });
      fireEvent.click(await screen.findByTestId("sign-off-button"));
      await screen.findByTestId("results-notice");
    });

    it("hides sign-off from a Judge", async () => {
      setup(judgeAuth, "provisional");
      await screen.findByTestId("signoff-panel");
      expect(screen.queryByTestId("sign-off-button")).toBeNull();
    });

    it("lets only the PC reopen, and only with a reason", async () => {
      setup(jrAuth, "official");
      await screen.findByTestId("signoff-panel");
      expect(screen.queryByTestId("reopen-button")).toBeNull();
    });

    it("reopens with a reason", async () => {
      setup(pcAuth, "official");
      const button = (await screen.findByTestId("reopen-button")) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      fireEvent.change(screen.getByTestId("reopen-reason"), { target: { value: "Wrong order" } });
      vi.mocked(api.reopenRace).mockResolvedValue({} as never);
      fireEvent.click(button);
      await waitFor(() => expect(api.reopenRace).toHaveBeenCalled());
      expect(vi.mocked(api.reopenRace).mock.calls[0]![1]).toEqual({ reason: "Wrong order" });
    });

    it("offers return to provisional to the PC on a corrected race", async () => {
      setup(pcAuth, "corrected");
      vi.mocked(api.updateRaceStatus).mockResolvedValue({} as never);
      fireEvent.click(await screen.findByTestId("back-to-provisional-button"));
      await waitFor(() => expect(api.updateRaceStatus).toHaveBeenCalled());
    });
  });
});
