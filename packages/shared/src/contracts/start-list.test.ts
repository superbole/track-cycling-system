import { describe, expect, it } from "vitest";
import {
  PutStartListInputSchema,
  StartListResponseSchema,
  UpdateStartListRiderStatusInputSchema,
  isStartListClosed,
} from "./start-list.js";

describe("start-list contracts", () => {
  it("detects closed start list", () => {
    expect(isStartListClosed(null)).toBe(false);
    expect(isStartListClosed("2026-01-01T00:00:00.000Z")).toBe(true);
  });

  it("rejects duplicate start positions", () => {
    const parsed = PutStartListInputSchema.safeParse({
      entries: [
        { entryId: "00000000-0000-4000-8000-000000000001", startPosition: 1 },
        { entryId: "00000000-0000-4000-8000-000000000002", startPosition: 1 },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it("allows REL without relToPlace when the server merges the existing row", () => {
    const parsed = UpdateStartListRiderStatusInputSchema.safeParse({ status: "REL" });
    expect(parsed.success).toBe(true);
  });

  it("parses an empty start list response", () => {
    expect(() =>
      StartListResponseSchema.parse({
        raceId: "00000000-0000-4000-8000-0000000000aa",
        startListClosedAt: null,
        eligibleEntryCount: 0,
        entries: [],
      }),
    ).not.toThrow();
  });
});
