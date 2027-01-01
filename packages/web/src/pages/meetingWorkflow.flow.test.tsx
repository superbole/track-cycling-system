import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Follows the in-app guidance from an empty programme to a populated start list.
 * The API module is replaced by a small in-memory meeting so every screen runs for real.
 */

const meetingId = "00000000-0000-4000-8000-0000000000aa";

type FakeEntry = { id: string; raceNumber: string; categoryId: string; events: string[] };
type FakeRace = Record<string, unknown> & { id: string; categories: string[]; discipline: string };

const fake = vi.hoisted(() => ({
  meeting: null as Record<string, unknown> | null,
  races: [] as FakeRace[],
  entries: [] as FakeEntry[],
  lists: {} as Record<string, string[]>,
}));

function officialEntry(entry: FakeEntry) {
  return {
    id: entry.id,
    meetingId,
    riderId: `rider-${entry.id}`,
    raceNumber: entry.raceNumber,
    categoryId: entry.categoryId,
    provinceOrClub: "Club",
    events: entry.events,
    firstName: "Rider",
    lastName: entry.raceNumber,
    gender: "M",
    version: 1,
    riderVersion: 1,
    csaId: null,
  };
}

function eligibleFor(race: FakeRace): FakeEntry[] {
  return fake.entries.filter(
    (entry) => race.categories.includes(entry.categoryId) && entry.events.includes(race.discipline),
  );
}

function startListFor(raceId: string) {
  const race = fake.races.find((item) => item.id === raceId)!;
  const ids = fake.lists[raceId] ?? [];
  return {
    raceId,
    startListClosedAt: race.startListClosedAt ?? null,
    eligibleEntryCount: eligibleFor(race).length,
    entries: ids.map((entryId, index) => ({
      id: `row-${entryId}`,
      entryId,
      startPosition: index + 1,
      startSide: null,
      status: null,
      statusNote: null,
      relToPlace: null,
      version: 1,
      entry: officialEntry(fake.entries.find((entry) => entry.id === entryId)!),
    })),
  };
}

vi.mock("../api", () => ({
  fetchHealth: vi.fn(async () => ({ status: "ok", version: "test", uptime: 1 })),
  fetchAuthMe: vi.fn(async () => ({
    kind: "official",
    sessionId: "s1",
    meetingId,
    officialId: "o1",
    tokenId: "t1",
    name: "Secretary",
    roles: ["race_secretary"],
    tokenRoles: ["race_secretary"],
  })),
  fetchMeeting: vi.fn(async () => fake.meeting),
  fetchMeetingCategories: vi.fn(async () => ({
    categories: [{ id: "elite-men", name: "Elite Men" }],
  })),
  fetchRaces: vi.fn(async () => ({ races: fake.races })),
  fetchRace: vi.fn(async (raceId: string) => fake.races.find((race) => race.id === raceId)),
  fetchEntries: vi.fn(async () => ({ entries: fake.entries.map(officialEntry) })),
  fetchStartList: vi.fn(async (raceId: string) => startListFor(raceId)),
  createRace: vi.fn(async (_meetingId: string, payload: Record<string, unknown>) => {
    fake.races.push({
      id: `race-${fake.races.length + 1}`,
      meetingId,
      day: 1,
      round: null,
      laps: 40,
      riddenDistanceM: 10_000,
      startTime: null,
      status: "scheduled",
      cancelReason: null,
      startListClosedAt: null,
      version: 1,
      ...payload,
    } as unknown as FakeRace);
  }),
  publishMeeting: vi.fn(async () => {
    fake.meeting = { ...fake.meeting!, publishedAt: "2030-01-01T00:00:00.000Z" };
    return fake.meeting;
  }),
  putStartList: vi.fn(
    async (raceId: string, input: { entries: { entryId: string }[]; seed?: boolean }) => {
      const race = fake.races.find((item) => item.id === raceId)!;
      const ids = input.entries.map((row) => row.entryId);
      if (input.seed) {
        const sorted = [...eligibleFor(race)].sort((x, y) =>
          x.raceNumber.localeCompare(y.raceNumber, undefined, { numeric: true }),
        );
        for (const entry of sorted) {
          if (!ids.includes(entry.id)) {
            ids.push(entry.id);
          }
        }
      }
      fake.lists[raceId] = ids;
      return startListFor(raceId);
    },
  ),
  patchMeeting: vi.fn(),
  closeStartList: vi.fn(),
  openStartList: vi.fn(),
  updateRace: vi.fn(),
  shortenRace: vi.fn(),
  updateRaceStatus: vi.fn(),
  updateStartListRiderStatus: vi.fn(),
  isApiError: () => false,
  isRaceVersionConflict: () => false,
  isStartListVersionConflict: () => false,
}));

