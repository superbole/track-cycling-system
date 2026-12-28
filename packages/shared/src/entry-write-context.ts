import type { EntryDiscipline } from "./contracts/entries.js";
import type { RaceStatus } from "./contracts/races.js";

/** Race statuses that count as racing having started for entry category locks (SPEC.md 4.7). */
export const ENTRY_RACING_STARTED_STATUSES = [
  "racing",
  "provisional",
  "official",
  "corrected",
] as const satisfies readonly RaceStatus[];

export type EntryWriteRace = {
  status: RaceStatus;
  discipline: EntryDiscipline;
  categories: readonly string[];
  startListClosedAt: string | null;
};

export function raceCountsForEntryLocks(status: RaceStatus): boolean {
  return status !== "cancelled";
}

/** Same eligibility rule as start-list seeding (SPEC.md workflow + start-list store). */
export function raceAppliesToEntry(
  race: Pick<EntryWriteRace, "discipline" | "categories" | "status">,
  categoryId: string,
  events: readonly EntryDiscipline[],
): boolean {
  if (!raceCountsForEntryLocks(race.status)) {
    return false;
  }
  if (!race.categories.includes(categoryId)) {
    return false;
  }
  return events.includes(race.discipline);
}

export function entryRelevantRaces<T extends EntryWriteRace>(
  races: readonly T[],
  categoryId: string,
  events: readonly EntryDiscipline[],
): T[] {
  return races.filter((race) => raceAppliesToEntry(race, categoryId, events));
}

export function entryStartListClosed(
  races: readonly EntryWriteRace[],
  categoryId: string,
  events: readonly EntryDiscipline[],
): boolean {
  return entryRelevantRaces(races, categoryId, events).some(
    (race) => race.startListClosedAt != null,
  );
}

export function entryRacingStarted(
  races: readonly EntryWriteRace[],
  categoryId: string,
  events: readonly EntryDiscipline[],
): boolean {
  return entryRelevantRaces(races, categoryId, events).some((race) =>
    (ENTRY_RACING_STARTED_STATUSES as readonly RaceStatus[]).includes(race.status),
  );
}
