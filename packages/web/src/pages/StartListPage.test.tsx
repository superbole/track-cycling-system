import {
  MeetingResponseSchema,
  RaceResponseSchema,
  StartListResponseSchema,
  type StartListEntryOfficial,
} from "@tcs/shared";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveContext } from "../live/liveContext";
import { StartListPage } from "./StartListPage";

const meetingId = "00000000-0000-4000-8000-0000000000aa";
const raceId = "00000000-0000-4000-8000-0000000000bb";

function officialRow(
  entryId: string,
  raceNumber: string,
  status: StartListEntryOfficial["status"] = null,
): StartListEntryOfficial {
  return {
    id: entryId,
    entryId,
    startPosition: 1,
    startSide: null,
    status,
    statusNote: null,
    relToPlace: null,
    version: 2,
    entry: {
      id: entryId,
      meetingId,
      riderId: "00000000-0000-4000-8000-0000000000c1",
      raceNumber,
      categoryId: "elite-men",
      provinceOrClub: "Club",
      events: ["points"],
      firstName: "Rider",
      lastName: raceNumber,
      gender: "M",
      version: 1,
      riderVersion: 1,
      csaId: "CSA-TEST-1",
    },
  };
}

const meeting = MeetingResponseSchema.parse({
  id: meetingId,
  name: "Test meeting",
  startDate: "2030-01-01",
  endDate: "2030-01-02",
  venue: "Track",
  trackLengthM: 250,
  level: "national",
  province: null,
  publishedAt: null,
  closedAt: null,
  startListUseRailSides: false,
  version: 1,
});

const race = RaceResponseSchema.parse({
  id: raceId,
  meetingId,
  eventNo: 1,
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
  status: "scheduled",
  cancelReason: null,
  startListClosedAt: null,
  version: 3,
});

vi.mock("../lib/startListDropTarget.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/startListDropTarget.js")>();
  return {
    ...actual,
    resolvePointerDropTarget: vi.fn(() => ({
      section: "plain" as const,
      entryId: "00000000-0000-4000-8000-000000000002",
      after: true,
    })),
  };
});

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  fetchRace: vi.fn(),
  fetchStartList: vi.fn(),
  putStartList: vi.fn(),
  closeStartList: vi.fn(),
  openStartList: vi.fn(),
  updateStartListRiderStatus: vi.fn(),
  isApiError: (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "code" in error &&
    "message" in error,
  isStartListVersionConflict: (error: unknown) =>
    (error as { code?: string }).code === "version_conflict",
}));

import * as api from "../api";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mockPage(roles: string[], startListClosedAt: string | null) {
  const entry = officialRow("00000000-0000-4000-8000-000000000001", "7");
  const startList = StartListResponseSchema.parse({
    raceId,
    startListClosedAt,
    eligibleEntryCount: 1,
    entries: [entry],
  });
  vi.mocked(api.fetchAuthMe).mockResolvedValue({
    kind: "official",
    sessionId: "sess-1",
    meetingId,
    officialId: "off-1",
    tokenId: "tok-1",
    name: "Official",
    roles,
    tokenRoles: roles,
  } as Awaited<ReturnType<typeof api.fetchAuthMe>>);
  vi.mocked(api.fetchMeeting).mockResolvedValue(meeting);
  vi.mocked(api.fetchRace).mockResolvedValue({ ...race, startListClosedAt });
  vi.mocked(api.fetchStartList).mockResolvedValue(startList);
  return { entry, startList };
}

