import { describe, expect, it } from "vitest";
import {
  compareWinnerTimeToRecords,
  computeLaps,
  isCombinedRace,
  isFull1500mDistance,
  lapPointsByEntry,
  resolveSprintInterval,
  sprintLapNumbers,
  type ScoringCategory,
  type ScoringRecord,
  type ScoringStartListEntry,
} from "./index.js";
import { applyRelegations, appendWbcPlaces } from "./places.js";

function row(
  entryId: string,
  status: ScoringStartListEntry["status"] = null,
  extras: Partial<ScoringStartListEntry> = {},
): ScoringStartListEntry {
  return {
    entryId,
    categoryId: "elite-men",
    status,
    relToPlace: null,
    wbcSequence: null,
    ...extras,
  };
}

describe("laps helpers — branch coverage", () => {
  it("resolves the sprint interval from override or track length", () => {
    expect(resolveSprintInterval(250, 7)).toBe(7);
    expect(resolveSprintInterval(250, null)).toBe(10);
    expect(resolveSprintInterval(333.33, null)).toBe(8);
    expect(resolveSprintInterval(400, null)).toBe(5);
  });

  it("computes laps for laps, km and metres", () => {
    expect(computeLaps(40, "laps", 250)).toBe(40);
    expect(computeLaps(10, "km", 250)).toBe(40);
    expect(computeLaps(2000, "m", 250)).toBe(8);
  });

  it("returns no sprint laps for non-positive input", () => {
    expect(sprintLapNumbers(0, 10)).toEqual([]);
    expect(sprintLapNumbers(10, 0)).toEqual([]);
  });
});

describe("points helpers — branch coverage", () => {
  it("ignores voided lap events", () => {
    const points = lapPointsByEntry([
      { entryId: "a", delta: 1, voided: false },
      { entryId: "a", delta: 1, voided: true },
      { entryId: "b", delta: -1, voided: false },
    ]);
    expect(points.get("a")).toBe(20);
    expect(points.get("b")).toBe(-20);
  });
});

