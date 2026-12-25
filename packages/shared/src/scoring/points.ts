import type { ScoringFinalLapPosition, ScoringLapEvent, ScoringSprintResult } from "./types.js";

export const INTERMEDIATE_SPRINT_POINTS = [5, 3, 2, 1] as const;
export const FINAL_SPRINT_POINTS = [10, 6, 4, 2] as const;
export const LAP_POINTS = 20;

const sprintPlaceEntryIds = (sprint: ScoringSprintResult): (string | null)[] => [
  sprint.firstEntryId,
  sprint.secondEntryId,
  sprint.thirdEntryId,
  sprint.fourthEntryId,
];

/** Award intermediate sprint points (5/3/2/1). Empty places score nothing. */
export function intermediateSprintPoints(sprints: ScoringSprintResult[]): Map<string, number> {
  const points = new Map<string, number>();
  for (const sprint of sprints) {
    const places = sprintPlaceEntryIds(sprint);
    for (let i = 0; i < INTERMEDIATE_SPRINT_POINTS.length; i++) {
      const entryId = places[i];
      const award = INTERMEDIATE_SPRINT_POINTS[i];
      if (entryId === null || entryId === undefined || award === undefined) {
        continue;
      }
      points.set(entryId, (points.get(entryId) ?? 0) + award);
    }
  }
  return points;
}

/**
 * Final sprint points from the first four of the final-lap order
 * (SPEC.md 4.2). Not entered separately.
 */
export function finalSprintPoints(finalLapOrder: ScoringFinalLapPosition[]): Map<string, number> {
  const points = new Map<string, number>();
  const ordered = [...finalLapOrder].sort((a, b) => a.position - b.position);
  for (let i = 0; i < FINAL_SPRINT_POINTS.length; i++) {
    const row = ordered[i];
    const award = FINAL_SPRINT_POINTS[i];
    if (row === undefined || award === undefined) continue;
    points.set(row.entryId, (points.get(row.entryId) ?? 0) + award);
  }
  return points;
}

/** Net lap points: +20 per gain, −20 per loss. Voided events ignored. */
export function lapPointsByEntry(lapEvents: ScoringLapEvent[]): Map<string, number> {
  const points = new Map<string, number>();
  for (const event of lapEvents) {
    if (event.voided) continue;
    points.set(event.entryId, (points.get(event.entryId) ?? 0) + event.delta * LAP_POINTS);
  }
  return points;
}

export function totalPointsByEntry(
  sprints: ScoringSprintResult[],
  finalLapOrder: ScoringFinalLapPosition[],
  lapEvents: ScoringLapEvent[],
  entryIds: string[],
): Map<string, number> {
  const intermediate = intermediateSprintPoints(sprints);
  const finalSprint = finalSprintPoints(finalLapOrder);
  const laps = lapPointsByEntry(lapEvents);
  const totals = new Map<string, number>();
  for (const entryId of entryIds) {
    totals.set(
      entryId,
      (intermediate.get(entryId) ?? 0) + (finalSprint.get(entryId) ?? 0) + (laps.get(entryId) ?? 0),
    );
  }
  return totals;
}
