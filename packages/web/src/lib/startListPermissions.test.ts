import { describe, expect, it } from "vitest";
import {
  canChangeRiderStatus,
  canCloseOrOpenStartList,
  canEditStartListRows,
  canSetRiderStatus,
} from "./startListPermissions.js";

describe("startListPermissions", () => {
  it("restricts DNS to Judge Referee before start and PC later", () => {
    expect(canSetRiderStatus(["race_secretary"], "DNS", "scheduled")).toBe(false);
    expect(canSetRiderStatus(["judge"], "DNS", "scheduled")).toBe(false);
    expect(canSetRiderStatus(["judge_referee"], "DNS", "start_list")).toBe(true);
    expect(canSetRiderStatus(["pc"], "DNS", "racing")).toBe(true);
  });

  it("lets Race Secretary set WD before the start", () => {
    expect(canSetRiderStatus(["race_secretary"], "WD", "scheduled")).toBe(true);
    expect(canChangeRiderStatus(["race_secretary"], "WD", null, "racing")).toBe(false);
    expect(canSetRiderStatus(["pc"], "WD", "racing")).toBe(true);
  });

  it("requires clear permission when replacing one rider status with another", () => {
    expect(canChangeRiderStatus(["race_secretary"], "DNS", "WD", "scheduled")).toBe(false);
    expect(canChangeRiderStatus(["judge_referee"], "WD", "DNS", "scheduled")).toBe(false);
    expect(canChangeRiderStatus(["pc"], "DNS", "WD", "scheduled")).toBe(true);
    expect(canChangeRiderStatus(["pc"], "WD", "DNQ", "start_list")).toBe(true);
    expect(
      canChangeRiderStatus(["race_secretary", "judge_referee"], "DNS", "WD", "scheduled"),
    ).toBe(true);
    expect(canChangeRiderStatus(["race_secretary"], null, "WD", "scheduled")).toBe(true);
    expect(canChangeRiderStatus(["judge_referee"], "DNS", null, "scheduled")).toBe(true);
  });

  it("blocks Race Secretary close/open while racing", () => {
    expect(canCloseOrOpenStartList(["race_secretary"], "racing")).toBe(false);
    expect(canCloseOrOpenStartList(["pc"], "racing")).toBe(true);
    expect(canCloseOrOpenStartList(["race_secretary"], "start_list")).toBe(true);
  });

  it("blocks row edits when closed or racing without PC", () => {
    expect(canEditStartListRows(["race_secretary"], "2026-01-01T00:00:00.000Z", "scheduled")).toBe(
      false,
    );
    expect(canEditStartListRows(["race_secretary"], null, "racing")).toBe(false);
    expect(canEditStartListRows(["pc"], null, "racing")).toBe(true);
  });
});
