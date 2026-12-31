import { CANONICAL_CATEGORIES, type RaceResponse } from "@tcs/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProgrammePage } from "./ProgrammePage";

const meetingId = "00000000-0000-4000-8000-000000000001";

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

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  fetchMeetingCategories: vi.fn(),
  fetchRaces: vi.fn(),
  createRace: vi.fn(),
  updateRace: vi.fn(),
  updateRaceStatus: vi.fn(),
  shortenRace: vi.fn(),
  publishMeeting: vi.fn(),
  patchMeeting: vi.fn(),
  reorderRaces: vi.fn(),
  isRaceVersionConflict: () => false,
  isApiError: (error: unknown) =>
    typeof error === "object" && error !== null && "status" in error && "code" in error,
}));

import * as api from "../api";

function race(n: number, id: string): RaceResponse {
  return {
    id: `00000000-0000-4000-8000-0000000001${id}`,
    meetingId,
    eventNo: n,
    day: null,
    discipline: "scratch",
    round: "Final",
    raceGroup: `Group ${n}`,
    categories: ["elite-men"],
    distanceValue: 10,
    distanceUnit: "km",
    laps: 40,
    riddenDistanceM: 10000,
    sprintIntervalLaps: null,
    startTime: null,
    status: "scheduled",
    cancelReason: null,
    startListClosedAt: null,
    version: 0,
  };
}

function eventOrder(): string[] {
  return Array.from(document.querySelectorAll('td[data-label="Group"]')).map(
    (cell) => cell.firstChild?.textContent ?? "",
  );
}

const races = [race(1, "01"), race(2, "02"), race(5, "03")];

function mockLoads(publishedAt: string | null = null) {
  vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
  vi.mocked(api.fetchMeeting).mockResolvedValue({
    id: meetingId,
    name: "Demo Meeting",
    startDate: "2030-01-01",
    endDate: "2030-01-02",
    venue: "Track",
    trackLengthM: 250,
    level: "national",
    province: null,
    publishedAt,
    closedAt: null,
    startListUseRailSides: false,
    version: 0,
  });
  vi.mocked(api.fetchMeetingCategories).mockResolvedValue({
    categories: [...CANONICAL_CATEGORIES],
  });
  vi.mocked(api.fetchRaces).mockResolvedValue({ races });
}

beforeEach(() => {
  mockLoads();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("ProgrammePage reorder (#297)", () => {
  it("moves a race down with the button and sends the full new order with versions", async () => {
    vi.mocked(api.reorderRaces).mockResolvedValue({
      races: [
        { ...races[1]!, eventNo: 1, version: 1 },
        { ...races[0]!, eventNo: 2, version: 1 },
        races[2]!,
      ],
    });
    render(<ProgrammePage meetingId={meetingId} />);
    fireEvent.click(await screen.findByTestId("move-down-1"));
    await waitFor(() => expect(api.reorderRaces).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.reorderRaces).mock.calls[0]![0]).toBe(meetingId);
    expect(vi.mocked(api.reorderRaces).mock.calls[0]![1]).toEqual([
      { id: races[1]!.id, version: 0 },
      { id: races[0]!.id, version: 0 },
      { id: races[2]!.id, version: 0 },
    ]);
    await waitFor(() => {
      const groups = eventOrder();
      expect(groups).toEqual(["Group 2", "Group 1", "Group 5"]);
    });
  });

  it("supports keyboard reordering from the drag handle", async () => {
    vi.mocked(api.reorderRaces).mockResolvedValue({ races });
    render(<ProgrammePage meetingId={meetingId} />);
    const handle = await screen.findByTestId("drag-handle-5");
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    await waitFor(() => expect(api.reorderRaces).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.reorderRaces).mock.calls[0]![1].map((r) => r.id)).toEqual([
      races[0]!.id,
      races[2]!.id,
      races[1]!.id,
    ]);
  });

  it("reorders by pointer drag and drop on the handle", async () => {
    vi.mocked(api.reorderRaces).mockResolvedValue({ races });
    render(<ProgrammePage meetingId={meetingId} />);
    const handle = await screen.findByTestId("drag-handle-1");
    const rows = document.querySelectorAll("tr[data-race-id]");
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () =>
        ({ top: i * 100, bottom: i * 100 + 100 }) as unknown as DOMRect;
    });
    handle.setPointerCapture = vi.fn();
    fireEvent.pointerDown(handle, { pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 290 });
    await waitFor(() => expect(api.reorderRaces).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.reorderRaces).mock.calls[0]![1].map((r) => r.id)).toEqual([
      races[1]!.id,
      races[2]!.id,
      races[0]!.id,
    ]);
  });

  it("reloads the programme and reports a conflict without moving anything", async () => {
    vi.mocked(api.reorderRaces).mockRejectedValue({
      status: 409,
      code: "programme_conflict",
      message: "The programme changed. Reload and try again.",
    });
    render(<ProgrammePage meetingId={meetingId} />);
    fireEvent.click(await screen.findByTestId("move-down-1"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/nothing was moved/i);
    await waitFor(() => expect(api.fetchRaces).toHaveBeenCalledTimes(2));
    await waitFor(() => {
      const groups = eventOrder();
      expect(groups).toEqual(["Group 1", "Group 2", "Group 5"]);
    });
  });

  it("hides reorder controls after publication and disables edge moves", async () => {
    mockLoads("2030-01-01T00:00:00.000Z");
    render(<ProgrammePage meetingId={meetingId} />);
    await screen.findByTestId("programme-page");
    expect(screen.queryByTestId("move-down-1")).toBeNull();
    expect(screen.queryByTestId("drag-handle-1")).toBeNull();
  });

  it("disables moving the first race up and the last race down", async () => {
    render(<ProgrammePage meetingId={meetingId} />);
    expect(await screen.findByTestId("move-up-1")).toBeDisabled();
    expect(screen.getByTestId("move-down-5")).toBeDisabled();
  });

  it("returns keyboard focus to the moved race's handle after saving", async () => {
    vi.mocked(api.reorderRaces).mockResolvedValue({
      races: [
        { ...races[0]!, eventNo: 1, version: 1 },
        { ...races[2]!, eventNo: 2, version: 1 },
        { ...races[1]!, eventNo: 5, version: 1 },
      ],
    });
    render(<ProgrammePage meetingId={meetingId} />);
    const handle = await screen.findByTestId("drag-handle-5");
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    await waitFor(() => expect(api.reorderRaces).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toHaveClass("programme-drag-handle"));
    expect(document.activeElement?.closest("tr")?.getAttribute("data-race-id")).toBe(
      races[2]!.id,
    );
  });
});
