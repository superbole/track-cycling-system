import { describe, expect, it } from "vitest";
import {
  CreateRaceInputSchema,
  CreateRacesBatchInputSchema,
  RaceResponseSchema,
  UpdateRaceStatusInputSchema,
} from "./races.js";

describe("race contracts", () => {
  it("parses a race response", () => {
    expect(
      RaceResponseSchema.parse({
        id: "00000000-0000-4000-8000-000000000001",
        meetingId: "00000000-0000-4000-8000-000000000002",
        eventNo: 12,
        day: null,
        discipline: "points",
        round: "Final",
        raceGroup: "Elite Men",
        categories: ["elite-men"],
        distanceValue: 40,
        distanceUnit: "laps",
        laps: 40,
        riddenDistanceM: 10_000,
        sprintIntervalLaps: 10,
        startTime: null,
        status: "scheduled",
        cancelReason: null,
        startListClosedAt: null,
        version: 0,
      }),
    ).toMatchObject({ eventNo: 12, laps: 40 });
  });

  it("requires cancelReason for cancelled status", () => {
    expect(UpdateRaceStatusInputSchema.safeParse({ status: "cancelled" }).success).toBe(false);
    expect(
      UpdateRaceStatusInputSchema.safeParse({
        status: "cancelled",
        cancelReason: "Insufficient entries",
      }).success,
    ).toBe(true);
  });

  it("rejects sprint interval on scratch", () => {
    expect(
      CreateRaceInputSchema.safeParse({
        eventNo: 1,
        discipline: "scratch",
        raceGroup: "Test",
        categories: ["elite-men"],
        distanceValue: 15,
        distanceUnit: "km",
        sprintIntervalLaps: 10,
      }).success,
    ).toBe(false);
  });
});

describe("CreateRacesBatchInputSchema", () => {
  const race = {
    eventNo: 1,
    discipline: "scratch",
    raceGroup: "Elite Men",
    categories: ["elite-men"],
    distanceValue: 10,
    distanceUnit: "km",
  };

  it("accepts several races and rejects empty or duplicate event numbers", () => {
    expect(
      CreateRacesBatchInputSchema.safeParse({ races: [race, { ...race, eventNo: 2 }] }).success,
    ).toBe(true);
    expect(CreateRacesBatchInputSchema.safeParse({ races: [] }).success).toBe(false);
    expect(CreateRacesBatchInputSchema.safeParse({ races: [race, race] }).success).toBe(false);
  });
});
