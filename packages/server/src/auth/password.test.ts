import { describe, expect, it } from "vitest";
import { adminPasswordsEqual, createAdminPasswordVerifier } from "./password.js";

describe("admin password verifier", () => {
  it("accepts the configured password and rejects others", async () => {
    expect(await adminPasswordsEqual("correct", "correct")).toBe(true);
    expect(await adminPasswordsEqual("wrong", "correct")).toBe(false);
  });

  it("reuses the same salt between attempts", async () => {
    const verify = createAdminPasswordVerifier("secret");
    expect(await verify("secret")).toBe(true);
    expect(await verify("nope")).toBe(false);
  });
});
