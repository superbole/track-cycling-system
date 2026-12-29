import { describe, expect, it } from "vitest";
import { statusPermissionFor } from "./status-permission.js";

describe("statusPermissionFor", () => {
  it("maps each race status to the SPEC permission key", () => {
    expect(statusPermissionFor("scheduled")).toBe("move_race_scheduled_start_list");
    expect(statusPermissionFor("start_list")).toBe("move_race_scheduled_start_list");
    expect(statusPermissionFor("racing")).toBe("move_race_to_racing_or_provisional");
    expect(statusPermissionFor("provisional")).toBe("move_race_to_racing_or_provisional");
    expect(statusPermissionFor("cancelled")).toBe("cancel_race");
  });
});
