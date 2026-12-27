import { computeLaps } from "../scoring/index.js";
import type { DistanceUnit } from "../scoring/types.js";

export type DistanceFields = {
  distanceValue: number;
  distanceUnit: DistanceUnit;
  laps: number;
  riddenDistanceM: number;
};

/** ridden distance defaults to full laps on the track (SPEC.md 3.2 Race.ridden_distance_m). */
export function riddenDistanceFromLaps(laps: number, trackLengthM: number): number {
  return laps * trackLengthM;
}

export function resolveDistanceFields(
  distanceValue: number,
  distanceUnit: DistanceUnit,
  trackLengthM: number,
  riddenDistanceM?: number,
): DistanceFields {
  const laps = computeLaps(distanceValue, distanceUnit, trackLengthM);
  return {
    distanceValue,
    distanceUnit,
    laps,
    riddenDistanceM: riddenDistanceM ?? riddenDistanceFromLaps(laps, trackLengthM),
  };
}

export type RaceDistanceSource = {
  categories: string[];
  riddenDistanceM: number;
  distanceValue: number;
  distanceUnit: DistanceUnit;
};

/**
 * Combined-group distance hint: shortest ridden distance among existing
 * single-category races in the programme for the selected categories (SPEC.md 4.6).
 * Does not invent category tables; uses this meeting's races only.
 */
export function suggestCombinedDistance(
  races: RaceDistanceSource[],
  categoryIds: string[],
): DistanceFields | null {
  if (categoryIds.length < 2) {
    return null;
  }
  const selected = new Set(categoryIds);
  let best: RaceDistanceSource | null = null;
  for (const race of races) {
    if (race.categories.length !== 1) {
      continue;
    }
    const only = race.categories[0];
    if (!only || !selected.has(only)) {
      continue;
    }
    if (!best || race.riddenDistanceM < best.riddenDistanceM) {
      best = race;
    }
  }
  if (!best) {
    return null;
  }
  return {
    distanceValue: best.distanceValue,
    distanceUnit: best.distanceUnit,
    laps: 0,
    riddenDistanceM: best.riddenDistanceM,
  };
}
