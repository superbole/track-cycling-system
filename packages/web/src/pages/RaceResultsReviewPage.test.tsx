import {
  FinishOrderResponseSchema,
  PointsRaceEntryResponseSchema,
  RaceResponseSchema,
  RaceResultsResponseSchema,
  StartListResponseSchema,
  type AuthMeResponse,
} from "@tcs/shared";
import { cleanup, act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveContext, type LiveContextValue, type LiveUpdate } from "../live/liveContext";
import { formatWinnerTime, recordCell } from "../lib/recordLabels";
import { RaceResultsReviewPage } from "./RaceResultsReviewPage";

const meetingId = "00000000-0000-4000-8000-0000000000aa";
const raceId = "00000000-0000-4000-8000-0000000000bb";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchRace: vi.fn(),
  fetchRaceResults: vi.fn(),
  fetchStartList: vi.fn(),
  fetchPointsRace: vi.fn(),
  fetchFinishOrder: vi.fn(),
  fetchMeetingCategories: vi.fn(),
  putSprint: vi.fn(),
  putFinalLapOrder: vi.fn(),
  putFinishOrder: vi.fn(),
  putWinnerTime: vi.fn(),
  createLapEvent: vi.fn(),
  voidLapEvent: vi.fn(),
  updateStartListRiderStatus: vi.fn(),
  isApiError: (e: unknown) => typeof e === "object" && e !== null && "code" in e,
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

const startList = StartListResponseSchema.parse({
  raceId,
  startListClosedAt: null,
  eligibleEntryCount: 3,
  entries: [e1, u1, u2].map((rider, index) => ({
    id: `00000000-0000-4000-8000-00000000030${index}`,
    entryId: rider.entryId,
    startPosition: index + 1,
    startSide: null,
    status: index === 2 ? "DNF" : null,
    statusNote: index === 2 ? "lap 30" : null,
    relToPlace: null,
    version: 4,
    entry: {
      id: rider.entryId,
      meetingId,
      riderId: `00000000-0000-4000-8000-00000000040${index}`,
      raceNumber: rider.raceNumber,
      firstName: rider.firstName,
      lastName: rider.lastName,
      gender: "M",
      categoryId: rider.categoryId,
      provinceOrClub: "Club A",
      events: ["points"],
      version: 0,
      riderVersion: 0,
    },
  })),
});

const lapId = "00000000-0000-4000-8000-000000000501";
const points = PointsRaceEntryResponseSchema.parse({
  raceId,
  resultsVersion: 1,
  sprintLaps: [10, 20, 30, 40],
  sprints: [
    {
      raceId,
      sprintNo: 1,
      lapNo: 10,
      firstEntryId: e1.entryId,
      secondEntryId: u1.entryId,
      thirdEntryId: null,
      fourthEntryId: null,
      version: 2,
    },
  ],
  lapEvents: [
    {
      id: lapId,
      raceId,
      entryId: u1.entryId,
      delta: 1,
      lapNo: null,
      recordedBy: "judge_referee",
      voided: false,
      createdAt: "x",
    },
  ],
  finalLapOrder: {
    raceId,
    entryIds: [e1.entryId],
    missingEntryIds: [u1.entryId],
    finalSprintEntryIds: [e1.entryId],
    version: 5,
  },
});

