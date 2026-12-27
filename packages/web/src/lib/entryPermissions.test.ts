import { describe, expect, it } from "vitest";
import { canChangeEntryCategory, canViewCsaId } from "./entryPermissions";

describe("entryPermissions", () => {
  it("allows Race Secretary category edits before racing starts", () => {
    expect(canChangeEntryCategory(["race_secretary"], false)).toBe(true);
    expect(canChangeEntryCategory(["race_secretary"], true)).toBe(false);
  });

  it("allows PC category edits after racing starts", () => {
    expect(canChangeEntryCategory(["pc"], true)).toBe(true);
  });

  it("hides CSA ID from live-screen-only roles", () => {
    expect(canViewCsaId(["live_screen"])).toBe(false);
    expect(canViewCsaId(["race_secretary"])).toBe(true);
  });
});