describe("applyRelegations — branch coverage", () => {
  const placed = [
    { entryId: "a", place: 1 },
    { entryId: "b", place: 2 },
    { entryId: "c", place: 3 },
  ];

  it("returns the input untouched when nobody is relegated", () => {
    const out = applyRelegations(placed, [row("a"), row("b"), row("c")]);
    expect(out.placed).toBe(placed);
    expect(out.warnings).toEqual([]);
  });

  it("warns and keeps the rider put when rel_to_place is missing", () => {
    const out = applyRelegations(placed, [row("a"), row("b", "REL"), row("c")]);
    expect(out.warnings.map((w) => w.code)).toEqual(["rel_missing_place"]);
    expect(out.placed).toEqual(placed);
  });

  it("clamps a place past the field and warns", () => {
    const out = applyRelegations(placed, [row("a", "REL", { relToPlace: 9 }), row("b"), row("c")]);
    expect(out.warnings.map((w) => w.code)).toEqual(["rel_place_clamped"]);
    expect(out.placed).toEqual([
      { entryId: "b", place: 1 },
      { entryId: "c", place: 2 },
      { entryId: "a", place: 3 },
    ]);
  });

  it("moves a rider up when the target place is better (clamped to 1)", () => {
    const out = applyRelegations(placed, [row("a"), row("b"), row("c", "REL", { relToPlace: 0 })]);
    expect(out.placed).toEqual([
      { entryId: "c", place: 1 },
      { entryId: "a", place: 2 },
      { entryId: "b", place: 3 },
    ]);
  });

  it("moves a rider up when rel_to_place is between 1 and the current place", () => {
    const field = [
      { entryId: "a", place: 1 },
      { entryId: "b", place: 2 },
      { entryId: "c", place: 3 },
    ];
    const out = applyRelegations(field, [row("c", "REL", { relToPlace: 2 })]);
    expect(out.placed).toEqual([
      { entryId: "a", place: 1 },
      { entryId: "c", place: 2 },
      { entryId: "b", place: 3 },
    ]);
  });

  it("leaves the order alone when the target equals the current place", () => {
    const out = applyRelegations(placed, [row("a"), row("b", "REL", { relToPlace: 2 }), row("c")]);
    expect(out.placed).toEqual(placed);
    expect(out.warnings).toEqual([]);
  });

  it("orders several RELs deterministically and skips riders not placed", () => {
    const out = applyRelegations(placed, [
      row("a", "REL", { relToPlace: 2 }),
      row("y", "REL", { relToPlace: 1 }),
      row("x", "REL", { relToPlace: 1 }),
      row("b"),
      row("c"),
    ]);
    expect(out.placed).toEqual([
      { entryId: "b", place: 1 },
      { entryId: "a", place: 2 },
      { entryId: "c", place: 3 },
    ]);
  });

  it("treats duplicate REL rows for one entry once", () => {
    const out = applyRelegations(placed, [
      row("a", "REL", { relToPlace: 3 }),
      row("a", "REL", { relToPlace: 3 }),
      row("b"),
      row("c"),
    ]);
    expect(out.placed).toEqual([
      { entryId: "b", place: 1 },
      { entryId: "c", place: 2 },
      { entryId: "a", place: 3 },
    ]);
    expect(new Set(out.placed.map((r) => r.entryId)).size).toBe(3);
    expect(new Set(out.placed.map((r) => r.place)).size).toBe(3);
    expect(out.warnings).toEqual([]);
  });

  it("puts the first-relegated rider last when two riders are relegated to the last place", () => {
    const out = applyRelegations(placed, [
      row("a", "REL", { relToPlace: 3, relSequence: 1 }),
      row("b", "REL", { relToPlace: 3, relSequence: 2 }),
      row("c"),
    ]);
    expect(out.placed).toEqual([
      { entryId: "c", place: 1 },
      { entryId: "b", place: 2 },
      { entryId: "a", place: 3 },
    ]);
    const conflicts = out.warnings.filter((w) => w.code === "rel_place_conflict");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.entryIds).toEqual(["b"]);
    expect(conflicts[0]?.message).toContain("placed 2 instead");
    expect(conflicts[0]?.message).not.toContain("placed 4");
  });

  it("reverses the order when the other rider was relegated first", () => {
    const out = applyRelegations(placed, [
      row("a", "REL", { relToPlace: 3, relSequence: 2 }),
      row("b", "REL", { relToPlace: 3, relSequence: 1 }),
      row("c"),
    ]);
    expect(out.placed.map((p) => p.entryId)).toEqual(["c", "a", "b"]);
  });

  it("puts the first-relegated rider lowest in a bunch that is not the last place", () => {
    const field = [1, 2, 3, 4, 5].map((n) => ({ entryId: `r${n}`, place: n }));
    const out = applyRelegations(field, [
      row("r1", "REL", { relToPlace: 3, relSequence: 1 }),
      row("r2", "REL", { relToPlace: 3, relSequence: 2 }),
      row("r3"),
      row("r4"),
      row("r5"),
    ]);
    expect(out.placed.map((p) => p.entryId)).toEqual(["r3", "r4", "r2", "r1", "r5"]);
    expect(out.warnings.map((w) => w.entryIds)).toEqual([["r1"]]);
  });

  it("never lets one relegation undo another (draw in place 1, two RELs to place 2)", () => {
    const dup = [
      { entryId: "m", place: 1 },
      { entryId: "k", place: 1 },
      { entryId: "z", place: 2 },
    ];
    const out = applyRelegations(dup, [
      row("m", "REL", { relToPlace: 2 }),
      row("k", "REL", { relToPlace: 2 }),
      row("z"),
    ]);
    // k was ahead of m (entry id), so k keeps place 2 and m drops to 3.
    expect(out.placed).toEqual([
      { entryId: "z", place: 1 },
      { entryId: "k", place: 2 },
      { entryId: "m", place: 3 },
    ]);
    expect(out.warnings.map((w) => w.code)).toEqual(["rel_place_conflict"]);
  });

  it("gives every relegated rider their own place when targets differ", () => {
    const field = [1, 2, 3, 4, 5].map((n) => ({ entryId: `r${n}`, place: n }));
    const out = applyRelegations(field, [
      row("r1", "REL", { relToPlace: 4 }),
      row("r2", "REL", { relToPlace: 3 }),
      row("r3"),
      row("r4"),
      row("r5"),
    ]);
    expect(out.placed.map((p) => p.entryId)).toEqual(["r3", "r4", "r2", "r1", "r5"]);
    expect(new Set(out.placed.map((p) => p.place)).size).toBe(5);
    expect(out.warnings).toEqual([]);
  });

  it("flattens a draw into a strict order when a rider is relegated out of it", () => {
    const field = [
      { entryId: "a", place: 1 },
      { entryId: "b", place: 1 },
      { entryId: "c", place: 3 },
    ];
    const out = applyRelegations(field, [row("a", "REL", { relToPlace: 3 }), row("b"), row("c")]);
    expect(out.placed).toEqual([
      { entryId: "b", place: 1 },
      { entryId: "c", place: 2 },
      { entryId: "a", place: 3 },
    ]);
  });
});

