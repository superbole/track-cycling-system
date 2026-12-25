import { describe, expect, it } from "vitest";
import {
  AuthMeResponseSchema,
  CreateMeetingInputSchema,
  CreateOfficialInputSchema,
  QrLoginRequestSchema,
} from "./auth.js";

describe("QrLoginRequestSchema", () => {
  it("accepts a token and optional device label", () => {
    expect(QrLoginRequestSchema.parse({ token: "abc.def.ghi" })).toEqual({
      token: "abc.def.ghi",
    });
    expect(
      QrLoginRequestSchema.parse({ token: "t", deviceLabel: "Android, Chrome" }),
    ).toEqual({
      token: "t",
      deviceLabel: "Android, Chrome",
    });
  });

  it("rejects empty tokens", () => {
    expect(QrLoginRequestSchema.safeParse({ token: "" }).success).toBe(false);
  });
});

describe("AuthMeResponseSchema", () => {
  it("accepts official and system admin shapes", () => {
    expect(
      AuthMeResponseSchema.parse({
        kind: "official",
        sessionId: "s1",
        meetingId: "m1",
        officialId: "o1",
        tokenId: "t1",
        name: "Official One",
        roles: ["judge", "pc"],
        tokenRoles: ["judge"],
      }).kind,
    ).toBe("official");

    expect(
      AuthMeResponseSchema.parse({
        kind: "system_admin",
        sessionId: "s2",
        roles: ["system_admin"],
      }).kind,
    ).toBe("system_admin");
  });
});

describe("create meeting/official schemas", () => {
  it("validates meeting and official inputs", () => {
    const meeting = CreateMeetingInputSchema.parse({
      name: "Pilot Meeting",
      startDate: "2026-12-25",
      endDate: "2026-12-26",
      venue: "Synthetic Velodrome",
      trackLengthM: 250,
      level: "national",
    });
    expect(meeting.province).toBeUndefined();

    const official = CreateOfficialInputSchema.parse({
      meetingId: "11111111-1111-4111-8111-111111111111",
      personName: "Official One",
      roles: ["race_secretary", "judge"],
    });
    expect(official.roles).toEqual(["race_secretary", "judge"]);
  });
});
