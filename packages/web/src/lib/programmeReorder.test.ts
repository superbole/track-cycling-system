import { describe, expect, it } from "vitest";
import { dropIndexFromPointer, dropLineForRow, moveItem } from "./programmeReorder";

describe("moveItem", () => {
  it("moves down, up and clamps", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b", "c"], 1, 9)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });
});

describe("dropLineForRow (#439)", () => {
  const lines = (from: number, to: number) => [0, 1, 2].map((i) => dropLineForRow({ from, to }, i));
  it("marks the edge where the race lands, top and bottom included", () => {
    expect(lines(2, 0)).toEqual(["before", null, null]);
    expect(lines(0, 2)).toEqual([null, null, "after"]);
    expect(lines(0, 1)).toEqual([null, "after", null]);
    expect(lines(1, 1)).toEqual([null, null, null]);
    expect(dropLineForRow(null, 0)).toBeNull();
  });
});

describe("dropIndexFromPointer", () => {
  const rects = [
    { top: 0, bottom: 10 },
    { top: 10, bottom: 20 },
    { top: 20, bottom: 30 },
  ];
  it("resolves the final index of the dragged row", () => {
    expect(dropIndexFromPointer(rects, 0, 26)).toBe(2);
    expect(dropIndexFromPointer(rects, 0, 100)).toBe(2);
    expect(dropIndexFromPointer(rects, 2, 2)).toBe(0);
    expect(dropIndexFromPointer(rects, 1, 12)).toBe(1);
  });
});
