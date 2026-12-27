import { describe, expect, it } from "vitest";
import {
  canChangeRiderStatus,
  canCloseOrOpenStartList,
  canEditStartListRows,
  canSetRiderStatus,
} from "./startListPermissions.js";

describe("startListPermissions", () => {
  it("lets Race Secretary set DNS while the list is closed but the race has not started", () => {
    expect(canSetRiderStatus(["race_secretary"], "DNS", "scheduled")).toBe(true);
    expect(canChangeRiderStatus(["race_secretary"], "DNS", null, "start_list")).toBe(true);
  });

  it("blocks Race Secretary from DNS once the race is racing", () => {
    expect(canSetRiderStatus(["race_secretary"], "DNS", "racing")).toBe(false);
    expect(canChangeRiderStatus(["race_secretary"], "WD", null, "racing")).toBe(false);
    expect(canSetRiderStatus(["pc"], "DNS", "racing")).toBe(true);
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
