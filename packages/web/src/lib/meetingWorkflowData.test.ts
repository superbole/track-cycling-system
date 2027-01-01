import type { RaceResponse, StartListResponse } from "@tcs/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchStartList = vi.hoisted(() => vi.fn());
const fetchEntries = vi.hoisted(() => vi.fn());

vi.mock("../api", () => ({
  fetchStartList,
  fetchEntries,
  fetchMeeting: vi.fn(),
  fetchRaces: vi.fn(),
}));

import { loadWorkflowExtras } from "./meetingWorkflowData";

const RACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

function row(entryId: string, withCsa: boolean) {
  return {
    entryId,
    startPosition: 1,
    startSide: null,
    status: null,
    version: 1,
    entry: withCsa ? { csaId: "SYN-1", raceNumber: "1" } : { raceNumber: "1" },
  };
}

describe("loadWorkflowExtras", () => {
  beforeEach(() => {
    fetchStartList.mockReset();
    fetchEntries.mockReset();
  });

  it("counts missing riders from distinct listed entries, and leaves failed lists out", async () => {
    fetchEntries.mockResolvedValue({ entries: [{}, {}, {}] });
    const list = {
      raceId: RACE_ID,
      startListClosedAt: null,
      eligibleEntryCount: 3,
      entries: [row("a", true)],
    } as unknown as StartListResponse;
    fetchStartList.mockImplementation((id: string) =>
      id === RACE_ID ? Promise.resolve(list) : Promise.reject(new Error("boom")),
    );
    const races = [{ id: RACE_ID }, { id: OTHER_ID }] as RaceResponse[];
    const result = await loadWorkflowExtras(races, "meeting");
    expect(result.entryCount).toBe(3);
    expect(result.summaries[RACE_ID]).toEqual({
      eligible: 3,
      listed: 1,
      missing: 2,
      closed: false,
    });
    expect(result.summaries[OTHER_ID]).toBeUndefined();
  });

  it("reports unknown entry count when entries fail to load", async () => {
    fetchEntries.mockRejectedValue(new Error("nope"));
    const result = await loadWorkflowExtras([], "meeting");
    expect(result.entryCount).toBeNull();
  });
});
