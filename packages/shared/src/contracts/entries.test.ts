import { describe, expect, it } from "vitest";
import { CreateMeetingInputSchema, TrackLengthMSchema } from "./admin.js";
import { CANONICAL_CATEGORIES, isU23CategoryId } from "./categories.js";
import { CreateEntryInputSchema, CsaIdSchema, RaceNumberSchema } from "./entries.js";

describe("TrackLengthMSchema", () => {
  it("accepts the SPEC.md 3.2 track lengths", () => {
    expect(TrackLengthMSchema.parse(250)).toBe(250);
    expect(TrackLengthMSchema.parse(333.33)).toBe(333.33);
    expect(TrackLengthMSchema.parse(457)).toBe(457);
  });

  it("rejects other lengths", () => {
    expect(TrackLengthMSchema.safeParse(200).success).toBe(false);
    expect(TrackLengthMSchema.safeParse(333).success).toBe(false);
  });
});

describe("CreateMeetingInputSchema", () => {
  it("requires national or provincial level and a valid track length", () => {
    const parsed = CreateMeetingInputSchema.parse({
      name: "Pilot Meeting",
      startDate: "2026-12-25",
      endDate: "2026-12-26",
      venue: "Synthetic Velodrome",
      trackLengthM: 250,
      level: "national",
    });
    expect(parsed.level).toBe("national");
    expect(
      CreateMeetingInputSchema.safeParse({
        ...parsed,
        trackLengthM: 400,
      }).success,
    ).toBe(false);
  });
});

describe("CANONICAL_CATEGORIES", () => {
  it("links U23 categories to Elite parents as sub-classifications", () => {
    const u23Men = CANONICAL_CATEGORIES.find((category) => category.id === "u23-men");
    const u23Women = CANONICAL_CATEGORIES.find((category) => category.id === "u23-women");
    expect(u23Men).toMatchObject({
      parentCategoryId: "elite-men",
      isSubClassification: true,
    });
    expect(u23Women).toMatchObject({
      parentCategoryId: "elite-women",
      isSubClassification: true,
    });
    expect(isU23CategoryId("u23-men")).toBe(true);
    expect(isU23CategoryId("elite-men")).toBe(false);
  });
});

describe("CreateEntryInputSchema", () => {
  it("accepts a synthetic day entry", () => {
    expect(
      CreateEntryInputSchema.parse({
        raceNumber: "12",
        firstName: "Alex",
        lastName: "Sample",
        gender: "M",
        categoryId: "elite-men",
        events: ["points", "scratch"],
        csaId: "TEST-0012",
      }),
    ).toMatchObject({ raceNumber: "12", csaId: "TEST-0012" });
  });

  it("rejects a 13-digit national-ID lookalike CSA ID", () => {
    expect(CsaIdSchema.safeParse("1234567890123").success).toBe(false); // pii-allow: not-an-sa-id
    expect(RaceNumberSchema.safeParse("12345").success).toBe(false);
    expect(RaceNumberSchema.parse("007")).toBe("7");
    expect(RaceNumberSchema.parse("0000")).toBe("0");
  });

  it("rejects Open/mixed gender X on create", () => {
    expect(
      CreateEntryInputSchema.safeParse({
        raceNumber: "12",
        firstName: "Alex",
        lastName: "Sample",
        gender: "X",
        categoryId: "elite-men",
        events: ["points"],
      }).success,
    ).toBe(false);
  });
});
