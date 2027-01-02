import {
  CANONICAL_CATEGORIES,
  MeetingResponseSchema,
  RaceResponseSchema,
  type RaceResponse,
} from "@tcs/shared";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextFreeEventNo } from "../lib/formErrors";
import { LiveContext } from "../live/liveContext";
import { ProgrammePage } from "./ProgrammePage";

const meetingId = "00000000-0000-4000-8000-0000000000aa";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  fetchMeetingCategories: vi.fn(),
  fetchRaces: vi.fn(),
  fetchEntries: vi.fn(),
  fetchStartList: vi.fn(),
  createRace: vi.fn(),
  updateRace: vi.fn(),
  updateRaceStatus: vi.fn(),
  publishMeeting: vi.fn(),
  patchMeeting: vi.fn(),
  shortenRace: vi.fn(),
  reorderRaces: vi.fn(),
  isRaceVersionConflict: () => false,
  isApiError: (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "code" in error &&
    "message" in error,
}));

import * as api from "../api";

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

function makeRace(eventNo: number) {
  return RaceResponseSchema.parse({
    id: `00000000-0000-4000-8000-0000000001${String(eventNo).padStart(2, "0")}`,
    meetingId,
    eventNo,
    day: 1,
    discipline: "points",
    round: null,
    raceGroup: `Group ${eventNo}`,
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
    version: 1,
  });
}

const races = [makeRace(1), makeRace(2)];

beforeEach(() => {
  vi.mocked(api.fetchAuthMe).mockResolvedValue({
    kind: "official",
    sessionId: "sess-1",
    meetingId,
    officialId: "off-1",
    tokenId: "tok-1",
    name: "Official",
    roles: ["race_secretary", "pc"],
    tokenRoles: ["race_secretary", "pc"],
  } as Awaited<ReturnType<typeof api.fetchAuthMe>>);
  vi.mocked(api.fetchMeeting).mockResolvedValue(meeting);
  // Workflow guidance counts are optional; a failed request leaves them unknown.
  vi.mocked(api.fetchEntries).mockRejectedValue(new Error("not mocked"));
  vi.mocked(api.fetchStartList).mockRejectedValue(new Error("not mocked"));
  vi.mocked(api.fetchMeetingCategories).mockResolvedValue({
    categories: [...CANONICAL_CATEGORIES],
  } as Awaited<ReturnType<typeof api.fetchMeetingCategories>>);
  vi.mocked(api.fetchRaces).mockResolvedValue({ races } as Awaited<
    ReturnType<typeof api.fetchRaces>
  >);
});

afterEach(() => {
  vi.clearAllMocks();
});

async function openEditor(name: "Add race" | "Edit", index = 0) {
  render(<ProgrammePage meetingId={meetingId} />);
  await screen.findByTestId("programme-page");
  fireEvent.click(screen.getAllByRole("button", { name })[index]!);
  return screen.getByTestId("race-editor");
}

function fillValidRace(editor: HTMLElement) {
  fireEvent.change(within(editor).getByLabelText("Group name"), { target: { value: "Open" } });
  fireEvent.click(within(editor).getAllByRole("checkbox")[0]!);
  fireEvent.change(within(editor).getByLabelText("Distance"), { target: { value: "10" } });
}

describe("publish time (#486)", () => {
  it("shows the publish time as a local date and time", async () => {
    mockReorderLoads("2001-02-03T21:46:44.901Z");
    render(<ProgrammePage meetingId={meetingId} />);
    const line = await screen.findByText(/Distances are locked\.$/);
    expect(line).toHaveTextContent(/^Published \d{1,2} Feb 2001,? \d{2}:\d{2}\. Distances/);
  });
});

describe("nextFreeEventNo", () => {
  it("is one above the highest event number, or 1 for an empty programme", () => {
    expect(nextFreeEventNo([])).toBe(1);
    expect(nextFreeEventNo([makeRace(3), makeRace(1)])).toBe(4);
  });
});