describe("appendWbcPlaces — branch coverage", () => {
  const placed = [
    { entryId: "a", place: 1 },
    { entryId: "b", place: 2 },
  ];

  it("returns the input when there are no WBC riders", () => {
    expect(appendWbcPlaces(placed, [row("a"), row("b")])).toBe(placed);
  });

  it("places later withdrawals higher and breaks ties by entry id", () => {
    const out = appendWbcPlaces(placed, [
      row("a"),
      row("b"),
      row("w1", "WBC", { wbcSequence: 1 }),
      row("w3", "WBC", { wbcSequence: 2 }),
      row("w2", "WBC", { wbcSequence: 2 }),
    ]);
    expect(out.slice(2)).toEqual([
      { entryId: "w2", place: 3 },
      { entryId: "w3", place: 4 },
      { entryId: "w1", place: 5 },
    ]);
  });

  it("treats a missing wbcSequence as the latest withdrawal", () => {
    const out = appendWbcPlaces(placed, [
      row("w1", "WBC", { wbcSequence: 1 }),
      row("w5", "WBC"),
      row("w4", "WBC"),
    ]);
    expect(out.slice(2).map((r) => r.entryId)).toEqual(["w4", "w5", "w1"]);
  });

  it("starts at place 1 when nobody is placed", () => {
    const out = appendWbcPlaces([], [row("w1", "WBC", { wbcSequence: 1 })]);
    expect(out).toEqual([{ entryId: "w1", place: 1 }]);
  });
});

describe("record helpers — branch coverage", () => {
  const category: ScoringCategory = {
    id: "elite-men",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "Elite",
    gender: "M",
  };
  const rec = (over: Partial<ScoringRecord>): ScoringRecord => ({
    scope: "national",
    province: null,
    gender: "M",
    recordCategory: "Elite",
    discipline: "1500m",
    timeMs: 100_000,
    ...over,
  });
  const run = (
    over: Partial<Parameters<typeof compareWinnerTimeToRecords>[0]> & { records: ScoringRecord[] },
  ) =>
    compareWinnerTimeToRecords({
      timeMs: 100_000,
      entry: row("a"),
      category,
      meetingLevel: "national",
      meetingProvince: null,
      ...over,
    });

  it("checks the 1500 m distance tolerance and combined races", () => {
    expect(isFull1500mDistance(1500)).toBe(true);
    expect(isFull1500mDistance(1501)).toBe(true);
    expect(isFull1500mDistance(1502)).toBe(false);
    expect(isCombinedRace(["a"])).toBe(false);
    expect(isCombinedRace(["a", "b"])).toBe(true);
  });

  it("returns none without a record category", () => {
    expect(run({ category: undefined, records: [rec({})] })).toBe("none");
    expect(run({ category: { ...category, recordCategory: null }, records: [rec({})] })).toBe(
      "none",
    );
  });

  it("returns none when slower, or for other gender / record category", () => {
    expect(run({ timeMs: 100_001, records: [rec({})] })).toBe("none");
    expect(run({ records: [rec({ gender: "W" })] })).toBe("none");
    expect(run({ records: [rec({ recordCategory: "Junior" })] })).toBe("none");
  });

  it("flags national equalled and broken", () => {
    expect(run({ records: [rec({})] })).toBe("national_equalled");
    expect(run({ timeMs: 99_000, records: [rec({})] })).toBe("national_broken");
  });

  it("flags provincial records by meeting province at a provincial meeting", () => {
    const records = [rec({ scope: "provincial", province: "WP" })];
    const base = { records, meetingLevel: "provincial" as const };
    expect(run({ ...base, meetingProvince: "WP" })).toBe("provincial_equalled");
    expect(run({ ...base, meetingProvince: "WP", timeMs: 99_000 })).toBe("provincial_broken");
    expect(run({ ...base, meetingProvince: "GP" })).toBe("none");
    expect(run({ ...base, meetingProvince: null })).toBe("none");
  });

  it("uses the rider province at a national meeting", () => {
    const records = [rec({ scope: "provincial", province: "WP" })];
    expect(run({ records, entry: row("a", null, { province: "WP" }) })).toBe("provincial_equalled");
    expect(run({ records, entry: row("a", null, { province: null }) })).toBe("none");
    expect(run({ records })).toBe("none");
  });

  it("keeps the national flag when national and provincial both match", () => {
    const records = [
      rec({ scope: "provincial", province: "WP", timeMs: 90_000 }),
      rec({ timeMs: 100_000 }),
    ];
    expect(run({ records, entry: row("a", null, { province: "WP" }) })).toBe("national_equalled");
  });

  it("prefers a broken flag over an equalled one of the same scope", () => {
    const nat = [rec({ timeMs: 100_000 }), rec({ timeMs: 105_000 })];
    expect(run({ records: nat })).toBe("national_broken");
    expect(run({ records: [...nat].reverse() })).toBe("national_broken");

    const prov = [
      rec({ scope: "provincial", province: "WP", timeMs: 100_000 }),
      rec({ scope: "provincial", province: "WP", timeMs: 105_000 }),
    ];
    const entry = row("a", null, { province: "WP" });
    expect(run({ records: prov, entry })).toBe("provincial_broken");
    expect(run({ records: [...prov].reverse(), entry })).toBe("provincial_broken");
  });
});
