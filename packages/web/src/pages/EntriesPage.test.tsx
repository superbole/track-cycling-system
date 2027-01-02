import { CANONICAL_CATEGORIES, EntryOfficialResponseSchema, RaceResponseSchema } from "@tcs/shared";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAVE_TIMEOUT_MS } from "../lib/drafts";
import { EntriesPage } from "./EntriesPage";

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

const sampleEntry = EntryOfficialResponseSchema.parse({
  id: "00000000-0000-4000-8000-000000000010",
  meetingId,
  riderId: "00000000-0000-4000-8000-000000000011",
  raceNumber: "7",
  categoryId: "elite-men",
  provinceOrClub: "Sample Club",
  events: ["points"],
  firstName: "Alex",
  lastName: "Sample",
  gender: "M",
  version: 0,
  riderVersion: 0,
  csaId: "TEST-0099",
});

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  fetchMeetingCategories: vi.fn(),
  fetchEntries: vi.fn(),
  fetchRaces: vi.fn(),
  createEntry: vi.fn(),
  updateEntry: vi.fn(),
  isApiError: (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "code" in error &&
    "message" in error,
  isEntryVersionConflict: (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "version_conflict" &&
    "current" in (error as object),
}));

import * as api from "../api";

function meetingDatesFromNow(): { startDate: string; endDate: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

function mockEntriesPageLoads() {
  vi.mocked(api.fetchMeeting).mockResolvedValue({
    id: meetingId,
    name: "Demo Meeting",
    ...meetingDatesFromNow(),
    venue: "Track",
    trackLengthM: 250,
    level: "national",
    province: null,
    publishedAt: null,
    closedAt: null,
    startListUseRailSides: false,
    version: 0,
  });
  vi.mocked(api.fetchMeetingCategories).mockResolvedValue({
    categories: [...CANONICAL_CATEGORIES],
  });
  vi.mocked(api.fetchEntries).mockResolvedValue({ entries: [sampleEntry] });
  vi.mocked(api.fetchRaces).mockResolvedValue({ races: [] });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EntriesPage", () => {
  it("recommends programme first and links to Programme when no races exist", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      ...officialMe,
      roles: ["race_secretary"],
      tokenRoles: ["race_secretary"],
    });
    mockEntriesPageLoads();

    render(<EntriesPage meetingId={meetingId} />);

    await waitFor(() => {
      expect(screen.getByTestId("entries-order-hint")).toBeInTheDocument();
    });
    expect(screen.getByTestId("entries-programme-link")).toHaveAttribute(
      "href",
      `/meetings/${meetingId}/programme`,
    );
  });

  it("shows readable discipline names in the Events column", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();
    vi.mocked(api.fetchEntries).mockResolvedValue({
      entries: [{ ...sampleEntry, events: ["points", "1500m"] }],
    });

    render(<EntriesPage meetingId={meetingId} />);

    expect(await screen.findByText("Points Race, 1500")).toBeInTheDocument();
  });

  it("shows Judge Referee in the page eyebrow for a judge_referee session", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      ...officialMe,
      roles: ["judge_referee"],
      tokenRoles: ["judge_referee"],
    });
    mockEntriesPageLoads();

    render(<EntriesPage meetingId={meetingId} />);

    await waitFor(() => {
      expect(
        screen.getByText("Judge Referee", { selector: ".shell__eyebrow" }),
      ).toBeInTheDocument();
    });
  });

  it("shows President of Commissaires in the page eyebrow for a pc session", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      ...officialMe,
      roles: ["pc"],
      tokenRoles: ["pc"],
    });
    mockEntriesPageLoads();

    render(<EntriesPage meetingId={meetingId} />);

    await waitFor(() => {
      expect(
        screen.getByText("President of Commissaires", { selector: ".shell__eyebrow" }),
      ).toBeInTheDocument();
    });
  });

  it("shows denied when the session is outside meeting scope", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      ...officialMe,
      meetingId: "00000000-0000-4000-8000-000000000099",
    });

    render(<EntriesPage meetingId={meetingId} />);

    await waitFor(() => {
      expect(screen.getByTestId("entries-denied")).toHaveTextContent(/session scope/i);
    });
  });

  it("shows 401 as denied", async () => {
    vi.mocked(api.fetchAuthMe).mockRejectedValue({
      status: 401,
      code: "unauthorized",
      message: "Authentication required",
    });

    render(<EntriesPage meetingId={meetingId} />);

    await waitFor(() => {
      expect(screen.getByTestId("entries-denied")).toHaveTextContent("Authentication required");
    });
  });

  it("rotates the idempotency key when the edit payload changes after a failure", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();

    vi.mocked(api.updateEntry).mockRejectedValue({
      status: 500,
      code: "request_failed",
      message: "Server error",
    });

    render(<EntriesPage meetingId={meetingId} />);
    await waitFor(() => {
      expect(screen.getByTestId("entries-table")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText(/Province or club/i), {
      target: { value: "Club A" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(api.updateEntry).toHaveBeenCalledTimes(1);
    });
    const firstKey = vi.mocked(api.updateEntry).mock.calls[0]?.[3];

    fireEvent.change(screen.getByLabelText(/Province or club/i), {
      target: { value: "Club B" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(api.updateEntry).toHaveBeenCalledTimes(2);
    });
    const secondKey = vi.mocked(api.updateEntry).mock.calls[1]?.[3];
    expect(firstKey).not.toBe(secondKey);
  });

  it("reuses the idempotency key when retrying the same edit payload", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();

    vi.mocked(api.updateEntry)
      .mockRejectedValueOnce({ status: 500, code: "request_failed", message: "Server error" })
      .mockResolvedValueOnce({ ...sampleEntry, provinceOrClub: "Updated Club", version: 1 });

    render(<EntriesPage meetingId={meetingId} />);

    await waitFor(() => {
      expect(screen.getByTestId("entries-table")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText(/Province or club/i), {
      target: { value: "Updated Club" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(api.updateEntry).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(api.updateEntry).toHaveBeenCalledTimes(2);
    });

    const firstKey = vi.mocked(api.updateEntry).mock.calls[0]?.[3];
    const secondKey = vi.mocked(api.updateEntry).mock.calls[1]?.[3];
    expect(firstKey).toBe(secondKey);
  });

  const race = (discipline: string, status: string) =>
    RaceResponseSchema.parse({
      id: "00000000-0000-4000-8000-000000000020",
      meetingId,
      eventNo: 1,
      day: 1,
      discipline,
      round: null,
      raceGroup: "Men",
      categories: ["elite-men", "u23-men"],
      distanceValue: 10,
      distanceUnit: "km",
      laps: 40,
      riddenDistanceM: 10_000,
      sprintIntervalLaps: discipline === "points" ? 10 : null,
      startTime: null,
      status,
      cancelReason: null,
      startListClosedAt: null,
      version: 1,
    });

  it("asks for a reason when a category change affects a reopened race (#504)", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      ...officialMe,
      roles: ["pc"],
      tokenRoles: ["pc"],
    });
    mockEntriesPageLoads();
    vi.mocked(api.fetchRaces).mockResolvedValue({ races: [race("points", "corrected")] });
    vi.mocked(api.updateEntry).mockResolvedValue({ ...sampleEntry, version: 1 });
    render(<EntriesPage meetingId={meetingId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.queryByTestId("correction-reason")).toBeNull();
    // A club correction cannot change a Points Race.
    fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "Club A" } });
    expect(screen.queryByTestId("correction-reason")).toBeNull();

    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "u23-men" } });
    fireEvent.change(screen.getByTestId("correction-reason"), {
      target: { value: " Wrong category " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updateEntry).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.updateEntry).mock.calls[0]?.[2]).toEqual({
      categoryId: "u23-men",
      provinceOrClub: "Club A",
      reason: "Wrong category",
    });
  });

  it("shows and focuses the reason field when the server asks for one (#504)", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();
    vi.mocked(api.updateEntry)
      .mockRejectedValueOnce({
        status: 400,
        code: "correction_reason_required",
        message: "This race was reopened. Give the reason for the correction.",
      })
      .mockResolvedValueOnce({ ...sampleEntry, version: 1 });
    render(<EntriesPage meetingId={meetingId} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "WC" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const field = await screen.findByTestId("correction-reason");
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.change(field, { target: { value: "Wrong province" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updateEntry).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(api.updateEntry).mock.calls;
    expect(second?.[2]).toEqual({ provinceOrClub: "WC", reason: "Wrong province" });
    expect(second?.[3]).not.toBe(first?.[3]);
  });

  it("shows conflict banner and preserves draft until reload", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();

    const serverCopy = { ...sampleEntry, version: 2, riderVersion: 1, firstName: "Server" };
    vi.mocked(api.updateEntry)
      .mockRejectedValueOnce({
        status: 409,
        code: "version_conflict",
        message: "Changed elsewhere",
        current: serverCopy,
      })
      .mockResolvedValueOnce({
        ...sampleEntry,
        firstName: "Draft Kept",
        provinceOrClub: "Updated",
        version: 3,
      });

    render(<EntriesPage meetingId={meetingId} />);
    await waitFor(() => {
      expect(screen.getByTestId("entries-table")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText(/First name/i), { target: { value: "Draft Kept" } });
    fireEvent.change(screen.getByLabelText(/Province or club/i), {
      target: { value: "Updated" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByTestId("entry-conflict")).toBeInTheDocument();
    });
    expect(screen.getByLabelText(/First name/i)).toHaveValue("Draft Kept");

    fireEvent.click(screen.getByRole("button", { name: /Keep my draft/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(api.updateEntry).toHaveBeenLastCalledWith(
        meetingId,
        sampleEntry.id,
        expect.objectContaining({ riderVersion: 1 }),
        expect.any(String),
        2,
      );
    });
  });

  it("keeps a half-entered edit as a 'Not saved' draft through a reload (SPEC 6.4)", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();

    const first = render(<EntriesPage meetingId={meetingId} />);
    await waitFor(() => expect(screen.getByTestId("entries-table")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "Half" } });
    expect(screen.getByTestId("entry-draft-marker")).toHaveTextContent("Not saved");
    first.unmount();

    render(<EntriesPage meetingId={meetingId} />);
    await waitFor(() => {
      expect(screen.getByLabelText(/Province or club/i)).toHaveValue("Half");
    });
    expect(screen.getByTestId("entry-draft-marker")).toBeInTheDocument();
    expect(api.updateEntry).not.toHaveBeenCalled();
  });

  it("lets the official choose the server copy after a 409 and deletes the draft", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();
    const serverCopy = { ...sampleEntry, version: 2, provinceOrClub: "Server Club" };
    vi.mocked(api.updateEntry).mockRejectedValueOnce({
      status: 409,
      code: "version_conflict",
      message: "Changed elsewhere",
      current: serverCopy,
    });

    render(<EntriesPage meetingId={meetingId} />);
    await waitFor(() => expect(screen.getByTestId("entries-table")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByTestId("entry-conflict")).toBeInTheDocument());
    expect(localStorage.length).toBe(1);

    fireEvent.click(screen.getByTestId("entry-conflict-use-server"));
    await waitFor(() => {
      expect(screen.getByLabelText(/Province or club/i)).toHaveValue("Server Club");
    });
    expect(screen.queryByTestId("entry-draft-marker")).not.toBeInTheDocument();
    expect(localStorage.length).toBe(0);
  });

  it("keeps the draft after a 409 without asking the stale-draft question again", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();
    const serverCopy = { ...sampleEntry, version: 2, provinceOrClub: "Server Club" };
    vi.mocked(api.updateEntry).mockRejectedValueOnce({
      status: 409,
      code: "version_conflict",
      message: "Changed elsewhere",
      current: serverCopy,
    });

    render(<EntriesPage meetingId={meetingId} />);
    await waitFor(() => expect(screen.getByTestId("entries-table")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByTestId("entry-conflict")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("entry-conflict-keep-draft"));
    await waitFor(() => {
      expect(screen.getByLabelText(/Province or club/i)).toHaveValue("Mine");
    });
    expect(screen.queryByTestId("entry-draft-stale")).not.toBeInTheDocument();
    expect(screen.getByTestId("entry-draft-marker")).toBeInTheDocument();
  });

  it("shows 'Not confirmed' when a save gets no answer and retries with the same key", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
    mockEntriesPageLoads();
    vi.mocked(api.updateEntry)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ...sampleEntry, provinceOrClub: "Retry", version: 1 });

    render(<EntriesPage meetingId={meetingId} />);
    await waitFor(() => expect(screen.getByTestId("entries-table")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "Retry" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(screen.getByTestId("entry-not-confirmed")).toBeInTheDocument());
    expect(screen.getByTestId("entry-draft-marker")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("entry-retry"));
    await waitFor(() => expect(api.updateEntry).toHaveBeenCalledTimes(2));
    const keys = vi.mocked(api.updateEntry).mock.calls.map((call) => call[3]);
    expect(keys[0]).toBe(keys[1]);
    await waitFor(() => expect(localStorage.length).toBe(0));
  });

  it("treats a hung save as 'Not confirmed' after the timeout and retries with the same key", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(api.fetchAuthMe).mockResolvedValue(officialMe);
      mockEntriesPageLoads();
      vi.mocked(api.updateEntry)
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValueOnce({ ...sampleEntry, provinceOrClub: "Hung", version: 1 });

      render(<EntriesPage meetingId={meetingId} />);
      await waitFor(() => expect(screen.getByTestId("entries-table")).toBeInTheDocument());
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "Hung" } });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled());
      expect(screen.queryByTestId("entry-not-confirmed")).not.toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 1);
      });
      expect(screen.getByTestId("entry-not-confirmed")).toBeInTheDocument();
      expect(screen.getByTestId("entry-draft-marker")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("entry-retry"));
      await waitFor(() => expect(api.updateEntry).toHaveBeenCalledTimes(2));
      const keys = vi.mocked(api.updateEntry).mock.calls.map((call) => call[3]);
      expect(keys[0]).toBe(keys[1]);
    } finally {
      vi.useRealTimers();
    }
  });
});