const finish = FinishOrderResponseSchema.parse({
  raceId,
  finishOrderVersion: 3,
  winnerTimeVersion: 1,
  resultsVersion: 1,
  entries: [
    { entryId: e1.entryId, position: 1, isDraw: false },
    { entryId: u1.entryId, position: 2, isDraw: false },
  ],
  winnerTime: { overall: { timeMs: 118_420, entryIds: [e1.entryId] }, categories: [] },
  errors: [],
  warnings: [],
});

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.fetchStartList).mockResolvedValue(startList);
  vi.mocked(api.fetchPointsRace).mockResolvedValue(points);
  vi.mocked(api.fetchFinishOrder).mockResolvedValue(finish);
  vi.mocked(api.fetchMeetingCategories).mockResolvedValue({ categories: [] });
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
    expect(screen.queryByTestId("record-province-note")).toBeNull();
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
  });

  it("shows officials when the provincial record was not checked (#524)", async () => {
    const note = `Provincial record not checked: no province on this rider's entry (it says "Club A").`;
    vi.mocked(api.fetchRaceResults).mockResolvedValue({
      ...results,
      recordCheck: {
        status: "checked",
        message: null,
        provincialMessage: note,
        pendingSignOff: false,
      },
    });
    render(<RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />);
    expect((await screen.findByTestId("record-province-note")).textContent).toBe(note);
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
      const button = await screen.findByTestId("sign-off-button");
      const final = screen.getByTestId("review-final-lap");
      expect(final.textContent).toContain("Not in the order");
      vi.mocked(api.fetchRaceResults).mockResolvedValue({ ...results, resultsVersion: 2 });
      vi.mocked(api.fetchPointsRace).mockResolvedValue({
        ...points,
        finalLapOrder: { ...points.finalLapOrder, missingEntryIds: [] },
      });
      fireEvent.click(button);
      await screen.findByTestId("results-notice");
      // The other sections reload too, and the notice stays (#489).
      await waitFor(() =>
        expect(screen.getByTestId("review-final-lap").textContent).not.toContain(
          "Not in the order",
        ),
      );
      expect(screen.getByTestId("results-notice")).toBeTruthy();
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

  describe("review sections and corrections (#38)", () => {
    const refereeAuth = {
      kind: "official",
      meetingId,
      roles: ["judge_referee"],
    } as unknown as AuthMeResponse;

    async function open(
      overrides: Partial<typeof race> = {},
      auth: AuthMeResponse = pcAuth,
      live: Partial<LiveContextValue> = {},
    ) {
      vi.mocked(api.fetchAuthMe).mockResolvedValue(auth);
      vi.mocked(api.fetchRace).mockResolvedValue({ ...race, ...overrides });
      vi.mocked(api.fetchRaceResults).mockResolvedValue(results);
      render(
        <LiveContext.Provider
          value={{
            status: "connected",
            writesBlocked: false,
            subscribe: () => () => undefined,
            ...live,
          }}
        >
          <RaceResultsReviewPage meetingId={meetingId} raceId={raceId} />
        </LiveContext.Provider>,
      );
      await screen.findByTestId("review-entries");
    }
    const change = (testId: string, value: string) =>
      fireEvent.change(screen.getByTestId(testId), { target: { value } });
    const button = (testId: string) => screen.getByTestId(testId) as HTMLButtonElement;

    it("shows entries, statuses, sprints, lap events and the final-lap order", async () => {
      await open();
      expect(screen.getByTestId("review-entries").textContent).toContain("DNF (lap 30)");
      const sprints = screen.getByTestId("review-sprints").textContent;
      expect(sprints).toContain("#101 Rider 101");
      expect(sprints).toContain("Final");
      expect(screen.getByTestId("review-laps").textContent).toContain("#102 Rider 102 +1 lap");
      expect(screen.getByTestId("review-final-lap-missing").textContent).toContain("#102");
      expect(screen.queryByTestId("review-finish")).toBeNull();
    });

    it("shows the finishing order and winner's time for a Scratch Race", async () => {
      await open({ discipline: "scratch" });
      expect(screen.getByTestId("review-finish").textContent).toContain("2. #102");
      expect(screen.getByTestId("review-time").textContent).toContain("1:58.42");
      expect(screen.queryByTestId("review-sprints")).toBeNull();
    });

    it("saves a sprint correction only with a change and a reason", async () => {
      await open();
      fireEvent.click(button("correct-sprint"));
      expect(button("correction-sprint-save").disabled).toBe(true);
      change("correction-sprint-place-2", "");
      expect(button("correction-sprint-save").disabled).toBe(true);
      change("correction-sprint-reason", " Judge's sheet ");
      vi.mocked(api.putSprint).mockResolvedValue({} as never);
      fireEvent.click(button("correction-sprint-save"));
      await waitFor(() => expect(api.putSprint).toHaveBeenCalled());
      const [, sprintNo, input] = vi.mocked(api.putSprint).mock.calls[0]!;
      expect(sprintNo).toBe(1);
      expect(input).toMatchObject({
        firstEntryId: e1.entryId,
        secondEntryId: null,
        version: 2,
        reason: "Judge's sheet",
      });
      await screen.findByTestId("correct-sprint");
      expect(localStorage.length).toBe(0);
    });

    it("sends the chosen rider's own version with a status correction", async () => {
      await open();
      fireEvent.click(button("correct-status"));
      change("correction-status-rider", e1.entryId);
      change("correction-status-code", "DSQ");
      change("correction-status-reason", "Jury decision");
      vi.mocked(api.updateStartListRiderStatus).mockResolvedValue({} as never);
      fireEvent.click(button("correction-status-save"));
      await waitFor(() => expect(api.updateStartListRiderStatus).toHaveBeenCalled());
      const call = vi.mocked(api.updateStartListRiderStatus).mock.calls[0]!;
      expect(call[1]).toBe(e1.entryId);
      expect(call[2]).toEqual({ status: "DSQ", statusNote: null, reason: "Jury decision" });
      expect(call[4]).toBe(4);
    });

    it("names the role on a status conflict restored after a reload (#485)", async () => {
      await open();
      fireEvent.click(button("correct-status"));
      change("correction-status-rider", e1.entryId);
      change("correction-status-code", "DSQ");
      cleanup();

      // While the page was closed the Judge Referee changed the same rider.
      vi.mocked(api.fetchStartList).mockResolvedValue({
        ...startList,
        entries: startList.entries.map((row) =>
          row.entryId === e1.entryId
            ? { ...row, status: "DNF", version: row.version + 1, changedByRole: "judge_referee" }
            : row,
        ),
      } as typeof startList);
      await open();
      expect((await screen.findByTestId("correction-status-conflict")).textContent).toContain(
        "Judge Referee",
      );
    });

    it("voids a lap event with a reason", async () => {
      await open();
      fireEvent.click(button("correct-lap"));
      change("correction-lap-action", "void");
      change("correction-lap-event", lapId);
      change("correction-lap-reason", "Wrong rider");
      vi.mocked(api.voidLapEvent).mockResolvedValue({} as never);
      fireEvent.click(button("correction-lap-save"));
      await waitFor(() => expect(api.voidLapEvent).toHaveBeenCalled());
      const call = vi.mocked(api.voidLapEvent).mock.calls[0]!;
      expect([call[1], call[3]]).toEqual([lapId, "Wrong rider"]);
    });

    it("keeps the draft on a 409 and lets the PC keep it over the new server copy", async () => {
      await open();
      fireEvent.click(button("correct-final-lap"));
      change("order-editor-add", u1.entryId);
      change("correction-final-lap-reason", "Photo finish");
      vi.mocked(api.putFinalLapOrder).mockRejectedValueOnce({
        status: 409,
        code: "version_conflict",
        message: "This was changed by Judge; reload and check",
      });
      vi.mocked(api.fetchPointsRace).mockResolvedValue({
        ...points,
        finalLapOrder: { ...points.finalLapOrder, entryIds: [u1.entryId], version: 6 },
      });
      fireEvent.click(button("correction-final-lap-save"));
      const conflict = await screen.findByTestId("correction-final-lap-conflict");
      expect(conflict.textContent).toContain("changed by Judge");
      expect(button("correction-final-lap-save").disabled).toBe(true);
      fireEvent.click(button("correction-final-lap-conflict-keep-draft"));
      vi.mocked(api.putFinalLapOrder).mockResolvedValueOnce({} as never);
      fireEvent.click(button("correction-final-lap-save"));
      await waitFor(() => expect(api.putFinalLapOrder).toHaveBeenCalledTimes(2));
      const call = vi.mocked(api.putFinalLapOrder).mock.calls[1]!;
      expect(call.slice(1, 3)).toEqual([[e1.entryId, u1.entryId], 6]);
      expect(call[4]).toBe("Photo finish");
    });

    it("retries an unanswered lap correction with the same key, even after a reload", async () => {
      await open();
      fireEvent.click(button("correct-lap"));
      change("correction-lap-rider", e1.entryId);
      change("correction-lap-reason", "Missed lap");
      vi.mocked(api.createLapEvent).mockRejectedValueOnce(new TypeError("network"));
      fireEvent.click(button("correction-lap-save"));
      await screen.findByTestId("correction-lap-not-confirmed");
      document.body.replaceChildren();
      await open();
      vi.mocked(api.createLapEvent).mockResolvedValueOnce({} as never);
      fireEvent.click(button("correction-lap-save"));
      await waitFor(() => expect(api.createLapEvent).toHaveBeenCalledTimes(2));
      const [first, second] = vi.mocked(api.createLapEvent).mock.calls;
      expect(second![2]).toBe(first![2]);
    });

    it("offers corrections to the PC only, and never on an official race", async () => {
      await open({}, refereeAuth);
      expect(screen.queryByTestId("correct-status")).toBeNull();
      document.body.replaceChildren();
      await open({ status: "official" });
      expect(screen.queryByTestId("correct-status")).toBeNull();
    });

    it.each([
      ["provisional", "sign-off-button"],
      ["official", "reopen-button"],
      ["corrected", "back-to-provisional-button"],
    ] as const)("blocks the %s race state button while offline (#472)", async (status, testId) => {
      await open({ status }, pcAuth, { writesBlocked: true });
      if (status === "official") change("reopen-reason", "Protest upheld");
      expect(screen.getByTestId("offline-not-saved")).toBeTruthy();
      expect(button(testId).disabled).toBe(true);
      cleanup();

      await open({ status });
      if (status === "official") change("reopen-reason", "Protest upheld");
      expect(button(testId).disabled).toBe(false);
    });

    it("blocks saving a correction while offline and keeps the draft", async () => {
      await open({}, pcAuth, { writesBlocked: true });
      fireEvent.click(button("correct-sprint"));
      change("correction-sprint-place-1", "");
      change("correction-sprint-reason", "Sheet");
      expect(screen.getByTestId("offline-not-saved")).toBeTruthy();
      expect(button("correction-sprint-save").disabled).toBe(true);
      fireEvent.submit(screen.getByTestId("correction-sprint"));
      expect(api.putSprint).not.toHaveBeenCalled();
    });

    it("offers only riders still in the race, plus one already saved in that sprint (#488)", async () => {
      const offered = (testId: string) =>
        [...(screen.getByTestId(testId) as HTMLSelectElement).options].map((o) => o.value);
      vi.mocked(api.fetchPointsRace).mockResolvedValue({
        ...points,
        sprints: [{ ...points.sprints[0]!, thirdEntryId: u2.entryId }],
      });
      await open();
      fireEvent.click(button("correct-lap"));
      expect(offered("correction-lap-rider")).toEqual(["", e1.entryId, u1.entryId]);
      fireEvent.click(button("correct-sprint"));
      // u2 is DNF but was saved 3rd in sprint 1.
      expect(offered("correction-sprint-place-4")).toContain(u2.entryId);
      change("correction-sprint-no", "2");
      expect(offered("correction-sprint-place-4")).toEqual(["", e1.entryId, u1.entryId]);
    });

    it("warns when another official changes the results, and clears a ticked confirmation", async () => {
      let push: (update: LiveUpdate) => void = () => undefined;
      await open({}, pcAuth, {
        subscribe: (listener) => {
          push = listener;
          return () => undefined;
        },
      });
      vi.mocked(api.signOffRace).mockRejectedValueOnce({
        status: 409,
        code: "sign_off_gaps_unconfirmed",
        message: "gaps",
        gaps: [
          {
            entryId: u1.entryId,
            raceNumber: "102",
            firstName: "Rider",
            lastName: "102",
            gap: "place",
          },
        ],
      });
      fireEvent.click(button("sign-off-button"));
      fireEvent.click(await screen.findByTestId("confirm-gaps"));
      vi.mocked(api.fetchRaceResults).mockResolvedValue({ ...results, resultsVersion: 2 });
      act(() => push({ kind: "event", type: "results.updated", data: {} as never }));
      expect((await screen.findByTestId("results-notice")).textContent).toContain(
        "Another official changed this race",
      );
      expect(screen.queryByTestId("confirm-gaps")).toBeNull();
    });

    it("lets the PC return a race with gaps to provisional after the warning", async () => {
      await open({ status: "corrected", discipline: "scratch" });
      vi.mocked(api.updateRaceStatus).mockRejectedValueOnce({
        status: 409,
        code: "results_incomplete",
        message: "Missing top 3 places: 2 of 3 entered.",
      });
      fireEvent.click(button("back-to-provisional-button"));
      expect((await screen.findByTestId("provisional-incomplete")).textContent).toContain(
        "Missing top 3",
      );
      vi.mocked(api.updateRaceStatus).mockResolvedValueOnce({} as never);
      fireEvent.click(button("back-to-provisional-button"));
      await waitFor(() => expect(api.updateRaceStatus).toHaveBeenCalledTimes(2));
      expect(vi.mocked(api.updateRaceStatus).mock.calls[1]![1]).toEqual({
        status: "provisional",
        acknowledgeWarnings: true,
      });
    });
  });
});
