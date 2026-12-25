import { describe, expect, it } from "vitest";
import { AuditListQuerySchema, UtcIsoTimestampSchema } from "./audit.js";

describe("UtcIsoTimestampSchema", () => {
  it("accepts UTC ISO-8601 timestamps", () => {
    expect(UtcIsoTimestampSchema.parse("2026-12-25T10:00:00.000Z")).toBe(
      "2026-12-25T10:00:00.000Z",
    );
    expect(UtcIsoTimestampSchema.parse("2026-12-25T10:00:00Z")).toBe("2026-12-25T10:00:00Z");
  });

  it("rejects date-only and non-UTC values", () => {
    expect(UtcIsoTimestampSchema.safeParse("2026-12-25").success).toBe(false);
    expect(UtcIsoTimestampSchema.safeParse("2026-12-25T10:00:00+02:00").success).toBe(false);
    expect(UtcIsoTimestampSchema.safeParse("not-a-date").success).toBe(false);
  });
});

describe("AuditListQuerySchema", () => {
  it("parses valid filter fields", () => {
    const parsed = AuditListQuerySchema.parse({
      action: "meeting.create",
      limit: "10",
      offset: "0",
      from: "2026-12-25T09:00:00.000Z",
      to: "2026-12-25T11:00:00.000Z",
    });
    expect(parsed).toEqual({
      action: "meeting.create",
      limit: 10,
      offset: 0,
      from: "2026-12-25T09:00:00.000Z",
      to: "2026-12-25T11:00:00.000Z",
    });
  });

  it("rejects malformed limit, offset, from and to", () => {
    expect(AuditListQuerySchema.safeParse({ limit: "abc" }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ limit: "0" }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ limit: "501" }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ offset: "-1" }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ from: "2026-12-25" }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ to: "2026-12-25T10:00:00+02:00" }).success).toBe(
      false,
    );
  });
});
