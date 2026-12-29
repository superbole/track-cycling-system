import { describe, expect, it } from "vitest";
import { suggestCombinedDistance, validateRiddenDistanceM } from "./distance.js";

describe("validateRiddenDistanceM", () => {
  it("accepts nominal and one-lap adjustments on a 250 m track", () => {
    expect(validateRiddenDistanceM(10_000, 40, 250)).toBeNull();
    expect(validateRiddenDistanceM(9750, 40, 250)).toBeNull();
    expect(validateRiddenDistanceM(10_250, 40, 250)).toBeNull();
  });

  it("rejects values outside the one-lap band", () => {
    expect(validateRiddenDistanceM(9749, 40, 250)).not.toBeNull();
    expect(validateRiddenDistanceM(10_251, 40, 250)).not.toBeNull();
  });
});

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
