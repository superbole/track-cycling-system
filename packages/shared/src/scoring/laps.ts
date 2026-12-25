import type { DistanceUnit } from "./types.js";

/**
 * Default Points Race sprint interval from track length (SPEC.md 4.1).
 * - under 333 m → every 10 laps
 * - 333–334 m (nominal 333.33) → every 8 laps
 * - longer → every 5 laps
 */
export function defaultSprintIntervalLaps(trackLengthM: number): number {
  if (trackLengthM < 333) return 10;
  if (trackLengthM <= 334) return 8;
  return 5;
}

/**
 * Laps from distance and track length (SPEC.md 4.1).
 * Metres/km are rounded to the nearest whole lap.
 */
export function computeLaps(
  distanceValue: number,
  distanceUnit: DistanceUnit,
  trackLengthM: number,
): number {
  if (distanceUnit === "laps") {
    return Math.round(distanceValue);
  }
  const metres = distanceUnit === "km" ? distanceValue * 1000 : distanceValue;
  return Math.round(metres / trackLengthM);
}

/**
 * Sprint lap numbers counting back from the finish by `interval`
 * (SPEC.md 4.1). Last sprint is always the final lap.
 * Example: 40 laps, interval 10 → [10, 20, 30, 40].
 * Example: 22 laps, interval 5 → [2, 7, 12, 17, 22].
 */
export function sprintLapNumbers(totalLaps: number, interval: number): number[] {
  if (totalLaps <= 0 || interval <= 0) return [];
  const laps: number[] = [];
  for (let lap = totalLaps; lap > 0; lap -= interval) {
    laps.unshift(lap);
  }
  return laps;
}

/** Resolve the interval for a race: explicit override or track default. */
export function resolveSprintInterval(
  trackLengthM: number,
  sprintIntervalLaps: number | null,
): number {
  return sprintIntervalLaps ?? defaultSprintIntervalLaps(trackLengthM);
}
