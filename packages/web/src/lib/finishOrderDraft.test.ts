import { describe, expect, it } from "vitest";
import {
  addRider,
  formatWinnerTimeInput,
  moveRider,
  moveRiderToPlace,
  parseWinnerTime,
  positionsOf,
  removeRider,
  rowsFromServer,
  toggleDraw,
  toPutEntries,
  type FinishRow,
} from "./finishOrderDraft";

const row = (entryId: string, tiedWithPrevious = false): FinishRow => ({
  entryId,
  tiedWithPrevious,
});

describe("finish order draft", () => {
  it("numbers a draw as 1, 2, 2, 4 (SPEC.md 8.6 example 4)", () => {
    const rows = [row("21"), row("22"), row("23", true), row("24")];
    expect(positionsOf(rows)).toEqual([1, 2, 2, 4]);
    expect(toPutEntries(rows).map((r) => r.position)).toEqual([1, 2, 2, 4]);
  });

  it("moves a rider to a typed place and keeps the draws elsewhere (#487)", () => {
    const rows = [row("21"), row("22"), row("23", true), row("24"), row("25")];
    expect(moveRiderToPlace(rows, "25", 1)).toEqual([
      row("25"),
      row("21"),
      row("22"),
      row("23", true),
      row("24"),
    ]);
    // Landing inside a draw splits it; leaving one frees the rider below.
    expect(moveRiderToPlace(rows, "25", 3)).toEqual([
      row("21"),
      row("22"),
      row("25"),
      row("23"),
      row("24"),
    ]);
    expect(moveRiderToPlace(rows, "22", 5).map((r) => r.entryId)).toEqual([
      "21",
      "23",
      "24",
      "25",
      "22",
    ]);
    expect(positionsOf(moveRiderToPlace(rows, "22", 5))).toEqual([1, 2, 3, 4, 5]);
    // Typing the next place on a drawn rider ends the draw.
    expect(positionsOf(moveRiderToPlace(rows, "23", 3))).toEqual([1, 2, 3, 4, 5]);
  });

  it("clamps a typed place and ignores one that is not a whole number (#487)", () => {
    const rows = [row("21"), row("22"), row("23")];
    expect(moveRiderToPlace(rows, "21", 99).map((r) => r.entryId)).toEqual(["22", "23", "21"]);
    expect(moveRiderToPlace(rows, "23", 0).map((r) => r.entryId)).toEqual(["23", "21", "22"]);
    expect(moveRiderToPlace(rows, "23", 1.5)).toEqual(rows);
    expect(moveRiderToPlace(rows, "99", 1)).toEqual(rows);
  });

  it("rebuilds draw flags from server positions", () => {
    const rows = rowsFromServer([
      { entryId: "b", position: 2 },
      { entryId: "a", position: 1 },
      { entryId: "c", position: 2 },
    ]);
    expect(rows.map((r) => [r.entryId, r.tiedWithPrevious])).toEqual([
      ["a", false],
      ["b", false],
      ["c", true],
    ]);
  });

  it("adds each rider once and ignores a first-row draw", () => {
    const once = addRider(addRider([], "a"), "a");
    expect(once).toHaveLength(1);
    expect(toggleDraw(once, "a")[0]!.tiedWithPrevious).toBe(false);
  });

  it("clears the draw when the tied rider above is removed or the order moves", () => {
    const rows = [row("a"), row("b", true), row("c")];
    expect(removeRider(rows, "a")[0]!.tiedWithPrevious).toBe(false);
    expect(moveRider(rows, "c", -1).every((r) => !r.tiedWithPrevious)).toBe(true);
  });

  it("parses stopwatch times into integer milliseconds", () => {
    expect(parseWinnerTime("1:58.420")).toBe(118_420);
    expect(parseWinnerTime("58.4")).toBe(58_400);
    expect(parseWinnerTime("2:05")).toBe(125_000);
    expect(parseWinnerTime("1:75.0")).toBeNull();
    expect(parseWinnerTime("abc")).toBeNull();
    expect(parseWinnerTime("0")).toBeNull();
  });

  it("formats milliseconds for the entry field", () => {
    expect(formatWinnerTimeInput(118_420)).toBe("1:58.420");
    expect(formatWinnerTimeInput(58_400)).toBe("0:58.400");
  });
});
