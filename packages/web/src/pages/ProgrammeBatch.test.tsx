import { CANONICAL_CATEGORIES, MeetingResponseSchema, RaceResponseSchema } from "@tcs/shared";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  createRacesBatch: vi.fn(),
  updateRace: vi.fn(),
  updateRaceStatus: vi.fn(),
  publishMeeting: vi.fn(),
  patchMeeting: vi.fn(),
  shortenRace: vi.fn(),
  isRaceVersionConflict: () => false,
  isApiError: (error: unknown) =>
    typeof error === "object" && error !== null && "code" in error && "message" in error,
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

const existing = RaceResponseSchema.parse({
  id: "00000000-0000-4000-8000-000000000101",
  meetingId,
  eventNo: 4,
  day: 1,
  discipline: "scratch",
  round: null,
  raceGroup: "Existing group",
  categories: ["elite-men"],
  distanceValue: 10,
  distanceUnit: "km",
  laps: 40,
  riddenDistanceM: 10_000,
  sprintIntervalLaps: null,
  startTime: null,
  status: "scheduled",
  cancelReason: null,
  startListClosedAt: null,
  version: 1,
});

beforeEach(() => {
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
  // Workflow guidance counts are optional; a failed request leaves them unknown.
  vi.mocked(api.fetchEntries).mockRejectedValue(new Error("not mocked"));
  vi.mocked(api.fetchStartList).mockRejectedValue(new Error("not mocked"));
  vi.mocked(api.fetchMeetingCategories).mockResolvedValue({
    categories: [...CANONICAL_CATEGORIES],
  } as Awaited<ReturnType<typeof api.fetchMeetingCategories>>);
  vi.mocked(api.fetchRaces).mockResolvedValue({ races: [existing] } as Awaited<
    ReturnType<typeof api.fetchRaces>
  >);
});

afterEach(() => {
  vi.clearAllMocks();
});

async function openBatch() {
  render(<ProgrammePage meetingId={meetingId} />);
  await screen.findByTestId("programme-page");
  fireEvent.click(screen.getByRole("button", { name: "Add several races" }));
  return screen.getByTestId("race-batch");
}

function tick(panel: HTMLElement, label: string) {
  fireEvent.click(within(panel).getByRole("checkbox", { name: label }));
}

