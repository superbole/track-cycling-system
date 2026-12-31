import { describe, expect, it } from "vitest";
import {
  appendToOrder,
  firstEmptySlot,
  isPointsRaceOpenForResults,
  nudgeInOrder,
  placeInOrder,
  removeFromOrder,
  setSprintSlot,
} from "./pointsRaceEntry";

describe("sprint slots", () => {
  it("moves a rider instead of giving them two places", () => {
    expect(setSprintSlot(["a", "b", null, null], 2, "a")).toEqual([null, "b", "a", null]);
  });
  it("clears a slot and finds the first empty one", () => {
    const slots = setSprintSlot(["a", "b", null, null], 0, null);
    expect(slots).toEqual([null, "b", null, null]);
    expect(firstEmptySlot(slots)).toBe(0);
    expect(firstEmptySlot(["a", "b", "c", "d"])).toBeNull();
  });
});

describe("final-lap order", () => {
  it("appends once and removes", () => {
    expect(appendToOrder(["a"], "b")).toEqual(["a", "b"]);
    expect(appendToOrder(["a"], "a")).toEqual(["a"]);
    expect(removeFromOrder(["a", "b"], "a")).toEqual(["b"]);
  });
  it("nudges within bounds", () => {
    expect(nudgeInOrder(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(nudgeInOrder(["a", "b"], "a", -1)).toEqual(["a", "b"]);
  });
  it("places a typed position and clamps", () => {
    expect(placeInOrder(["a", "b", "c"], "c", 1)).toEqual(["c", "a", "b"]);
    expect(placeInOrder(["a", "b"], "z", 9)).toEqual(["a", "b", "z"]);
    expect(placeInOrder(["a", "b"], "b", 0)).toEqual(["b", "a"]);
  });
});

describe("race state", () => {
  it("accepts results only while racing, provisional or corrected", () => {
    expect(isPointsRaceOpenForResults("racing")).toBe(true);
    expect(isPointsRaceOpenForResults("scheduled")).toBe(false);
    expect(isPointsRaceOpenForResults("official")).toBe(false);
  });
});