import { App } from "../App";

beforeEach(() => {
  fake.meeting = {
    id: meetingId,
    name: "Synthetic meeting",
    startDate: "2030-01-01",
    endDate: "2030-01-02",
    venue: "Synthetic track",
    trackLengthM: 250,
    level: "national",
    province: null,
    publishedAt: null,
    closedAt: null,
    startListUseRailSides: false,
    version: 1,
  };
  fake.races = [];
  fake.entries = [];
  fake.lists = {};
});

afterEach(() => {
  window.history.pushState({}, "", "/");
});

function renderAt(path: string) {
  window.history.pushState({}, "", path);
  return render(<App />);
}

describe("Race Secretary guidance: empty programme to populated start list", () => {
  it("walks the checklist, publish notice and bulk populate", async () => {
    const user = userEvent.setup();

    // 1. Home: nothing built yet, the programme is the next step.
    const home = renderAt("/");
    const stepProgramme = await screen.findByTestId("workflow-step-programme");
    expect(stepProgramme).toHaveAttribute("data-state", "next");
    expect(screen.getByTestId("workflow-step-meeting")).toHaveAttribute("data-state", "done");
    expect(within(stepProgramme).getByRole("link", { name: "Open Programme" })).toHaveAttribute(
      "href",
      `/meetings/${meetingId}/programme`,
    );
    home.unmount();

    // 2. Programme: add a race. Before publishing the app says what publishing locks.
    const programme = renderAt(`/meetings/${meetingId}/programme`);
    expect(await screen.findByText(/No races yet/)).toBeInTheDocument();
    expect(screen.getByTestId("publish-explainer")).toHaveTextContent(
      "Publishing does not create start lists",
    );
    await user.click(screen.getByRole("button", { name: "Add race" }));
    const editor = screen.getByTestId("race-editor");
    await user.type(within(editor).getByLabelText("Event number"), "1");
    await user.type(within(editor).getByLabelText("Group name"), "Elite Men");
    await user.click(within(editor).getByLabelText("Elite Men"));
    await user.type(within(editor).getByLabelText("Distance"), "10");
    await user.click(within(editor).getByRole("button", { name: "Save race" }));
    expect(await screen.findByRole("link", { name: /Start list/ })).toBeInTheDocument();
    expect(screen.getByTestId("workflow-step-programme")).toHaveAttribute("data-state", "done");
    expect(screen.getByTestId("workflow-step-entries")).toHaveAttribute("data-state", "next");

    // 3. Entries arrive (entry screens have their own tests).
    fake.entries = [
      { id: "e1", raceNumber: "12", categoryId: "elite-men", events: ["points"] },
      { id: "e2", raceNumber: "4", categoryId: "elite-men", events: ["points", "scratch"] },
      { id: "e3", raceNumber: "9", categoryId: "elite-men", events: ["scratch"] },
    ];
    programme.unmount();
    renderAt(`/meetings/${meetingId}/programme`);
    const link = await screen.findByRole("link", { name: /Start list/ });
    expect(link).toHaveTextContent("0 riders, 2 to add");

    // 4. Publish: confirmation and the next step.
    await user.click(screen.getByRole("button", { name: "Publish programme" }));
    expect(await screen.findByTestId("publish-confirmation")).toBeInTheDocument();
    expect(screen.getByTestId("start-list-next-step")).toHaveTextContent(
      "Publishing did not create any start lists",
    );
    expect(screen.getByTestId("workflow-step-prepare")).toHaveAttribute("data-state", "next");

    // 5. Populate every open start list after confirming.
    await user.click(screen.getByTestId("bulk-populate-open"));
    expect(screen.getByTestId("bulk-populate-confirm")).toHaveTextContent(
      "Add 2 eligible riders across 1 open start list",
    );
    await user.click(screen.getByTestId("bulk-populate-confirm-button"));
    expect(await screen.findByTestId("bulk-populate-result")).toHaveTextContent(
      "Added 2 riders to 1 start list",
    );
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Start list/ })).toHaveTextContent("2 riders");
    });
    expect(screen.getByTestId("workflow-step-prepare")).toHaveAttribute("data-state", "done");
    expect(screen.queryByTestId("start-list-next-step")).not.toBeInTheDocument();
    expect(fake.lists["race-1"]).toEqual(["e2", "e1"]);
  });

  it("keeps existing order when populating and does not touch closed lists", async () => {
    const user = userEvent.setup();
    fake.meeting = { ...fake.meeting!, publishedAt: "2030-01-01T00:00:00.000Z" };
    const base = {
      meetingId,
      day: 1,
      round: null,
      laps: 40,
      riddenDistanceM: 10_000,
      startTime: null,
      status: "scheduled",
      cancelReason: null,
      version: 1,
      discipline: "points",
      distanceValue: 10,
      distanceUnit: "km",
      sprintIntervalLaps: 10,
      categories: ["elite-men"],
    };
    fake.races = [
      { ...base, id: "race-1", eventNo: 1, raceGroup: "Elite Men", startListClosedAt: null },
      {
        ...base,
        id: "race-2",
        eventNo: 2,
        raceGroup: "Elite Men B",
        startListClosedAt: "2030-01-01T09:00:00.000Z",
      },
    ];
    fake.entries = [
      { id: "e1", raceNumber: "12", categoryId: "elite-men", events: ["points"] },
      { id: "e2", raceNumber: "4", categoryId: "elite-men", events: ["points"] },
    ];
    // Rider e1 was placed first by hand.
    fake.lists = { "race-1": ["e1"], "race-2": [] };

    renderAt(`/meetings/${meetingId}/programme`);
    await user.click(await screen.findByTestId("bulk-populate-open"));
    expect(screen.getByTestId("bulk-populate-confirm")).toHaveTextContent(
      "Add 1 eligible rider across 1 open start list",
    );
    await act(async () => {
      await user.click(screen.getByTestId("bulk-populate-confirm-button"));
    });
    await screen.findByTestId("bulk-populate-result");
    expect(fake.lists["race-1"]).toEqual(["e1", "e2"]);
    expect(fake.lists["race-2"]).toEqual([]);
  });

  it("opens the populated start list from the Start list link", async () => {
    fake.races = [
      {
        id: "race-1",
        meetingId,
        eventNo: 1,
        day: 1,
        round: null,
        laps: 40,
        riddenDistanceM: 10_000,
        startTime: null,
        status: "scheduled",
        cancelReason: null,
        version: 1,
        discipline: "points",
        distanceValue: 10,
        distanceUnit: "km",
        sprintIntervalLaps: 10,
        categories: ["elite-men"],
        raceGroup: "Elite Men",
        startListClosedAt: null,
      },
    ];
    fake.entries = [{ id: "e1", raceNumber: "12", categoryId: "elite-men", events: ["points"] }];
    fake.lists = { "race-1": ["e1"] };
    renderAt(`/meetings/${meetingId}/races/race-1/start-list`);
    expect(await screen.findByTestId("start-list-page")).toBeInTheDocument();
    await waitFor(() => {
      const list = document.querySelector<HTMLElement>(".start-list-ul");
      expect(list).not.toBeNull();
      expect(within(list as HTMLElement).getByText(/^#12\b/)).toBeInTheDocument();
    });
  });
});
