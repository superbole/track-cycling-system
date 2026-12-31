import { describe, expect, it } from "vitest";
import { PutFinishOrderInputSchema, PutWinnerTimeInputSchema } from "./finish-order.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("PutFinishOrderInputSchema", () => {
  it("accepts a draw numbered 1, 2, 2, 4 (SPEC.md 8.6 example 4)", () => {
    const parsed = PutFinishOrderInputSchema.safeParse({
      entries: [
        { entryId: id(1), position: 1 },
        { entryId: id(2), position: 2 },
        { entryId: id(3), position: 2 },
        { entryId: id(4), position: 4 },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects a draw that does not skip the shared place", () => {
    const parsed = PutFinishOrderInputSchema.safeParse({
      entries: [
        { entryId: id(1), position: 1 },
        { entryId: id(2), position: 2 },
        { entryId: id(3), position: 2 },
        { entryId: id(4), position: 3 },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects gaps and duplicate riders; accepts only the top 3", () => {
    expect(
      PutFinishOrderInputSchema.safeParse({ entries: [{ entryId: id(1), position: 2 }] }).success,
    ).toBe(false);
    expect(
      PutFinishOrderInputSchema.safeParse({
        entries: [
          { entryId: id(1), position: 1 },
          { entryId: id(1), position: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(
      PutFinishOrderInputSchema.safeParse({
        entries: [1, 2, 3].map((n) => ({ entryId: id(n), position: n })),
      }).success,
    ).toBe(true);
  });
});

describe("PutWinnerTimeInputSchema", () => {
  it("takes integer milliseconds and null to clear", () => {
    expect(PutWinnerTimeInputSchema.safeParse({ overallMs: 109800 }).success).toBe(true);
    expect(PutWinnerTimeInputSchema.safeParse({ overallMs: null }).success).toBe(true);
    expect(PutWinnerTimeInputSchema.safeParse({ overallMs: 109.8 }).success).toBe(false);
    expect(PutWinnerTimeInputSchema.safeParse({ overallMs: 0 }).success).toBe(false);
  });

  it("rejects duplicate category winners", () => {
    expect(
      PutWinnerTimeInputSchema.safeParse({
        overallMs: 1000,
        categoryWinners: [
          { categoryId: "elite-men", timeMs: 1000 },
          { categoryId: "elite-men", timeMs: 1100 },
        ],
      }).success,
    ).toBe(false);
  });
});