describe("Day of a race (#516)", () => {
  it("shows the day, offers the meeting's dates and saves the choice", async () => {
    vi.mocked(api.createRace).mockResolvedValue(existing);
    render(<ProgrammePage meetingId={meetingId} />);
    await screen.findByTestId("programme-page");
    expect(screen.getByTestId("race-day-4")).toHaveTextContent("Day 1 (Tue 1 Jan)");

    // A duplicate keeps the day until the official picks another.
    fireEvent.click(screen.getByTestId("duplicate-race-4"));
    const day = within(screen.getByTestId("race-editor")).getByLabelText("Day");
    expect(day).toHaveValue("1");
    expect(
      within(day)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Not set", "Day 1 (Tue 1 Jan)", "Day 2 (Wed 2 Jan)"]);
    fireEvent.change(day, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save race" }));
    await waitFor(() => expect(api.createRace).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createRace).mock.calls[0]![1]).toMatchObject({ day: 2 });
  });

  it("hides the day in a one-day meeting", async () => {
    vi.mocked(api.fetchMeeting).mockResolvedValue({ ...meeting, endDate: meeting.startDate });
    render(<ProgrammePage meetingId={meetingId} />);
    await screen.findByTestId("programme-page");
    expect(screen.queryByTestId("race-day-4")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add race" }));
    expect(within(screen.getByTestId("race-editor")).queryByLabelText("Day")).toBeNull();
  });
});

describe("Duplicate race", () => {
  it("opens a prefilled new race with the next free event number", async () => {
    render(<ProgrammePage meetingId={meetingId} />);
    await screen.findByTestId("programme-page");
    fireEvent.click(screen.getByTestId("duplicate-race-4"));
    const editor = screen.getByTestId("race-editor");
    expect(within(editor).getByRole("heading", { name: "Add race" })).toBeInTheDocument();
    expect(within(editor).getByLabelText("Event number")).toHaveValue("5");
    expect(within(editor).getByLabelText("Group name")).toHaveValue("Existing group");
    expect(within(editor).getByLabelText("Distance")).toHaveValue("10");
  });
});

describe("Add several races", () => {
  it("previews one race per discipline and category, numbered after the last event", async () => {
    const panel = await openBatch();
    tick(panel, "Points Race");
    tick(panel, "Scratch Race");
    tick(panel, CANONICAL_CATEGORIES[0]!.name);
    tick(panel, CANONICAL_CATEGORIES[1]!.name);
    fireEvent.change(within(panel).getByLabelText("Distance for Points Race"), {
      target: { value: "20" },
    });
    fireEvent.change(within(panel).getByLabelText("Distance for Scratch Race"), {
      target: { value: "10" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Preview races" }));

    const preview = screen.getByTestId("batch-preview");
    const numbers = within(preview)
      .getAllByLabelText("Event number")
      .map((input) => (input as HTMLInputElement).value);
    expect(numbers).toEqual(["5", "6", "7", "8"]);
  });

  it("lets the official remove a race and saves the rest in one request", async () => {
    vi.mocked(api.createRacesBatch).mockResolvedValue({ races: [existing] });
    const panel = await openBatch();
    tick(panel, "Scratch Race");
    tick(panel, CANONICAL_CATEGORIES[0]!.name);
    tick(panel, CANONICAL_CATEGORIES[1]!.name);
    fireEvent.change(within(panel).getByLabelText("Distance for Scratch Race"), {
      target: { value: "10" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Preview races" }));
    fireEvent.change(within(panel).getByLabelText("Day"), { target: { value: "2" } });
    const preview = screen.getByTestId("batch-preview");
    fireEvent.click(within(preview).getAllByRole("button", { name: /^Remove/ })[0]!);
    fireEvent.change(within(preview).getByLabelText("Group name"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(within(preview).getByRole("button", { name: "Save 1 races" }));

    await waitFor(() => expect(api.createRacesBatch).toHaveBeenCalledTimes(1));
    const [id, input, key] = vi.mocked(api.createRacesBatch).mock.calls[0]!;
    expect(id).toBe(meetingId);
    expect(key).toEqual(expect.any(String));
    expect(input.races).toHaveLength(1);
    expect(input.races[0]).toMatchObject({
      eventNo: 6,
      discipline: "scratch",
      raceGroup: "Renamed",
      day: 2,
      categories: [CANONICAL_CATEGORIES[1]!.id],
    });
  });

  it("blocks saving a duplicate event number and shows it on the row", async () => {
    const panel = await openBatch();
    tick(panel, "Scratch Race");
    tick(panel, CANONICAL_CATEGORIES[0]!.name);
    fireEvent.change(within(panel).getByLabelText("Distance for Scratch Race"), {
      target: { value: "10" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Preview races" }));
    const preview = screen.getByTestId("batch-preview");
    fireEvent.change(within(preview).getByLabelText("Event number"), { target: { value: "4" } });
    fireEvent.click(within(preview).getByRole("button", { name: "Save 1 races" }));
    expect(await within(preview).findByRole("alert")).toHaveTextContent(/already used/i);
    expect(api.createRacesBatch).not.toHaveBeenCalled();
  });

  it("explains that nothing was saved when the server rejects the batch", async () => {
    vi.mocked(api.createRacesBatch).mockRejectedValue({
      status: 409,
      code: "event_no_taken",
      message: "Event number is already used in this meeting",
    });
    const panel = await openBatch();
    tick(panel, "Scratch Race");
    tick(panel, CANONICAL_CATEGORIES[0]!.name);
    fireEvent.change(within(panel).getByLabelText("Distance for Scratch Race"), {
      target: { value: "10" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Preview races" }));
    fireEvent.click(screen.getByRole("button", { name: "Save 1 races" }));
    expect(await screen.findByTestId("batch-form-error")).toHaveTextContent(/No races were saved/);
  });
});
