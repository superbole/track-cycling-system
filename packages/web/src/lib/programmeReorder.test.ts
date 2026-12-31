import { describe, expect, it } from "vitest";
import { dropIndexFromPointer, moveItem } from "./programmeReorder";

describe("moveItem", () => {
  it("moves down, up and clamps", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b", "c"], 1, 9)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b"], 5, 0)).toEqual(["a", "b"]);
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