describe("ProgrammePage Distance column", () => {
  const lapsRace = RaceResponseSchema.parse({
    ...makeRace(3),
    distanceValue: 40,
    distanceUnit: "laps",
  });
  const shiftedRace = RaceResponseSchema.parse({ ...makeRace(4), riddenDistanceM: 9_950 });

  it("shows a short value without repeating laps or ridden distance", async () => {
    vi.mocked(api.fetchRaces).mockResolvedValue({
      races: [makeRace(1), lapsRace],
    } as Awaited<ReturnType<typeof api.fetchRaces>>);
    render(<ProgrammePage meetingId={meetingId} />);
    await screen.findByTestId("programme-page");
    const cells = screen.getAllByRole("cell").filter((c) => c.dataset.label === "Distance");
    expect(cells[0]).toHaveTextContent(/^10 km \u00b7 40 laps$/);
    expect(cells[1]).toHaveTextContent(/^40 laps$/);
  });

  it("reveals full laps and ridden distance by click or keyboard activation, without hover", async () => {
    render(<ProgrammePage meetingId={meetingId} />);
    await screen.findByTestId("programme-page");
    const toggle = screen.getAllByRole("button", { name: /^10 km · 40 laps\./ })[0]!;
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("40 laps, 10000 m ridden")).not.toBeInTheDocument();

    toggle.focus();
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle); // Enter/Space on a native button dispatch click
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const detail = screen.getByText("40 laps, 10000 m ridden");
    expect(toggle.getAttribute("aria-controls")).toBe(detail.id);

    fireEvent.click(toggle);
    expect(screen.queryByText("40 laps, 10000 m ridden")).not.toBeInTheDocument();
  });

  it("flags a ridden distance that differs from laps x track length", async () => {
    vi.mocked(api.fetchRaces).mockResolvedValue({
      races: [makeRace(1), shiftedRace],
    } as Awaited<ReturnType<typeof api.fetchRaces>>);
    render(<ProgrammePage meetingId={meetingId} />);
    await screen.findByTestId("programme-page");
    expect(screen.getAllByText(/differs from 40 laps/)).toHaveLength(1);
    expect(screen.getByText(/Ridden 9950 m/)).toBeInTheDocument();
  });
});

