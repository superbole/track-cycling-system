import { describe, expect, it } from "vitest";
import {
  UpdateBrandingInputSchema,
  checkBrandContrast,
  contrastRatio,
  pickTextColour,
} from "./branding.js";

describe("brand contrast (WCAG AA)", () => {
  it("picks black on light and white on dark", () => {
    expect(pickTextColour("#ffff00")).toBe("#000000");
    expect(pickTextColour("#0b3d2e")).toBe("#ffffff");
  });

  it("auto-picked text reaches 4.5:1 on a spread of mid-tone colours", () => {
    for (let v = 0; v <= 255; v += 5) {
      for (const hex of [
        `#${v.toString(16).padStart(2, "0")}8040`,
        `#80${v.toString(16).padStart(2, "0")}c0`,
      ]) {
        expect(contrastRatio(hex, pickTextColour(hex)), hex).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("accepts a distinct pair and returns text colours", () => {
    const r = checkBrandContrast("#0b3d2e", "#ffd400");
    expect(r).toEqual({ ok: true, primaryText: "#ffffff", accentText: "#000000" });
  });

  it("rejects an accent too close to the primary", () => {
    const r = checkBrandContrast("#0b3d2e", "#0d4030");
    expect(r.ok).toBe(false);
  });

  it("validates colour format", () => {
    const bad = UpdateBrandingInputSchema.safeParse({
      eventName: "x",
      primaryColour: "red; background:url(x)",
      accentColour: null,
    });
    expect(bad.success).toBe(false);
  });
});
