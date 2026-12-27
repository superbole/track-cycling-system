import { describe, expect, it } from "vitest";
import { suggestCombinedDistance } from "./distance.js";

describe("suggestCombinedDistance", () => {
  const races = [
    {
      categories: ["elite-men"],
      riddenDistanceM: 10_000,
      distanceValue: 10,
      distanceUnit: "km" as const,
    },
    {
      categories: ["u23-men"],
      riddenDistanceM: 7500,
      distanceValue: 7.5,
      distanceUnit: "km" as const,
    },
    {
      categories: ["elite-men", "u23-men"],
      riddenDistanceM: 7500,
      distanceValue: 7.5,
      distanceUnit: "km" as const,
    },
  ];

  it("returns null for a single category", () => {
    expect(suggestCombinedDistance(races, ["elite-men"])).toBeNull();
  });

  it("picks the shortest single-category race among selected ids", () => {
    expect(suggestCombinedDistance(races, ["elite-men", "u23-men"])).toEqual({
      distanceValue: 7.5,
      distanceUnit: "km",
      laps: 0,
      riddenDistanceM: 7500,
    });
  });
});