describe("ProgrammePage inline errors", () => {
  it("prefills a new race with the next free event number", async () => {
    const editor = await openEditor("Add race");
    expect(within(editor).getByLabelText("Event number")).toHaveValue("3");
  });

  it("flags a duplicate event number under the field when adding, without calling the API", async () => {
    const editor = await openEditor("Add race");
    fillValidRace(editor);
    fireEvent.change(within(editor).getByLabelText("Event number"), { target: { value: "2" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));

    const input = within(editor).getByLabelText("Event number");
    const error = within(editor).getByTestId("race-event-no-error");
    expect(error).toHaveTextContent(/already used/i);
    expect(error).toHaveAttribute("role", "alert");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    expect(input).toHaveFocus();
    expect(api.createRace).not.toHaveBeenCalled();
    expect(screen.queryByTestId("race-editor-error")).not.toBeInTheDocument();
    // Entered data is kept.
    expect(within(editor).getByLabelText("Group name")).toHaveValue("Open");
  });

  it("flags a duplicate event number on edit but allows keeping the race's own number", async () => {
    vi.mocked(api.updateRace).mockResolvedValue(races[0]!);
    const editor = await openEditor("Edit", 0);
    fireEvent.change(within(editor).getByLabelText("Event number"), { target: { value: "2" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));
    expect(within(editor).getByTestId("race-event-no-error")).toBeInTheDocument();
    expect(api.updateRace).not.toHaveBeenCalled();

    fireEvent.change(within(editor).getByLabelText("Event number"), { target: { value: "1" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));
    await waitFor(() => expect(api.updateRace).toHaveBeenCalledTimes(1));
  });

  it("shows a server event_no_taken rejection under Event number and keeps entered data", async () => {
    vi.mocked(api.createRace).mockRejectedValue({
      status: 409,
      code: "event_no_taken",
      message: "Event number is already used in this meeting",
    });
    const editor = await openEditor("Add race");
    fillValidRace(editor);
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));

    const error = await screen.findByTestId("race-event-no-error");
    expect(error).toHaveTextContent("Event number is already used in this meeting");
    expect(within(editor).getByLabelText("Event number")).toHaveAttribute("aria-invalid", "true");
    expect(within(editor).getByLabelText("Group name")).toHaveValue("Open");
    expect(within(editor).getByLabelText("Distance")).toHaveValue("10");
  });

  it("shows other save errors beside the Save race button", async () => {
    vi.mocked(api.createRace).mockRejectedValue({
      status: 500,
      code: "server_error",
      message: "Something broke",
    });
    const editor = await openEditor("Add race");
    fillValidRace(editor);
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));
    expect(await within(editor).findByTestId("race-editor-error")).toHaveTextContent(
      "Something broke",
    );
  });

  it("shows a row-level status error under that row only and clears it on the next action", async () => {
    vi.mocked(api.updateRaceStatus).mockRejectedValueOnce({
      status: 409,
      code: "invalid_transition",
      message: "Cannot move this race",
    });
    render(<ProgrammePage meetingId={meetingId} />);
    const select = await screen.findByLabelText("Status for event 2");
    fireEvent.change(select, { target: { value: "start_list" } });

    const rowError = await screen.findByTestId("race-row-error-2");
    expect(rowError).toHaveTextContent("Cannot move this race");
    expect(screen.queryByTestId("race-row-error-1")).not.toBeInTheDocument();
    expect(select).toHaveAttribute("aria-describedby", rowError.id);

    vi.mocked(api.updateRaceStatus).mockResolvedValueOnce(races[0]!);
    fireEvent.change(screen.getByLabelText("Status for event 1"), {
      target: { value: "start_list" },
    });
    await waitFor(() => expect(screen.queryByTestId("race-row-error-2")).not.toBeInTheDocument());
  });

  it("shows a publish error next to the Publish button", async () => {
    vi.mocked(api.publishMeeting).mockRejectedValue({
      status: 409,
      code: "publish_blocked",
      message: "Cannot publish yet",
    });
    await openEditor("Add race");
    fireEvent.click(screen.getByRole("button", { name: "Publish programme" }));
    expect(await screen.findByTestId("publish-error")).toHaveTextContent("Cannot publish yet");
  });

  it("shows a missing cancel reason inside the cancel panel", async () => {
    render(<ProgrammePage meetingId={meetingId} />);
    const select = await screen.findByLabelText("Status for event 1");
    fireEvent.change(select, { target: { value: "cancelled" } });
    const dialog = await screen.findByTestId("cancel-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm cancel" }));
    expect(within(dialog).getByTestId("cancel-error")).toHaveTextContent(/reason is required/i);
  });

  it("marks the cancel reason invalid from validation state and describes it by the inline error", async () => {
    render(<ProgrammePage meetingId={meetingId} />);
    fireEvent.change(await screen.findByLabelText("Status for event 1"), {
      target: { value: "cancelled" },
    });
    const dialog = await screen.findByTestId("cancel-dialog");
    const textarea = within(dialog).getByRole("textbox");
    expect(textarea).not.toHaveAttribute("aria-invalid");
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm cancel" }));
    const error = within(dialog).getByTestId("cancel-error");
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(textarea).toHaveAttribute("aria-describedby", error.id);
  });

  it("shows a server cancel failure in the panel without marking the reason invalid", async () => {
    vi.mocked(api.updateRaceStatus).mockRejectedValueOnce({
      status: 500,
      code: "server_error",
      message: "Cancel exploded",
    });
    render(<ProgrammePage meetingId={meetingId} />);
    fireEvent.change(await screen.findByLabelText("Status for event 1"), {
      target: { value: "cancelled" },
    });
    const dialog = await screen.findByTestId("cancel-dialog");
    const textarea = within(dialog).getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Rain" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm cancel" }));
    const error = await within(dialog).findByTestId("cancel-error");
    expect(error).toHaveTextContent("Cancel exploded");
    expect(textarea).not.toHaveAttribute("aria-invalid");
    expect(textarea).toHaveAttribute("aria-describedby", error.id);
  });

  it("shows a rail and blue band update failure under the checkbox and clears it on success", async () => {
    vi.mocked(api.patchMeeting).mockRejectedValueOnce({
      status: 409,
      code: "version_conflict",
      message: "Meeting changed elsewhere",
    });
    render(<ProgrammePage meetingId={meetingId} />);
    const checkbox = await screen.findByLabelText("Use rail and blue band on start lists");
    fireEvent.click(checkbox);

    const error = await screen.findByTestId("rail-sides-error");
    expect(error).toHaveTextContent("Meeting changed elsewhere");
    expect(error).toHaveAttribute("role", "alert");
    expect(checkbox).toHaveAttribute("aria-invalid", "true");
    expect(checkbox).toHaveAttribute("aria-describedby", error.id);
    expect(screen.getByTestId("start-list-rail-sides").parentElement).toContainElement(error);
    expect(screen.queryByTestId("publish-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("race-editor-error")).not.toBeInTheDocument();

    vi.mocked(api.patchMeeting).mockResolvedValueOnce({ ...meeting, startListUseRailSides: true });
    fireEvent.click(checkbox);
    await waitFor(() => expect(screen.queryByTestId("rail-sides-error")).not.toBeInTheDocument());
    expect(checkbox).not.toHaveAttribute("aria-invalid");
  });

  it("keeps aria-invalid off the Categories fieldset but describes and focuses it", async () => {
    const editor = await openEditor("Add race");
    fireEvent.change(within(editor).getByLabelText("Group name"), { target: { value: "Open" } });
    fireEvent.change(within(editor).getByLabelText("Distance"), { target: { value: "10" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));

    const error = within(editor).getByTestId("race-categories-error");
    const group = within(editor).getByRole("group", { name: "Categories" });
    expect(group).not.toHaveAttribute("aria-invalid");
    expect(group).toHaveAttribute("aria-describedby", error.id);
    expect(group).toHaveFocus();
    expect(api.createRace).not.toHaveBeenCalled();
  });

  it("focuses Categories when it is the first invalid control, ahead of later invalid fields", async () => {
    const editor = await openEditor("Add race");
    fireEvent.change(within(editor).getByLabelText("Group name"), { target: { value: "Open" } });
    fireEvent.change(within(editor).getByLabelText("Distance"), { target: { value: "" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));

    expect(within(editor).getByLabelText("Distance")).toHaveAttribute("aria-invalid", "true");
    expect(within(editor).getByRole("group", { name: "Categories" })).toHaveFocus();
  });
});

describe("ProgrammePage group name and field help", () => {
  it("builds the group name from the selected categories until it is edited, and can restore it", async () => {
    const editor = await openEditor("Add race");
    const group = within(editor).getByLabelText("Group name");
    expect(group).toHaveValue("");
    const boxes = within(editor).getAllByRole("checkbox");
    fireEvent.click(boxes[0]!);
    const first = (group as HTMLInputElement).value;
    expect(first).not.toBe("");
    fireEvent.click(boxes[1]!);
    expect((group as HTMLInputElement).value).not.toBe(first);

    fireEvent.change(group, { target: { value: "My group" } });
    fireEvent.click(boxes[2]!);
    expect(group).toHaveValue("My group");

    fireEvent.click(within(editor).getByTestId("race-group-restore"));
    expect((group as HTMLInputElement).value).not.toBe("My group");
    expect(within(editor).queryByTestId("race-group-restore")).not.toBeInTheDocument();
  });

  it("keeps the saved group name when editing a race", async () => {
    const editor = await openEditor("Edit");
    const group = within(editor).getByLabelText("Group name") as HTMLInputElement;
    const saved = group.value;
    const boxes = within(editor).getAllByRole("checkbox");
    fireEvent.click(boxes[boxes.length - 1]!);
    expect(group.value).toBe(saved);
  });

  it("explains where the group name appears and links help to the field", async () => {
    const editor = await openEditor("Add race");
    expect(within(editor).getByText(/does not decide who can ride/i)).toBeInTheDocument();
    const group = within(editor).getByLabelText("Group name");
    expect(group.getAttribute("aria-describedby")).toContain("help-race-group");
    const help = within(editor).getByRole("button", { name: "Help: Group name" });
    const text = document.getElementById("help-race-group")!;
    expect(text).not.toBeVisible();
    fireEvent.click(help);
    expect(help).toHaveAttribute("aria-expanded", "true");
    expect(text).toBeVisible();
    fireEvent.keyDown(help, { key: "Escape" });
    expect(text).not.toBeVisible();
  });
});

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

function reorderRace(n: number, id: string): RaceResponse {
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

const reorderList = [reorderRace(1, "01"), reorderRace(2, "02"), reorderRace(5, "03")];

function mockReorderLoads(publishedAt: string | null = null) {
  vi.mocked(api.fetchAuthMe).mockResolvedValue(
    officialMe as Awaited<ReturnType<typeof api.fetchAuthMe>>,
  );
  vi.mocked(api.fetchMeeting).mockResolvedValue({ ...meeting, publishedAt } as typeof meeting);
  vi.mocked(api.fetchMeetingCategories).mockResolvedValue({
    categories: [...CANONICAL_CATEGORIES],
  });
  vi.mocked(api.fetchRaces).mockResolvedValue({ races: reorderList });
}

describe("ProgrammePage reorder (#297)", () => {
  beforeEach(() => {
    mockReorderLoads();
  });

  it("moves a race down with the button and sends the full new order with versions", async () => {
    vi.mocked(api.reorderRaces).mockResolvedValue({
      races: [
        { ...reorderList[1]!, eventNo: 1, version: 1 },
        { ...reorderList[0]!, eventNo: 2, version: 1 },
        reorderList[2]!,
      ],
    });
    render(<ProgrammePage meetingId={meetingId} />);
    fireEvent.click(await screen.findByTestId("move-down-1"));
    await waitFor(() => expect(api.reorderRaces).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.reorderRaces).mock.calls[0]![0]).toBe(meetingId);
    expect(vi.mocked(api.reorderRaces).mock.calls[0]![1]).toEqual([
      { id: reorderList[1]!.id, version: 0 },
      { id: reorderList[0]!.id, version: 0 },
      { id: reorderList[2]!.id, version: 0 },
    ]);
    await waitFor(() => {
      const groups = eventOrder();
      expect(groups).toEqual(["Group 2", "Group 1", "Group 5"]);
    });
  });

  it("supports keyboard reordering from the drag handle", async () => {
    vi.mocked(api.reorderRaces).mockResolvedValue({ races: reorderList });
    render(<ProgrammePage meetingId={meetingId} />);
    const handle = await screen.findByTestId("drag-handle-5");
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    await waitFor(() => expect(api.reorderRaces).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.reorderRaces).mock.calls[0]![1].map((r) => r.id)).toEqual([
      reorderList[0]!.id,
      reorderList[2]!.id,
      reorderList[1]!.id,
    ]);
  });

  it("reorders by pointer drag and drop on the handle", async () => {
    vi.mocked(api.reorderRaces).mockResolvedValue({ races: reorderList });
    render(<ProgrammePage meetingId={meetingId} />);
    const handle = await screen.findByTestId("drag-handle-1");
    const rows = document.querySelectorAll("tr[data-race-id]");
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () =>
        ({ top: i * 100, bottom: i * 100 + 100 }) as unknown as DOMRect;
    });
    handle.setPointerCapture = vi.fn();
    const lines = () => [...rows].map((row) => row.getAttribute("data-drop-line"));
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 290 });
    expect(lines()).toEqual([null, null, null]);
    fireEvent.pointerDown(handle, { pointerId: 1 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 160 });
    expect(lines()).toEqual([null, "after", null]);
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 290 });
    expect(lines()).toEqual([null, null, "after"]);
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 290 });
    expect(lines()).toEqual([null, null, null]);
    await waitFor(() => expect(api.reorderRaces).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.reorderRaces).mock.calls[0]![1].map((r) => r.id)).toEqual([
      reorderList[1]!.id,
      reorderList[2]!.id,
      reorderList[0]!.id,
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
    mockReorderLoads("2030-01-01T00:00:00.000Z");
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
        { ...reorderList[0]!, eventNo: 1, version: 1 },
        { ...reorderList[2]!, eventNo: 2, version: 1 },
        { ...reorderList[1]!, eventNo: 5, version: 1 },
      ],
    });
    render(<ProgrammePage meetingId={meetingId} />);
    const handle = await screen.findByTestId("drag-handle-5");
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    await waitFor(() => expect(api.reorderRaces).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toHaveClass("programme-drag-handle"));
    expect(document.activeElement?.closest("tr")?.getAttribute("data-race-id")).toBe(
      reorderList[2]!.id,
    );
  });
});

