import type { EntryDiscipline, RaceResponse } from "@tcs/shared";

export const ALL_ENTRY_DISCIPLINES: readonly EntryDiscipline[] = ["points", "scratch", "1500m"];

export function disciplineLabel(discipline: EntryDiscipline): string {
  return discipline === "1500m" ? "1500 m" : discipline === "points" ? "Points Race" : "Scratch";
}

/** True when the meeting has at least one non-cancelled race (a programme exists). */
export function hasProgramme(races: readonly RaceResponse[]): boolean {
  return races.some((race) => race.status !== "cancelled");
}

/**
 * Disciplines with a non-cancelled race for the category. Without a programme every
 * discipline is returned so entries can still be captured first (SPEC.md eligibility
 * is evaluated later by `entryEligibleForRace`).
 */
export function availableDisciplines(
  races: readonly RaceResponse[],
  categoryId: string,
): EntryDiscipline[] {
  if (!hasProgramme(races)) {
    return [...ALL_ENTRY_DISCIPLINES];
  }
  return ALL_ENTRY_DISCIPLINES.filter((discipline) =>
    races.some(
      (race) =>
        race.status !== "cancelled" &&
        race.discipline === discipline &&
        race.categories.includes(categoryId),
    ),
  );
}

/** Default events for a new rider: Points Race when offered, otherwise the first offered. */
export function defaultEventsForCategory(
  races: readonly RaceResponse[],
  categoryId: string,
): EntryDiscipline[] {
  const available = availableDisciplines(races, categoryId);
  if (available.includes("points")) {
    return ["points"];
  }
  return available[0] ? [available[0]] : [];
}

/** Keep selections that are still offered; fall back to the default when none remain. */
export function eventsAfterCategoryChange(
  races: readonly RaceResponse[],
  categoryId: string,
  current: readonly EntryDiscipline[],
): EntryDiscipline[] {
  const available = availableDisciplines(races, categoryId);
  const kept = current.filter((discipline) => available.includes(discipline));
  return kept.length > 0 ? kept : defaultEventsForCategory(races, categoryId);
}