describe("StartListPage", () => {
  function mockEmptyPage(eligibleEntryCount: number) {
    mockPage(["race_secretary"], null);
    vi.mocked(api.fetchStartList).mockResolvedValue(
      StartListResponseSchema.parse({
        raceId,
        startListClosedAt: null,
        eligibleEntryCount,
        entries: [],
      }),
    );
  }

  it("explains which entries are eligible on an empty start list", async () => {
    mockEmptyPage(3);
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    const note = await screen.findByTestId("start-list-empty-eligible");
    expect(note).toHaveTextContent("3 entries are eligible: riders in Elite Men who entered");
    expect(note).toHaveTextContent("Tap Add 3 riders");
  });

  it("explains why nobody is eligible and links to Entries", async () => {
    mockEmptyPage(0);
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    const note = await screen.findByTestId("start-list-empty-none");
    expect(note).toHaveTextContent("category is one of this race");
    expect(screen.getByRole("link", { name: "Go to Entries" })).toHaveAttribute(
      "href",
      `/meetings/${meetingId}/entries`,
    );
  });

  it("shows Withdrawn action for Race Secretary when the list is closed", async () => {
    mockPage(["race_secretary"], "2030-01-01T12:00:00.000Z");
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => {
      expect(screen.getByTestId("start-list-page")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Withdrawn" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "DNS" })).not.toBeInTheDocument();
  });

  it("shows DNS for Judge Referee when the list is closed", async () => {
    mockPage(["judge_referee"], "2030-01-01T12:00:00.000Z");
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "DNS" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Withdrawn" })).not.toBeInTheDocument();
  });

  it("does not start a drag when the grip moves vertically before long-press completes", async () => {
    const entryA = officialRow("00000000-0000-4000-8000-000000000001", "7");
    const entryB = officialRow("00000000-0000-4000-8000-000000000002", "8");
    entryB.startPosition = 2;
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      sessionId: "sess-1",
      meetingId,
      officialId: "off-1",
      tokenId: "tok-1",
      name: "Official",
      roles: ["race_secretary"],
      tokenRoles: ["race_secretary"],
    } as Awaited<ReturnType<typeof api.fetchAuthMe>>);
    vi.mocked(api.fetchMeeting).mockResolvedValue(meeting);
    vi.mocked(api.fetchRace).mockResolvedValue(race);
    vi.mocked(api.fetchStartList).mockResolvedValue(
      StartListResponseSchema.parse({
        raceId,
        startListClosedAt: null,
        eligibleEntryCount: 2,
        entries: [entryA, entryB],
      }),
    );
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Reorder rider 7/i })).toBeInTheDocument();
    });
    vi.useFakeTimers();
    const handle = screen.getByRole("button", { name: /Reorder rider 7/i });
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 10, clientY: 40 });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(handle.closest(".start-list-row--dragging")).toBeFalsy();
  });

  it("shows a drop indicator while dragging a rider row", async () => {
    const entryA = officialRow("00000000-0000-4000-8000-000000000001", "7");
    const entryB = officialRow("00000000-0000-4000-8000-000000000002", "8");
    entryB.startPosition = 2;
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      sessionId: "sess-1",
      meetingId,
      officialId: "off-1",
      tokenId: "tok-1",
      name: "Official",
      roles: ["race_secretary"],
      tokenRoles: ["race_secretary"],
    } as Awaited<ReturnType<typeof api.fetchAuthMe>>);
    vi.mocked(api.fetchMeeting).mockResolvedValue(meeting);
    vi.mocked(api.fetchRace).mockResolvedValue(race);
    vi.mocked(api.fetchStartList).mockResolvedValue(
      StartListResponseSchema.parse({
        raceId,
        startListClosedAt: null,
        eligibleEntryCount: 2,
        entries: [entryA, entryB],
      }),
    );
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Reorder rider 7/i })).toBeInTheDocument();
    });
    vi.useFakeTimers();
    const handle = screen.getByRole("button", { name: /Reorder rider 7/i });
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 10, clientY: 10 });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(handle.closest(".start-list-row--dragging")).toBeTruthy();
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 40, clientY: 120 });
    expect(screen.getAllByTestId("start-list-drop-indicator").length).toBeGreaterThan(0);
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 40, clientY: 120 });
  });

  it("omits startSide when saving with rail sides off", async () => {
    const user = userEvent.setup();
    const entryA = officialRow("00000000-0000-4000-8000-000000000001", "7");
    const entryB = officialRow("00000000-0000-4000-8000-000000000002", "8");
    entryB.startPosition = 2;
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      sessionId: "sess-1",
      meetingId,
      officialId: "off-1",
      tokenId: "tok-1",
      name: "Official",
      roles: ["race_secretary"],
      tokenRoles: ["race_secretary"],
    } as Awaited<ReturnType<typeof api.fetchAuthMe>>);
    vi.mocked(api.fetchMeeting).mockResolvedValue({ ...meeting, startListUseRailSides: false });
    vi.mocked(api.fetchRace).mockResolvedValue(race);
    vi.mocked(api.fetchStartList).mockResolvedValue(
      StartListResponseSchema.parse({
        raceId,
        startListClosedAt: null,
        eligibleEntryCount: 2,
        entries: [entryA, entryB],
      }),
    );
    vi.mocked(api.putStartList).mockResolvedValue(
      StartListResponseSchema.parse({
        raceId,
        startListClosedAt: null,
        eligibleEntryCount: 2,
        entries: [entryA, entryB],
      }),
    );
    vi.mocked(api.fetchRace).mockResolvedValue(race);
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    });
    const handle = screen.getByRole("button", { name: /Reorder rider 7/i });
    handle.focus();
    await user.keyboard("{ArrowDown}");
    const save = screen.getByRole("button", { name: "Save" });
    await waitFor(() => expect(save).not.toBeDisabled());
    await user.click(save);
    await waitFor(() => expect(api.putStartList).toHaveBeenCalled());
    const body = vi.mocked(api.putStartList).mock.calls[0]![1];
    expect(body.entries.every((row) => !("startSide" in row))).toBe(true);
  });

  it("shows a status-change error under the rider row, not at the top of the page", async () => {
    mockPage(["race_secretary"], "2030-01-01T12:00:00.000Z");
    vi.mocked(api.updateStartListRiderStatus).mockRejectedValue({
      status: 409,
      code: "invalid_status",
      message: "Status change not allowed",
    });
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Withdrawn" }));
    const error = await screen.findByTestId("start-list-row-error");
    expect(error).toHaveTextContent("Status change not allowed");
    expect(error.closest("li")).toHaveAttribute("data-entry-id");
    expect(screen.queryByTestId("start-list-error")).not.toBeInTheDocument();
  });

  it.each([
    ["names the role that changed the rider", "judge_referee", "changed by Judge Referee"],
    ["keeps the generic wording when no role is known", null, "updated elsewhere"],
  ] as const)("on a status conflict, %s (#576)", async (_what, changedByRole, text) => {
    const { startList } = mockPage(["race_secretary"], null);
    const current = {
      ...startList,
      entries: startList.entries.map((row) => ({
        ...row,
        status: "DNS" as const,
        version: row.version + 1,
        changedByRole,
      })),
    };
    vi.mocked(api.updateStartListRiderStatus).mockClear();
    vi.mocked(api.updateStartListRiderStatus).mockRejectedValue({
      status: 409,
      code: "version_conflict",
      message: "Start list changed",
      current,
    });
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Withdrawn" }));
    const error = await screen.findByTestId("start-list-row-error");
    expect(error).toHaveTextContent(text);
    expect(error).toHaveTextContent("Your status change was not saved");
    // The list shows the other official's change, and ours is not sent again by itself.
    expect(error.closest("li")).toHaveTextContent("DNS");
    expect(api.updateStartListRiderStatus).toHaveBeenCalledTimes(1);
  });

  it("says so at the top when the rider has left the list (#576)", async () => {
    const { startList } = mockPage(["race_secretary"], null);
    vi.mocked(api.updateStartListRiderStatus).mockRejectedValue({
      status: 409,
      code: "version_conflict",
      message: "Start list changed",
      current: { ...startList, entries: [] },
    });
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Withdrawn" }));
    expect(await screen.findByTestId("start-list-error")).toHaveTextContent(
      "Your status change was not saved",
    );
  });

  it("refuses a status change while offline and says so (#509)", async () => {
    mockPage(["race_secretary"], "2030-01-01T12:00:00.000Z");
    vi.mocked(api.updateStartListRiderStatus).mockClear();
    render(
      <LiveContext.Provider
        value={{ status: "offline", writesBlocked: true, subscribe: () => () => undefined }}
      >
        <StartListPage meetingId={meetingId} raceId={raceId} />
      </LiveContext.Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Withdrawn" }));
    expect(await screen.findByTestId("start-list-row-error")).toHaveTextContent(
      "Offline — not saved. Nothing was sent.",
    );
    expect(api.updateStartListRiderStatus).not.toHaveBeenCalled();
  });

  it("sends the reason with a status change in a reopened race (#482)", async () => {
    const { startList } = mockPage(["pc"], "2030-01-01T12:00:00.000Z");
    vi.mocked(api.fetchRace).mockResolvedValue({ ...race, status: "corrected" });
    vi.mocked(api.updateStartListRiderStatus).mockResolvedValue(startList);
    render(<StartListPage meetingId={meetingId} raceId={raceId} />);
    await screen.findByTestId("rider-status-panel");
    const save = () => {
      fireEvent.change(screen.getByLabelText("Status for rider 7"), { target: { value: "DNF" } });
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    };
    save();
    expect(await screen.findByTestId("start-list-row-error")).toHaveTextContent("reason");
    expect(api.updateStartListRiderStatus).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("correction-reason"), { target: { value: "Crash" } });
    save();
    await waitFor(() => expect(api.updateStartListRiderStatus).toHaveBeenCalled());
    expect(vi.mocked(api.updateStartListRiderStatus).mock.calls[0]![2]).toMatchObject({
      status: "DNF",
      reason: "Crash",
    });
  });
});