describe("ProgrammePage while offline (#472)", () => {
  const page = (offline: boolean) => (
    <LiveContext.Provider
      value={{
        status: offline ? "offline" : "connected",
        writesBlocked: offline,
        subscribe: () => () => undefined,
      }}
    >
      <ProgrammePage meetingId={meetingId} />
    </LiveContext.Provider>
  );
  const enabled = (element: HTMLElement) => !(element as HTMLButtonElement).disabled;

  it("blocks every save, keeps what was typed, and saves again after reconnect", async () => {
    vi.mocked(api.createRace).mockResolvedValue({} as never);
    const view = render(page(false));
    await screen.findByTestId("programme-page");
    fireEvent.click(screen.getByRole("button", { name: "Add race" }));
    const editor = screen.getByTestId("race-editor");
    fillValidRace(editor);

    view.rerender(page(true));
    expect(screen.getByTestId("offline-not-saved").textContent).toContain("Offline — not saved");
    for (const blocked of [
      within(editor).getByRole("button", { name: "Save race" }),
      screen.getByRole("button", { name: "Publish programme" }),
      screen.getByLabelText("Status for event 1"),
      screen.getByLabelText("Use rail and blue band on start lists"),
      screen.getByTestId("drag-handle-1"),
      screen.getByTestId("move-down-1"),
    ]) {
      expect(enabled(blocked)).toBe(false);
    }
    // A key press on the handle (or a drag already under way) sends nothing either.
    fireEvent.keyDown(screen.getByTestId("drag-handle-1"), { key: "ArrowDown" });
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));
    expect(api.reorderRaces).not.toHaveBeenCalled();
    expect(api.createRace).not.toHaveBeenCalled();

    view.rerender(page(false));
    expect(screen.queryByTestId("offline-not-saved")).toBeNull();
    expect((within(editor).getByLabelText("Group name") as HTMLInputElement).value).toBe("Open");
    fireEvent.click(within(editor).getByRole("button", { name: "Save race" }));
    await waitFor(() => expect(api.createRace).toHaveBeenCalledTimes(1));
  });

  it("blocks confirming a race cancellation", async () => {
    const view = render(page(false));
    await screen.findByTestId("programme-page");
    fireEvent.change(screen.getByLabelText("Status for event 1"), {
      target: { value: "cancelled" },
    });
    const dialog = screen.getByTestId("cancel-dialog");
    view.rerender(page(true));
    expect(enabled(within(dialog).getByRole("button", { name: "Confirm cancel" }))).toBe(false);
  });
});

