import { describe, expect, it } from "vitest";
import {
  entryProgrammeLocked,
  entryProgrammeLockedAny,
  entryRacingStarted,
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
      raceAppliesToEntry({ ...elitePointsOpen, status: "cancelled" }, "elite-men", ["points"]),
    ).toBe(false);
  });

  it("requires category and discipline on the entry", () => {
    expect(raceAppliesToEntry(elitePointsOpen, "elite-men", ["points"])).toBe(true);
    expect(raceAppliesToEntry(elitePointsOpen, "junior-men", ["points"])).toBe(false);
    expect(raceAppliesToEntry(elitePointsOpen, "elite-men", ["scratch"])).toBe(false);
  });

  it("treats closed start lists and racing as programme-locked for add/scratch", () => {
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
    expect(entryProgrammeLocked(races, { categoryId: "elite-men", events: ["points"] })).toBe(
      false,
    );
    expect(entryProgrammeLocked(races, { categoryId: "elite-men", events: ["scratch"] })).toBe(
      true,
    );
    expect(entryRacingStarted(races, "elite-men", ["points"])).toBe(false);
    expect(entryRacingStarted(races, "junior-men", ["points"])).toBe(true);
  });

  it("uses the union of snapshots for bypass resistance", () => {
    const races = [
      {
        ...elitePointsOpen,
        startListClosedAt: "2026-12-01T10:00:00.000Z",
      },
    ];
    const current = { categoryId: "elite-men", events: ["points"] as const };
    const next = { categoryId: "elite-men", events: ["scratch"] as const };
    expect(entryProgrammeLocked(races, next)).toBe(false);
    expect(entryProgrammeLockedAny(races, [current, next])).toBe(true);
  });
});
