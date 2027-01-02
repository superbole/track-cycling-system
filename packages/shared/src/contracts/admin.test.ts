import { describe, expect, it } from "vitest";
import {
  AdminSetupStatusSchema,
  MeetingIdParamsSchema,
  MeetingsListResponseSchema,
  MeetingResponseSchema,
} from "./admin.js";

describe("MeetingIdParamsSchema", () => {
  it("accepts a meeting UUID", () => {
    expect(
      MeetingIdParamsSchema.parse({ meetingId: "11111111-1111-4111-8111-111111111111" }),
    ).toEqual({ meetingId: "11111111-1111-4111-8111-111111111111" });
  });

  it("rejects a non-UUID meeting id", () => {
    expect(MeetingIdParamsSchema.safeParse({ meetingId: "not-a-uuid" }).success).toBe(false);
  });
});

describe("MeetingsListResponseSchema", () => {
  it("accepts an empty and non-empty list", () => {
    expect(MeetingsListResponseSchema.parse({ meetings: [] })).toEqual({ meetings: [] });

    const meeting = MeetingResponseSchema.parse({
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
      version: 1,
    });
    expect(MeetingsListResponseSchema.parse({ meetings: [meeting] }).meetings).toHaveLength(1);
  });
});

describe("AdminSetupStatusSchema", () => {
  it("accepts bootstrap status", () => {
    expect(
      AdminSetupStatusSchema.parse({
        empty: true,
        meetingCount: 0,
        demoMode: false,
        publicUrlConfigured: true,
        restoreInterrupted: false,
      }),
    ).toMatchObject({ empty: true, meetingCount: 0 });
  });
});
