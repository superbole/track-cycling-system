import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { validateRequest } from "./validate.js";

describe("validateRequest", () => {
  it("uses the same Zod issue for API code and message when tcsApiCode is set", () => {
    const schema = z.object({
      gender: z.string().superRefine((value, ctx) => {
        if (value === "X") {
          ctx.addIssue({
            code: "custom",
            message: "Gender X is not supported",
            params: { tcsApiCode: "entry_gender_not_supported" },
          });
        }
      }),
    });

    const send = vi.fn();
    const reply = {
      status: vi.fn().mockReturnValue({ send }),
    } as unknown as Parameters<typeof validateRequest>[2];

    const result = validateRequest(schema, { gender: "X" }, reply);
    expect(result.ok).toBe(false);
    expect(send).toHaveBeenCalledWith({
      error: {
        code: "entry_gender_not_supported",
        message: "gender: Gender X is not supported",
      },
    });
  });
});
