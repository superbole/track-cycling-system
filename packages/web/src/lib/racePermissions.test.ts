import { RACE_STATUSES, type Role } from "@tcs/shared";
import { describe, expect, it } from "vitest";
import { canSelectRaceStatusTarget } from "./racePermissions";

const offered = (roles: Role[], current: (typeof RACE_STATUSES)[number], published = true) =>
  RACE_STATUSES.filter((target) => canSelectRaceStatusTarget(roles, current, target, published));

describe("race status dropdown (SPEC.md 4.7, 5.6)", () => {
  it("never offers official or corrected", () => {
    for (const current of RACE_STATUSES) {
      for (const role of ["pc", "judge_referee", "judge", "race_secretary"] as const) {
        const targets = offered([role], current);
        expect(targets).not.toContain("official");
        expect(targets).not.toContain("corrected");
      }
    }
  });

  it("offers nothing on an official or cancelled race, and only provisional to the PC after reopen", () => {
    expect(offered(["pc"], "official")).toEqual([]);
    expect(offered(["pc"], "cancelled")).toEqual([]);
    expect(offered(["pc"], "corrected")).toEqual(["provisional"]);
    expect(offered(["judge_referee"], "corrected")).toEqual([]);
  });

  it("follows the role matrix", () => {
    expect(offered(["judge"], "racing")).toEqual(["provisional"]);
    expect(offered(["race_secretary"], "scheduled")).toEqual(["start_list", "cancelled"]);
    expect(offered(["race_secretary"], "racing")).toEqual([]);
    expect(offered(["pc"], "racing")).toEqual([
      "scheduled",
      "start_list",
      "provisional",
      "cancelled",
    ]);
    expect(offered(["race_director"], "scheduled", false)).toContain("cancelled");
    expect(offered(["race_director"], "scheduled", true)).toEqual([]);
  });
});
