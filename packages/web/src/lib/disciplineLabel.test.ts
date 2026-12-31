import { RACE_STATUSES } from "@tcs/shared";
import { describe, expect, it } from "vitest";
import {
  disciplineLabel,
  disciplinesLabel,
  genderLabel,
  raceStatusLabel,
  scopeLabel,
} from "./disciplineLabel";

describe("display labels", () => {
  it("names disciplines consistently", () => {
    expect(disciplineLabel("points")).toBe("Points Race");
    expect(disciplineLabel("scratch")).toBe("Scratch Race");
    expect(disciplineLabel("1500m")).toBe("1500");
    expect(disciplinesLabel(["points", "1500m"])).toBe("Points Race, 1500");
  });
  it("formats scope, gender and every race status", () => {
    expect(scopeLabel("national")).toBe("National");
    expect(scopeLabel("provincial")).toBe("Provincial");
    expect(genderLabel("M")).toBe("Men");
    expect(genderLabel("W")).toBe("Women");
    expect(raceStatusLabel("start_list")).toBe("Start list");
    for (const s of RACE_STATUSES) expect(raceStatusLabel(s)).not.toContain("_");
  });
});
