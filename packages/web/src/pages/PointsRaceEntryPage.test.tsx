import {
  PointsRaceEntryResponseSchema,
  RaceResponseSchema,
  RaceResultsResponseSchema,
  StartListResponseSchema,
  type AuthMeResponse,
} from "@tcs/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiveContext, type LiveUpdate } from "../live/liveContext";
import { PointsRaceEntryPage } from "./PointsRaceEntryPage";

const meetingId = "00000000-0000-4000-8000-0000000000aa";
const raceId = "00000000-0000-4000-8000-0000000000bb";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchRace: vi.fn(),
  fetchRaceResults: vi.fn(),
  fetchStartList: vi.fn(),
  fetchPointsRace: vi.fn(),
  putSprint: vi.fn(),
  putFinalLapOrder: vi.fn(),
  createLapEvent: vi.fn(),
  voidLapEvent: vi.fn(),
  updateRaceStatus: vi.fn(),
  fetchRaces: vi.fn(),
  isApiError: (e: unknown) => typeof e === "object" && e !== null && "status" in e,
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

const uuid = (n: number) => `00000000-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`;
const riderIds = [1, 2, 3, 4, 5].map(uuid);

function race(status: string) {
  return RaceResponseSchema.parse({
    id: raceId,
    meetingId,
    eventNo: 4,
    day: 1,
    discipline: "points",
    round: null,
    raceGroup: "Elite Men",
    categories: ["elite-men"],
    distanceValue: 10,
    distanceUnit: "km",
    laps: 40,
    riddenDistanceM: 10_000,
    sprintIntervalLaps: 10,
    startTime: null,
    status,
    cancelReason: null,
    startListClosedAt: null,
    version: 3,
  });
}

const startList = StartListResponseSchema.parse({
  raceId,
  startListClosedAt: null,
  eligibleEntryCount: 5,
  entries: riderIds.map((entryId, i) => ({
    id: uuid(50 + i),
    entryId,
    startPosition: i + 1,
    startSide: null,
    status: null,
    statusNote: null,
    relToPlace: null,
    version: 0,
    entry: {
      id: entryId,
      meetingId,
      riderId: uuid(80 + i),
      raceNumber: String(i + 1),
      firstName: "Rider",
      lastName: `N${i + 1}`,
      gender: "M",
      categoryId: "elite-men",
      provinceOrClub: "WC",
      riderVersion: 0,
      events: ["points"],
      version: 0,
      csaId: null,
    },
  })),
});

function points(order: string[] = []) {
  return PointsRaceEntryResponseSchema.parse({
    raceId,
    resultsVersion: 1,
    sprintLaps: [10, 20, 40],
    sprints: [],
    lapEvents: [],
    finalLapOrder: {
      raceId,
      entryIds: order,
      missingEntryIds: [],
      finalSprintEntryIds: order.slice(0, 4),
      version: order.length ? 1 : 0,
    },
  });
}

const emptyResults = RaceResultsResponseSchema.parse({
  raceId,
  resultsVersion: 1,
  recordCheck: { status: "not_applicable", message: null, pendingSignOff: false },
  overall: [],
  categories: [],
});

const auth = (role: string) =>
  ({ kind: "official", meetingId, roles: [role] }) as unknown as AuthMeResponse;

function setup(
  role: string,
  status = "racing",
  live?: { blocked?: boolean; listeners?: Set<(u: LiveUpdate) => void> },
  list = startList,
) {
  vi.mocked(api.fetchAuthMe).mockResolvedValue(auth(role));
  vi.mocked(api.fetchRace).mockResolvedValue(race(status));
  vi.mocked(api.fetchStartList).mockResolvedValue(list);
  vi.mocked(api.fetchPointsRace).mockResolvedValue(points());
  vi.mocked(api.fetchRaceResults).mockResolvedValue(emptyResults);
  const page = <PointsRaceEntryPage meetingId={meetingId} raceId={raceId} />;
  if (!live) {
    render(page);
    return;
  }
  const listeners = live.listeners ?? new Set<(u: LiveUpdate) => void>();
  render(
    <LiveContext.Provider
      value={{
        status: live.blocked ? "offline" : "connected",
        writesBlocked: live.blocked === true,
        subscribe: (l) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
      }}
    >
      {page}
    </LiveContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.fetchRaces).mockResolvedValue({ races: [] } as never);
  localStorage.clear();
});

function pointsWithSprint1(first: string, version: number) {
  return PointsRaceEntryResponseSchema.parse({
    ...points(),
    sprints: [
      {
        raceId,
        sprintNo: 1,
        lapNo: 10,
        firstEntryId: first,
        secondEntryId: null,
        thirdEntryId: null,
        fourthEntryId: null,
        version,
      },
    ],
  });
}

