import { describe, expect, it } from "vitest";
import { canViewCsaId } from "./privacy.js";

describe("canViewCsaId", () => {
  it("hides CSA ID from live-screen-only sessions", () => {
    expect(canViewCsaId(["live_screen"])).toBe(false);
  });

  it("allows official roles and System Admin", () => {
    expect(canViewCsaId(["race_secretary"])).toBe(true);
    expect(canViewCsaId(["system_admin"])).toBe(true);
    expect(canViewCsaId(["live_screen", "judge"])).toBe(true);
  });
});
