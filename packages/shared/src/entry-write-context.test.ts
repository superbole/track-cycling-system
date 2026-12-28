import { describe, expect, it } from "vitest";
import {
  entryRacingStarted,
  entryStartListClosed,
  raceAppliesToEntry,
} from "./entry-write-context.js";

const elitePointsOpen = {
  status: "start_list" as const,
  discipline: "points" as const,
  categories: ["elite-men"],
  startListClosedAt: null,
};

describe("entry write race context", () => {
  it("ignores cancelled races", () => {
    expect(
      raceAppliesToEntry(
        { ...elitePointsOpen, status: "cancelled" },
        "elite-men",
        ["points"],
      ),
    ).toBe(false);
  });

  it("requires category and discipline on the entry", () => {
    expect(raceAppliesToEntry(elitePointsOpen, "elite-men", ["points"])).toBe(true);
    expect(raceAppliesToEntry(elitePointsOpen, "junior-men", ["points"])).toBe(false);
    expect(raceAppliesToEntry(elitePointsOpen, "elite-men", ["scratch"])).toBe(false);
  });

  it("detects closed start lists and racing only on relevant races", () => {
    const races = [
      elitePointsOpen,
      {
        ...elitePointsOpen,
        discipline: "scratch" as const,
        startListClosedAt: "2026-12-01T10:00:00.000Z",
      },
      {
        ...elitePointsOpen,
        categories: ["junior-men"],
        status: "racing" as const,
      },
    ];
    expect(entryStartListClosed(races, "elite-men", ["points"])).toBe(false);
    expect(entryStartListClosed(races, "elite-men", ["scratch"])).toBe(true);
    expect(entryRacingStarted(races, "elite-men", ["points"])).toBe(false);
    expect(entryRacingStarted(races, "junior-men", ["points"])).toBe(true);
  });
});