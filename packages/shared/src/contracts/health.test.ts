import { describe, expect, it } from "vitest";
import { APP_VERSION } from "../version.js";
import { HealthResponseSchema } from "./health.js";

describe("HealthResponseSchema", () => {
  it("accepts a valid health payload", () => {
    const payload = {
      status: "ok" as const,
      version: APP_VERSION,
      uptime: 12.5,
    };

    expect(HealthResponseSchema.parse(payload)).toEqual(payload);
  });

  it("rejects an invalid status", () => {
    const result = HealthResponseSchema.safeParse({
      status: "down",
      version: APP_VERSION,
      uptime: 1,
    });

    expect(result.success).toBe(false);
  });

  it("rejects a negative uptime", () => {
    const result = HealthResponseSchema.safeParse({
      status: "ok",
      version: APP_VERSION,
      uptime: -1,
    });

    expect(result.success).toBe(false);
  });
});
