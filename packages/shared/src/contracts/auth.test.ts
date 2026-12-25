import { describe, expect, it } from "vitest";
import {
  AdminLoginRequestSchema,
  AuthMeResponseSchema,
  DemoSwitchRoleRequestSchema,
  QrLoginRequestSchema,
} from "./auth.js";
import { CreateMeetingInputSchema, CreateOfficialInputSchema } from "./admin.js";

describe("QrLoginRequestSchema", () => {
  it("accepts a token and optional device label", () => {
    expect(QrLoginRequestSchema.parse({ token: "abc.def.ghi" })).toEqual({
      token: "abc.def.ghi",
    });
    expect(QrLoginRequestSchema.parse({ token: "t", deviceLabel: "Android, Chrome" })).toEqual({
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
        demoMode: false,
        demoRole: null,
      }).kind,
    ).toBe("system_admin");

    expect(
      AuthMeResponseSchema.parse({
        kind: "system_admin",
        sessionId: "s3",
        roles: ["system_admin"],
        demoMode: true,
        demoRole: "judge",
      }).demoRole,
    ).toBe("judge");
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

describe("admin login and demo schemas", () => {
  it("accepts admin login and demo switch bodies", () => {
    expect(AdminLoginRequestSchema.parse({ password: "secret" })).toEqual({
      password: "secret",
    });
    expect(DemoSwitchRoleRequestSchema.parse({ role: "judge" }).role).toBe("judge");
    expect(DemoSwitchRoleRequestSchema.parse({ role: "system_admin" }).role).toBe("system_admin");
    expect(DemoSwitchRoleRequestSchema.safeParse({ role: "starter" }).success).toBe(false);
  });
});