describe("PointsRaceEntryPage", () => {
  it("shows two intermediate sprints (the final sprint has no form)", async () => {
    setup("judge");
    await waitFor(() => expect(screen.getByTestId("sprint-1")).toBeTruthy());
    expect(screen.getByTestId("sprint-2")).toBeTruthy();
    expect(screen.queryByTestId("sprint-3")).toBeNull();
  });

  it("fills sprint places by tapping rider numbers and saves with version 0", async () => {
    vi.mocked(api.putSprint).mockResolvedValue({} as never);
    setup("judge");
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 1 / }));
    expect(screen.getByTestId("sprint-1-slot-1").textContent).toContain("#3");
    expect(screen.getByTestId("sprint-1-slot-2").textContent).toContain("#1");
    fireEvent.click(screen.getByTestId("sprint-1-save"));
    await waitFor(() => expect(api.putSprint).toHaveBeenCalled());
    const call = vi.mocked(api.putSprint).mock.calls[0]!;
    expect(call[1]).toBe(1);
    expect(call[2]).toMatchObject({
      firstEntryId: riderIds[2],
      secondEntryId: riderIds[0],
      thirdEntryId: null,
      version: 0,
    });
  });

  it("builds the final-lap order by tapping and warns about missing riders", async () => {
    setup("judge");
    const pad = await screen.findByTestId("final-pad");
    expect(screen.getByTestId("final-missing").textContent).toContain("#5");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 2 / }));
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 1 / }));
    const list = screen.getByTestId("final-order-list");
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toContain("#2");
    fireEvent.click(screen.getByRole("button", { name: "Move #1 up" }));
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toContain("#1");
  });

  it("hides lap buttons from a Judge and shows them to a Judge Referee", async () => {
    setup("judge");
    await screen.findByTestId("final-lap-section");
    expect(screen.queryByTestId("lap-section")).toBeNull();
  });

  it("shows lap buttons to a Judge Referee", async () => {
    setup("judge_referee");
    expect(await screen.findByTestId("lap-section")).toBeTruthy();
  });

  it("is read-only before the race is racing", async () => {
    setup("judge", "scheduled");
    expect(await screen.findByTestId("points-closed")).toBeTruthy();
    expect(screen.queryByTestId("final-save")).toBeNull();
  });
  it("reorders the final-lap order by dragging a handle, or with its arrow keys (#513)", async () => {
    setup("judge");
    const pad = await screen.findByTestId("final-pad");
    for (const n of [1, 2, 3]) {
      fireEvent.click(within(pad).getByRole("button", { name: new RegExp(`Rider ${n} `) }));
    }
    const list = screen.getByTestId("final-order-list");
    within(list)
      .getAllByRole("listitem")
      .forEach((row, i) => {
        row.getBoundingClientRect = () => ({ top: i * 50, bottom: i * 50 + 50 }) as DOMRect;
      });
    const handle = screen.getByTestId("final-drag-3");
    handle.setPointerCapture = vi.fn();
    const at = (clientY: number) => ({ pointerId: 1, button: 0, clientX: 5, clientY });
    fireEvent.pointerDown(handle, at(125));
    fireEvent.pointerMove(handle, at(5));
    expect(screen.getByTestId("final-row-1").dataset.dropLine).toBe("before");
    // A cancelled touch moves nothing.
    fireEvent.pointerCancel(handle, at(5));
    fireEvent.pointerUp(handle, at(5));
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toContain("#1");

    fireEvent.pointerDown(handle, at(125));
    fireEvent.pointerUp(handle, at(5));
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toContain("#3");
    // The dragged order is part of the draft kept on the phone.
    const draft = Object.entries(localStorage).find(([k]) => k.includes("points-order"));
    expect(JSON.parse(draft![1] as string).values[0]).toBe(riderIds[2]);

    fireEvent.keyDown(screen.getByTestId("final-drag-1"), { key: "ArrowDown" });
    expect(within(list).getAllByRole("listitem")[1]?.textContent).toContain("#3");
  });

  it("does not offer provisional while work is unsaved or the phone is offline", async () => {
    setup("judge");
    const move = (await screen.findByTestId("points-provisional")) as HTMLButtonElement;
    expect(move.disabled).toBe(false);
    const pad = screen.getByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 1 / }));
    expect(move.disabled).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Clear places" })[0]!);
    expect(move.disabled).toBe(false);
    cleanup();
    setup("judge", "racing", { blocked: true });
    const offline = (await screen.findByTestId("points-provisional")) as HTMLButtonElement;
    expect(offline.disabled).toBe(true);
  });

  it("offers a retry with the same key when provisional gets no answer", async () => {
    vi.mocked(api.updateRaceStatus).mockRejectedValueOnce(new TypeError("network"));
    vi.mocked(api.updateRaceStatus).mockResolvedValueOnce(race("provisional"));
    setup("judge");
    fireEvent.click(await screen.findByTestId("points-provisional"));
    fireEvent.click(await screen.findByTestId("points-not-confirmed-retry"));
    await waitFor(() => expect(api.updateRaceStatus).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(api.updateRaceStatus).mock.calls;
    expect(second![2]).toBe(first![2]);
  });

  it("warns about missing riders when moving to provisional and offers to continue", async () => {
    vi.mocked(api.updateRaceStatus).mockRejectedValueOnce({
      status: 409,
      code: "results_incomplete",
      message: "Final-lap order is missing 1 rider(s): #5.",
    });
    vi.mocked(api.updateRaceStatus).mockResolvedValueOnce(race("provisional"));
    setup("judge");
    fireEvent.click(await screen.findByTestId("points-provisional"));
    const anyway = await screen.findByTestId("points-provisional-anyway");
    expect(screen.getByText(/missing 1 rider/)).toBeTruthy();
    fireEvent.click(anyway);
    await waitFor(() => expect(api.updateRaceStatus).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.updateRaceStatus).mock.calls[1]![1]).toMatchObject({
      status: "provisional",
      acknowledgeWarnings: true,
    });
  });

  it("lists the meeting's Points races with their state as a picker", async () => {
    const other = { ...race("scheduled"), id: "00000000-0000-4000-8000-0000000000cc", eventNo: 9 };
    vi.mocked(api.fetchRaces).mockResolvedValue({ races: [race("racing"), other] } as never);
    setup("judge");
    const picker = await screen.findByTestId("points-race-picker");
    expect(picker.textContent).toMatch(/scheduled/i);
    expect(within(picker).getByRole("link").getAttribute("href")).toContain(
      "/races/00000000-0000-4000-8000-0000000000cc/points-entry",
    );
  });

  it("lists only the open race's day in a two-day meeting (#508)", async () => {
    const id = (n: number) => `00000000-0000-4000-8000-0000000000c${n}`;
    const sameDay = { ...race("scheduled"), id: id(1), eventNo: 5 };
    const nextDay = { ...race("scheduled"), id: id(2), eventNo: 21, day: 2 };
    vi.mocked(api.fetchRaces).mockResolvedValue({
      races: [race("racing"), sameDay, nextDay],
    } as never);
    setup("judge");
    const picker = await screen.findByTestId("points-race-picker");
    expect(picker.textContent).toContain("Event 5");
    expect(picker.textContent).not.toContain("Event 21");
  });

  it("lists every Points race when the open race has no day set", async () => {
    const undated = { ...race("racing"), day: null };
    const other = { ...race("scheduled"), id: "00000000-0000-4000-8000-0000000000c3", eventNo: 21 };
    vi.mocked(api.fetchRaces).mockResolvedValue({ races: [undated, other] } as never);
    setup("judge");
    expect((await screen.findByTestId("points-race-picker")).textContent).toContain("Event 21");
  });

  it("offers only riders still in the race on every pad (#488)", async () => {
    const withStatus = (["DNF", "REL", "WBC"] as const).reduce(
      (list, status, i) => ({
        ...list,
        entries: list.entries.map((row, k) => (k === i ? { ...row, status } : row)),
      }),
      startList,
    );
    setup("pc", "racing", undefined, withStatus);
    for (const testId of ["final-pad", "lap-pad"]) {
      const pad = await screen.findByTestId(testId);
      const numbers = within(pad)
        .getAllByRole("button")
        .map((b) => b.textContent);
      expect(numbers).toEqual(["2", "4", "5"]);
    }
    // The relegated rider still needs a place in the final-lap order.
    expect(screen.getByTestId("final-missing").textContent).toContain("#2");
    expect(screen.getByTestId("final-missing").textContent).not.toContain("#1");
  });

  it("marks a saved rider who has since left the race in the final-lap order (#496)", async () => {
    setup("pc", "racing", undefined, {
      ...startList,
      entries: startList.entries.map((row, i) => (i === 0 ? { ...row, status: "DSQ" } : row)),
    });
    vi.mocked(api.fetchPointsRace).mockResolvedValue(points(riderIds.slice(0, 2)));
    expect((await screen.findByTestId("final-row-1")).textContent).toContain(
      "(DSQ, no final sprint points)",
    );
    expect(screen.getByTestId("final-row-2").textContent).not.toContain("no final sprint points");
  });

  it("asks for a reason in a reopened race and sends it with every change (#482)", async () => {
    vi.mocked(api.putSprint).mockResolvedValue({} as never);
    vi.mocked(api.createLapEvent).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    setup("pc", "corrected");
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    fireEvent.click(screen.getByTestId("sprint-1-save"));
    expect((await screen.findByTestId("points-notice")).textContent).toContain("reason");
    expect(document.activeElement).toBe(screen.getByTestId("correction-reason"));
    expect(api.putSprint).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("correction-reason"), { target: { value: " Photo " } });
    fireEvent.click(screen.getByTestId("sprint-1-save"));
    await waitFor(() => expect(api.putSprint).toHaveBeenCalled());
    expect(vi.mocked(api.putSprint).mock.calls[0]![2]).toMatchObject({ reason: "Photo" });

    // A lap event kept for a retry keeps its reason too, so the resend is the same request.
    const lapPad = await screen.findByTestId("lap-pad");
    fireEvent.click(within(lapPad).getByRole("button", { name: /Rider 3 / }));
    fireEvent.click(screen.getByTestId("lap-gain"));
    await screen.findByTestId("points-not-confirmed");
    cleanup();
    vi.mocked(api.createLapEvent).mockResolvedValue({} as never);
    setup("pc", "corrected");
    fireEvent.click(await screen.findByTestId("points-not-confirmed-retry"));
    await waitFor(() => expect(api.createLapEvent).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(api.createLapEvent).mock.calls;
    expect(first![1]).toEqual({ entryId: riderIds[2], delta: 1, reason: "Photo" });
    expect(second).toEqual(first);
  });

  it("does not ask for a reason before the race is reopened", async () => {
    setup("judge", "provisional");
    await screen.findByTestId("sprint-1");
    expect(screen.queryByTestId("correction-reason")).toBeNull();
  });

  it("keeps a sprint draft as Not saved through a reload", async () => {
    setup("judge");
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    expect(screen.getByTestId("sprint-1-not-saved")).toBeTruthy();
    cleanup();

    setup("judge");
    await screen.findByTestId("sprint-1-pad");
    expect(screen.getByTestId("sprint-1-slot-1").textContent).toContain("#3");
    expect(screen.getByTestId("sprint-1-not-saved")).toBeTruthy();
    expect(api.putSprint).not.toHaveBeenCalled();
  });

  it("shows the server copy beside the draft on a 409 and lets the official choose", async () => {
    vi.mocked(api.putSprint).mockRejectedValue({
      status: 409,
      code: "version_conflict",
      message: "This was changed by Judge Referee; reload and check",
    });
    setup("judge");
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    vi.mocked(api.fetchPointsRace).mockResolvedValue(pointsWithSprint1(riderIds[1]!, 1));
    fireEvent.click(screen.getByTestId("sprint-1-save"));

    const panel = await screen.findByTestId("sprint-1-conflict");
    expect(panel.textContent).toContain("This was changed by Judge Referee; reload and check");
    expect(screen.getByTestId("sprint-1-conflict-draft").textContent).toContain("#3");
    expect(screen.getByTestId("sprint-1-conflict-server").textContent).toContain("#2");
    expect(screen.getByTestId<HTMLButtonElement>("sprint-1-save").disabled).toBe(true);

    fireEvent.click(screen.getByTestId("sprint-1-conflict-use-server"));
    await waitFor(() => expect(screen.queryByTestId("sprint-1-conflict")).toBeNull());
    expect(screen.getByTestId("sprint-1-slot-1").textContent).toContain("#2");
    expect(localStorage.length).toBe(0);
  });

  it("names the role for a conflict restored after a reload (#462)", async () => {
    setup("judge");
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    fireEvent.click(
      within(screen.getByTestId("final-pad")).getByRole("button", { name: /Rider 3 / }),
    );
    cleanup();

    const changed = pointsWithSprint1(riderIds[1]!, 1);
    vi.mocked(api.fetchPointsRace).mockResolvedValue({
      ...changed,
      sprints: changed.sprints.map((sprint) => ({ ...sprint, changedByRole: "pc" as const })),
      finalLapOrder: { ...changed.finalLapOrder, version: 1, changedByRole: null },
    });
    render(<PointsRaceEntryPage meetingId={meetingId} raceId={raceId} />);
    expect((await screen.findByTestId("sprint-1-conflict")).textContent).toContain(
      "This was changed by President of Commissaires; reload and check",
    );
    // Not known: the generic wording, not the sprint's role.
    expect(screen.getByTestId("final-conflict").textContent).toContain(
      "This was changed by another official; reload and check",
    );
    expect(api.putSprint).not.toHaveBeenCalled();
  });

  it("keeps the draft and saves on the new version after choosing Keep my draft", async () => {
    vi.mocked(api.putSprint).mockRejectedValueOnce({
      status: 409,
      code: "version_conflict",
      message: "This was changed by Judge Referee; reload and check",
    });
    vi.mocked(api.putSprint).mockResolvedValue({} as never);
    setup("judge");
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    vi.mocked(api.fetchPointsRace).mockResolvedValue(pointsWithSprint1(riderIds[1]!, 1));
    fireEvent.click(screen.getByTestId("sprint-1-save"));
    await screen.findByTestId("sprint-1-conflict");
    fireEvent.click(screen.getByTestId("sprint-1-conflict-keep-draft"));
    await waitFor(() => expect(screen.queryByTestId("sprint-1-conflict")).toBeNull());
    fireEvent.click(screen.getByTestId("sprint-1-save"));
    await waitFor(() => expect(api.putSprint).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.putSprint).mock.calls[1]![2]).toMatchObject({ version: 1 });
  });

  it("shows Not confirmed when a save gets no answer and retries with the same key", async () => {
    vi.mocked(api.putSprint)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({} as never);
    setup("judge");
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    fireEvent.click(screen.getByTestId("sprint-1-save"));
    await screen.findByTestId("points-not-confirmed");
    expect(screen.getByTestId("sprint-1-not-saved")).toBeTruthy();

    fireEvent.click(screen.getByTestId("points-not-confirmed-retry"));
    await waitFor(() => expect(api.putSprint).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(api.putSprint).mock.calls;
    expect(second![3]).toBe(first![3]);
    await waitFor(() => expect(screen.queryByTestId("points-not-confirmed")).toBeNull());
    expect(localStorage.length).toBe(0);
  });

  it("keeps an unconfirmed lap event and its key through a reload, so a retry cannot duplicate it (#463)", async () => {
    vi.mocked(api.createLapEvent)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({} as never);
    setup("judge_referee");
    const pad = await screen.findByTestId("lap-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    fireEvent.click(screen.getByTestId("lap-gain"));
    await screen.findByTestId("points-not-confirmed");
    const firstKey = vi.mocked(api.createLapEvent).mock.calls[0]![2];
    cleanup();

    setup("judge_referee");
    await screen.findByTestId("points-not-confirmed");
    expect(screen.getByTestId<HTMLButtonElement>("lap-gain").disabled).toBe(true);
    expect(api.createLapEvent).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("points-not-confirmed-retry"));
    await waitFor(() => expect(api.createLapEvent).toHaveBeenCalledTimes(2));
    const second = vi.mocked(api.createLapEvent).mock.calls[1]!;
    expect(second[2]).toBe(firstKey);
    expect(second[1]).toEqual({ entryId: riderIds[2], delta: 1 });
    await waitFor(() => expect(screen.queryByTestId("points-not-confirmed")).toBeNull());
    expect(localStorage.length).toBe(0);
  });

  it("keeps an unsaved draft through a live update and shows the new server copy beside it", async () => {
    const listeners = new Set<(u: LiveUpdate) => void>();
    setup("judge", "racing", { listeners });
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    vi.mocked(api.fetchPointsRace).mockResolvedValue(pointsWithSprint1(riderIds[1]!, 1));
    for (const l of listeners) l({ kind: "event", type: "results.updated", data: {} });
    const panel = await screen.findByTestId("sprint-1-conflict");
    expect(screen.getByTestId("sprint-1-conflict-draft").textContent).toContain("#3");
    expect(panel).toBeTruthy();
    expect(screen.getByTestId("sprint-1-conflict-server").textContent).toContain("#2");
    expect(screen.getByTestId("sprint-1-slot-1").textContent).toContain("#3");
  });

  it("blocks saving and says Offline — not saved while offline", async () => {
    setup("judge_referee", "racing", { blocked: true });
    const pad = await screen.findByTestId("sprint-1-pad");
    fireEvent.click(within(pad).getByRole("button", { name: /Rider 3 / }));
    expect(screen.getByTestId("offline-not-saved").textContent).toContain("Offline — not saved");
    expect(screen.getByTestId<HTMLButtonElement>("sprint-1-save").disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>("lap-gain").disabled).toBe(true);
    expect(screen.getByTestId("sprint-1-not-saved")).toBeTruthy();
  });
});
