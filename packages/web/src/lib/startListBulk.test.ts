import type { RaceResponse } from "@tcs/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  fetchRace: vi.fn(),
  fetchStartList: vi.fn(),
  putStartList: vi.fn(),
  isApiError: () => false,
}));
vi.mock("../api", () => api);

import { populateOpenStartLists } from "./startListBulk";

const race = (n: number) => ({ id: `race-${n}`, eventNo: n }) as unknown as RaceResponse;

describe("populateOpenStartLists", () => {
  beforeEach(() => {
    api.fetchRace.mockReset();
    api.fetchStartList.mockReset();
    api.putStartList.mockReset();
    api.fetchRace.mockImplementation((id: string) =>
      Promise.resolve({ id, status: "scheduled", version: 3 }),
    );
  });

  it("seeds lists that need riders, skips closed ones, and keeps going after a failure", async () => {
    api.fetchStartList.mockImplementation((id: string) =>
      Promise.resolve({
        raceId: id,
        startListClosedAt: id === "race-2" ? "2030-01-01T00:00:00.000Z" : null,
        eligibleEntryCount: id === "race-3" ? 0 : 2,
        entries: [],
      }),
    );
    api.putStartList.mockImplementation((id: string) =>
      id === "race-4" ? Promise.reject(new Error("conflict")) : Promise.resolve({}),
    );
    const outcomes = await populateOpenStartLists(
      [race(1), race(2), race(3), race(4)],
      ["race_secretary"],
      false,
    );
    expect(outcomes.map((o) => o.kind)).toEqual(["added", "skipped", "unchanged", "failed"]);
    expect(outcomes[0]?.added).toBe(2);
    expect(api.putStartList).toHaveBeenCalledTimes(2);
    expect(api.putStartList.mock.calls[0]?.[1]).toMatchObject({ seed: true });
    expect(api.putStartList.mock.calls[0]?.[3]).toBe(3);
  });
});