describe("ProgrammePage table labels (#316)", () => {
  it("shows display names for discipline, status and category, never the stored values", async () => {
    const rows = [
      { discipline: "points", status: "scheduled", labels: ["Points Race", "Scheduled"] },
      { discipline: "scratch", status: "start_list", labels: ["Scratch Race", "Start list"] },
      { discipline: "1500m", status: "provisional", labels: ["1500", "Provisional"] },
    ] as const;
    vi.mocked(api.fetchRaces).mockResolvedValue({
      races: rows.map(({ discipline, status }, index) => ({
        ...makeRace(index + 1),
        discipline,
        status,
        categories: ["elite-men", "u23-women"],
      })),
    });
    render(<ProgrammePage meetingId={meetingId} />);
    await screen.findByTestId("programme-page");
    rows.forEach(({ labels: [discipline, status] }, index) => {
      const select = screen.getByLabelText(`Status for event ${index + 1}`);
      expect(select).toHaveDisplayValue(status);
      const row = select.closest("tr")!;
      expect(row.querySelector('[data-label="Discipline"]')).toHaveTextContent(
        new RegExp(`^${discipline}$`),
      );
      expect(row.querySelector('[data-label="Group"]')).toHaveTextContent("Elite Men, U23 Women");
      expect(row).not.toHaveTextContent(/start_list|elite-men|u23-women|1500m/);
    });
  });
});
