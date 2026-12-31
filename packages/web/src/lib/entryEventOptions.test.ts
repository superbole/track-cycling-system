import type { RaceResponse } from "@tcs/shared";
import { describe, expect, it } from "vitest";
import {
  availableDisciplines,
  defaultEventsForCategory,
  eventsAfterCategoryChange,
  hasProgramme,
} from "./entryEventOptions";

function race(overrides: Partial<RaceResponse>): RaceResponse {
  return {
    id: "00000000-0000-4000-8000-000000000020",
    meetingId: "00000000-0000-4000-8000-000000000001",
    eventNo: 1,
    day: null,
    discipline: "scratch",
    round: null,
    raceGroup: "Group",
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
    version: 1,
    ...overrides,
  };
}

describe("entryEventOptions", () => {
  it("offers every discipline when there is no programme", () => {
    expect(hasProgramme([])).toBe(false);
    expect(availableDisciplines([], "elite-men")).toEqual(["points", "scratch", "1500m"]);
    expect(defaultEventsForCategory([], "elite-men")).toEqual(["points"]);
  });

  it("treats a programme of only cancelled races as no programme", () => {
    expect(hasProgramme([race({ status: "cancelled" })])).toBe(false);
  });

  it("offers only disciplines with a non-cancelled race for the category", () => {
    const races = [
      race({ discipline: "scratch" }),
      race({ discipline: "points", status: "cancelled" }),
      race({ discipline: "1500m", categories: ["elite-women"] }),
    ];
    expect(availableDisciplines(races, "elite-men")).toEqual(["scratch"]);
    expect(availableDisciplines(races, "elite-women")).toEqual(["1500m"]);
    expect(availableDisciplines(races, "junior-men")).toEqual([]);
  });

  it("does not default to Points Race when the category has none", () => {
    expect(defaultEventsForCategory([race({ discipline: "scratch" })], "elite-men")).toEqual([
      "scratch",
    ]);
  });

  it("recomputes events when the category changes", () => {
    const races = [
      race({ discipline: "points", categories: ["elite-men"] }),
      race({ discipline: "scratch", categories: ["elite-women"] }),
    ];
    expect(eventsAfterCategoryChange(races, "elite-women", ["points"])).toEqual(["scratch"]);
    expect(eventsAfterCategoryChange(races, "elite-men", ["points"])).toEqual(["points"]);
  });
});
