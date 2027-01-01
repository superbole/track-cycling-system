import {
  FinishOrderResponseSchema,
  RaceResponseSchema,
  StartListResponseSchema,
  type AuthMeResponse,
} from "@tcs/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  isFinishOrderVersionConflict: () => false,
}));

import * as api from "../api";

afterEach(() => {
  vi.resetAllMocks();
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
});
