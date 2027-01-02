import {
  FinishOrderResponseSchema,
  RaceResponseSchema,
  StartListResponseSchema,
  type AuthMeResponse,
} from "@tcs/shared";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveContext } from "../live/liveContext";
import { RaceFinishOrderPage } from "./RaceFinishOrderPage";

const meetingId = "00000000-0000-4000-8000-0000000000aa";
const raceId = "00000000-0000-4000-8000-0000000000bb";
const ids = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000010${n}`);

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchRace: vi.fn(),
  fetchStartList: vi.fn(),
  fetchFinishOrder: vi.fn(),
  putFinishOrder: vi.fn(),
  putWinnerTime: vi.fn(),
  updateRaceStatus: vi.fn(),
  isApiError: (error: unknown) =>
    typeof error === "object" && error !== null && "status" in error && "message" in error,
  isFinishOrderVersionConflict: vi.fn(() => false),
}));

import * as api from "../api";

afterEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});

function raceOf(discipline: "scratch" | "1500m", categories = ["elite-men"]) {
  return RaceResponseSchema.parse({
    id: raceId,
    meetingId,
    eventNo: 7,
    day: 1,
    discipline,
    round: null,
    raceGroup: "Elite Men",
    categories,
    distanceValue: discipline === "1500m" ? 1500 : 10,
    distanceUnit: discipline === "1500m" ? "m" : "km",
    laps: 6,
    riddenDistanceM: 1500,
    sprintIntervalLaps: null,
    startTime: null,
    status: "racing",
    cancelReason: null,
    startListClosedAt: null,
    version: 4,
  });
}

const startList = StartListResponseSchema.parse({
  raceId,
  startListClosedAt: null,
  eligibleEntryCount: 4,
  entries: ids.map((id, index) => ({
    id,
    entryId: id,
    startPosition: index + 1,
    startSide: null,
    status: null,
    statusNote: null,
    relToPlace: null,
    version: 1,
    entry: {
      id,
      meetingId,
      riderId: "00000000-0000-4000-8000-0000000000c1",
      raceNumber: String(21 + index),
      categoryId: "elite-men",
      provinceOrClub: "Club",
      events: ["scratch"],
      firstName: "Rider",
      lastName: String(21 + index),
      gender: "M",
      version: 1,
      riderVersion: 1,
      csaId: null,
    },
  })),
});

function serverState(overrides: Record<string, unknown> = {}) {
  return FinishOrderResponseSchema.parse({
    raceId,
    finishOrderVersion: 0,
    winnerTimeVersion: 0,
    resultsVersion: 0,
    entries: [],
    winnerTime: { overall: { timeMs: null, entryIds: [] }, categories: [] },
    errors: [],
    warnings: [],
    ...overrides,
  });
}

const judge = { kind: "official", meetingId, roles: ["judge"] } as unknown as AuthMeResponse;
const secretary = {
  kind: "official",
  meetingId,
  roles: ["race_secretary"],
} as unknown as AuthMeResponse;

function mockLoad(auth: AuthMeResponse, race = raceOf("scratch"), state = serverState()) {
  vi.mocked(api.fetchAuthMe).mockResolvedValue(auth);
  vi.mocked(api.fetchRace).mockResolvedValue(race);
  vi.mocked(api.fetchStartList).mockResolvedValue(startList);
  vi.mocked(api.fetchFinishOrder).mockResolvedValue(state);
}

describe("RaceFinishOrderPage", () => {
  it("saves a finishing order with a draw numbered 1, 2, 2, 4", async () => {
    mockLoad(judge);
    vi.mocked(api.putFinishOrder).mockResolvedValue(serverState({ finishOrderVersion: 1 }));
    const user = userEvent.setup();
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => expect(screen.getByTestId("finish-order-unplaced")).toBeTruthy());

    for (const id of ids) {
      await user.click(screen.getByTestId(`finish-order-add-${id}`));
    }
    await user.click(screen.getByTestId(`finish-order-draw-${ids[2]}`));
    await user.click(screen.getByTestId("finish-order-save"));

    await waitFor(() => expect(api.putFinishOrder).toHaveBeenCalled());
    const call = vi.mocked(api.putFinishOrder).mock.calls[0]!;
    expect(call[1].entries.map((row) => row.position)).toEqual([1, 2, 2, 4]);
    expect(call[3]).toBe(0);
  });

  it("sends nothing while offline and keeps the draft (#509)", async () => {
    mockLoad(judge);
    const user = userEvent.setup();
    render(
      <LiveContext.Provider
        value={{ status: "offline", writesBlocked: true, subscribe: () => () => undefined }}
      >
        <RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />
      </LiveContext.Provider>,
    );
    await user.click(await screen.findByTestId(`finish-order-add-${ids[0]}`));
    const save = screen.getByTestId("finish-order-save");
    expect(save).toBeDisabled();
    await user.click(save);
    expect(api.putFinishOrder).not.toHaveBeenCalled();
    expect(screen.queryByTestId(`finish-order-add-${ids[0]}`)).toBeNull();
  });

  it("asks for the reason once the race turns out to be reopened (#482)", async () => {
    mockLoad(judge, { ...raceOf("scratch"), status: "provisional" });
    const user = userEvent.setup();
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await user.click(await screen.findByTestId(`finish-order-add-${ids[0]}`));
    expect(screen.queryByTestId("correction-reason")).toBeNull();

    // Reopened meanwhile: the server refuses, and the page then shows the field.
    vi.mocked(api.putFinishOrder).mockRejectedValueOnce({
      status: 400,
      code: "correction_reason_required",
      message: "This race was reopened. Give the reason for the correction.",
    });
    vi.mocked(api.fetchRace).mockResolvedValue({ ...raceOf("scratch"), status: "corrected" });
    await user.click(screen.getByTestId("finish-order-save"));
    const field = await screen.findByTestId("correction-reason");
    await user.click(screen.getByTestId("finish-order-save"));
    expect(api.putFinishOrder).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field);

    vi.mocked(api.putFinishOrder).mockResolvedValue(serverState({ finishOrderVersion: 1 }));
    await user.type(field, "Photo finish");
    await user.click(screen.getByTestId("finish-order-save"));
    await waitFor(() => expect(api.putFinishOrder).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.putFinishOrder).mock.calls[1]![1].reason).toBe("Photo finish");
  });

  it("requires a valid winner's time and sends integer milliseconds", async () => {
    mockLoad(judge, raceOf("1500m"));
    vi.mocked(api.putWinnerTime).mockResolvedValue(
      serverState({
        winnerTimeVersion: 1,
        winnerTime: { overall: { timeMs: 118_420, entryIds: [] }, categories: [] },
      }),
    );
    const user = userEvent.setup();
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    const input = await screen.findByTestId("winner-time-input");

    await user.type(input, "soon");
    await user.click(screen.getByTestId("winner-time-save"));
    expect(screen.getByTestId("winner-time-error")).toBeTruthy();
    expect(api.putWinnerTime).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, "1:58.420");
    await user.click(screen.getByTestId("winner-time-save"));
    await waitFor(() => expect(api.putWinnerTime).toHaveBeenCalled());
    expect(vi.mocked(api.putWinnerTime).mock.calls[0]![1]).toEqual({ overallMs: 118_420 });
  });

  it("keeps a relegated rider in the pick list and hides no-place statuses (#457)", async () => {
    mockLoad(judge);
    const statuses = ["REL", "DNS", "WBC", null];
    vi.mocked(api.fetchStartList).mockResolvedValue({
      ...startList,
      entries: startList.entries.map((row, index) => ({
        ...row,
        status: statuses[index] as never,
      })),
    });
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await screen.findByTestId("finish-order-unplaced");
    expect(screen.getByTestId(`finish-order-add-${ids[0]}`)).toBeTruthy();
    expect(screen.getByTestId(`finish-order-add-${ids[3]}`)).toBeTruthy();
    expect(screen.queryByTestId(`finish-order-add-${ids[1]}`)).toBeNull();
    expect(screen.queryByTestId(`finish-order-add-${ids[2]}`)).toBeNull();
  });

  it("labels combined 1500 category winners with display names (#456)", async () => {
    mockLoad(
      judge,
      raceOf("1500m", ["elite-men", "not-a-known-category"]),
      serverState({
        winnerTime: {
          overall: { timeMs: null, entryIds: [] },
          categories: [
            { categoryId: "elite-men", timeMs: null, entryIds: [] },
            { categoryId: "not-a-known-category", timeMs: null, entryIds: [] },
          ],
        },
      }),
    );
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await screen.findByTestId("winner-time-category-elite-men");
    expect(screen.getByText(/Elite Men winner \(optional/)).toBeTruthy();
    expect(screen.queryByText(/^elite-men winner/)).toBeNull();
    expect(screen.getByText(/not-a-known-category winner \(optional/)).toBeTruthy();
  });

  it("lists missing riders from the server warning", async () => {
    mockLoad(
      judge,
      raceOf("scratch"),
      serverState({
        warnings: [
          {
            code: "missing_top_3",
            message: "Top 3 places are not all entered.",
            entryIds: [ids[3]],
          },
        ],
      }),
    );
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    const issues = await screen.findByTestId("finish-order-issues");
    expect(issues.textContent).toContain("Top 3 places are not all entered.");
    expect(issues.textContent).toContain("24 Rider 24");
  });

  it("lets the Race Secretary enter a 1500 time but not the finishing order", async () => {
    mockLoad(secretary, raceOf("1500m"));
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    expect(await screen.findByTestId("winner-time-save")).toBeTruthy();
    expect(screen.queryByTestId("finish-order-save")).toBeNull();
    expect(screen.getByTestId("finish-order-readonly")).toBeTruthy();
  });

  it("offers to move to provisional anyway after an incomplete-results warning", async () => {
    mockLoad(judge);
    vi.mocked(api.updateRaceStatus)
      .mockRejectedValueOnce({ status: 409, code: "results_incomplete", message: "Top 3 missing." })
      .mockResolvedValueOnce({ ...raceOf("scratch"), status: "provisional", version: 5 });
    const user = userEvent.setup();
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await user.click(await screen.findByTestId("finish-order-provisional"));
    await user.click(await screen.findByTestId("finish-order-provisional-anyway"));
    await waitFor(() => expect(api.updateRaceStatus).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.updateRaceStatus).mock.calls[1]![1]).toMatchObject({
      status: "provisional",
      acknowledgeWarnings: true,
    });
  });

  it("says plainly when the race is not Scratch or 1500", async () => {
    mockLoad(judge, { ...raceOf("scratch"), discipline: "points" });
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    expect(await screen.findByTestId("finish-order-unsupported")).toBeTruthy();
  });

  it("keeps a finishing-order draft as Not saved through a reload", async () => {
    mockLoad(judge);
    const user = userEvent.setup();
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await user.click(await screen.findByTestId(`finish-order-add-${ids[1]}`));
    expect(screen.getByTestId("finish-order-unsaved")).toBeTruthy();
    cleanup();

    mockLoad(judge);
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await screen.findByTestId(`finish-order-row-${ids[1]}`);
    expect(screen.getByTestId("finish-order-unsaved")).toBeTruthy();
    expect(api.putFinishOrder).not.toHaveBeenCalled();
  });

  it("shows the server copy beside the draft on a 409 and lets the official choose", async () => {
    mockLoad(judge);
    const current = serverState({
      finishOrderVersion: 1,
      entries: [{ entryId: ids[2], position: 1, isDraw: false }],
    });
    vi.mocked(api.isFinishOrderVersionConflict).mockReturnValue(true);
    vi.mocked(api.putFinishOrder).mockRejectedValue({
      status: 409,
      code: "version_conflict",
      message: "This was changed by Judge Referee; reload and check",
      current,
    });
    const user = userEvent.setup();
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await user.click(await screen.findByTestId(`finish-order-add-${ids[0]}`));
    await user.click(screen.getByTestId("finish-order-save"));

    const panel = await screen.findByTestId("finish-order-conflict");
    expect(panel.textContent).toContain("This was changed by Judge Referee; reload and check");
    expect(screen.getByTestId("finish-order-conflict-draft").textContent).toContain("1. 21 ");
    expect(screen.getByTestId("finish-order-conflict-server").textContent).toContain("1. 23 ");
    expect(screen.getByTestId<HTMLButtonElement>("finish-order-save").disabled).toBe(true);

    await user.click(screen.getByTestId("finish-order-conflict-use-server"));
    await waitFor(() => expect(screen.queryByTestId("finish-order-conflict")).toBeNull());
    expect(screen.queryByTestId("finish-order-unsaved")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("names the role for a conflict restored after a reload, for the order and the time (#462)", async () => {
    mockLoad(judge);
    const user = userEvent.setup();
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await user.click(await screen.findByTestId(`finish-order-add-${ids[0]}`));
    await user.type(screen.getByTestId("winner-time-input"), "1:58.420");
    cleanup();

    // Two other officials saved while this phone was away; no save is tried after the reload.
    vi.mocked(api.fetchFinishOrder).mockResolvedValue(
      serverState({
        finishOrderVersion: 1,
        winnerTimeVersion: 1,
        finishOrderChangedByRole: "judge_referee",
        winnerTimeChangedByRole: "race_secretary",
        entries: [{ entryId: ids[2], position: 1, isDraw: false }],
      }),
    );
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    expect((await screen.findByTestId("finish-order-conflict")).textContent).toContain(
      "This was changed by Judge Referee; reload and check",
    );
    expect(screen.getByTestId("winner-time-conflict").textContent).toContain(
      "This was changed by Race Secretary; reload and check",
    );
  });

  it("shows Not confirmed when a save gets no answer and retries with the same key", async () => {
    mockLoad(judge);
    vi.mocked(api.putFinishOrder)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(serverState({ finishOrderVersion: 1 }));
    const user = userEvent.setup();
    render(<RaceFinishOrderPage meetingId={meetingId} raceId={raceId} />);
    await user.click(await screen.findByTestId(`finish-order-add-${ids[0]}`));
    await user.click(screen.getByTestId("finish-order-save"));
    await screen.findByTestId("finish-order-not-confirmed");
    expect(screen.getByTestId("finish-order-unsaved")).toBeTruthy();

    await user.click(screen.getByTestId("finish-order-not-confirmed-retry"));
    await waitFor(() => expect(api.putFinishOrder).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(api.putFinishOrder).mock.calls;
    expect(second![2]).toBe(first![2]);
    await waitFor(() => expect(screen.queryByTestId("finish-order-not-confirmed")).toBeNull());
    expect(localStorage.length).toBe(0);
  });
});
