import { describe, expect, it } from "vitest";
import {
  IdempotencyKeySchema,
  MeetingVersionConflictResponseSchema,
  UpdateMeetingInputSchema,
  versionConflictResponse,
} from "./safe-write.js";

describe("UpdateMeetingInputSchema", () => {
  it("accepts partial meeting fields and an optional version", () => {
    expect(UpdateMeetingInputSchema.parse({ name: "Pilot Meeting" })).toEqual({
      name: "Pilot Meeting",
    });
    expect(UpdateMeetingInputSchema.parse({ version: 2, venue: "Track A" })).toEqual({
      version: 2,
      venue: "Track A",
    });
  });

  it("rejects a negative version", () => {
    expect(UpdateMeetingInputSchema.safeParse({ version: -1 }).success).toBe(false);
  });
});

describe("IdempotencyKeySchema", () => {
  it("accepts a short printable key", () => {
    expect(IdempotencyKeySchema.parse("save-1")).toBe("save-1");
  });

  it("rejects empty, oversized, or spaced keys", () => {
    expect(IdempotencyKeySchema.safeParse("").success).toBe(false);
    expect(IdempotencyKeySchema.safeParse("a".repeat(129)).success).toBe(false);
    expect(IdempotencyKeySchema.safeParse("has space").success).toBe(false);
  });
});

describe("versionConflictResponse", () => {
  it("builds a 409 body with the current meeting copy", () => {
    const body = versionConflictResponse("This was changed; reload and check", {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Pilot Meeting",
      startDate: "2026-12-25",
      endDate: "2026-12-26",
      venue: "Synthetic Velodrome",
      trackLengthM: 250,
      level: "national",
      province: null,
      publishedAt: null,
      closedAt: null,
      startListUseRailSides: false,
      version: 3,
    });
    expect(MeetingVersionConflictResponseSchema.parse(body).current.version).toBe(3);
    expect(body.error.code).toBe("version_conflict");
  });
});
