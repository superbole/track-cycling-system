import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiErrorResponseSchema, apiErrorResponse, formatZodError } from "./common.js";

describe("ApiErrorResponseSchema", () => {
  it("accepts the SPEC.md 6.1 error envelope", () => {
    expect(
      ApiErrorResponseSchema.parse({
        error: { code: "bad_request", message: "body: Required" },
      }),
    ).toEqual({
      error: { code: "bad_request", message: "body: Required" },
    });
  });

  it("rejects missing code or message", () => {
    expect(ApiErrorResponseSchema.safeParse({ error: { code: "x" } }).success).toBe(false);
    expect(ApiErrorResponseSchema.safeParse({ error: { message: "y" } }).success).toBe(false);
  });
});

describe("formatZodError", () => {
  it("formats the first issue with a dotted path", () => {
    const result = z.object({ token: z.string().min(1) }).safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(formatZodError(result.error)).toMatch(/^token:/);
    }
  });

  it("falls back when there are no issues", () => {
    expect(formatZodError({ issues: [] }, "query")).toBe("query: Invalid input");
  });
});

describe("apiErrorResponse", () => {
  it("returns a parsed envelope", () => {
    expect(apiErrorResponse("unauthorized", "Authentication required")).toEqual({
      error: { code: "unauthorized", message: "Authentication required" },
    });
  });
});
