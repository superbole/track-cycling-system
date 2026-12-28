import type { EntryDiscipline } from "./contracts/entries.js";
import type { RaceStatus } from "./contracts/races.js";

/** Race statuses that count as racing having started (SPEC.md 4.7). */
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

export type EntryWriteSnapshot = {
  categoryId: string;
  events: readonly EntryDiscipline[];
};

export function raceCountsForEntryLocks(status: RaceStatus): boolean {
  return status !== "cancelled";
}

/** Relevant race is in the add/scratch-after-close phase (SPEC.md 5.6). */
export function raceAddScratchLocked(race: EntryWriteRace): boolean {
  if (!raceCountsForEntryLocks(race.status)) {
    return false;
  }
  return (
    race.startListClosedAt != null ||
    (ENTRY_RACING_STARTED_STATUSES as readonly RaceStatus[]).includes(race.status)
  );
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

export function entryProgrammeLocked(
  races: readonly EntryWriteRace[],
  snapshot: EntryWriteSnapshot,
): boolean {
  return entryRelevantRaces(races, snapshot.categoryId, snapshot.events).some((race) =>
    raceAddScratchLocked(race),
  );
}

/** True when any snapshot would match a programme-locked relevant race. */
export function entryProgrammeLockedAny(
  races: readonly EntryWriteRace[],
  snapshots: readonly EntryWriteSnapshot[],
): boolean {
  return snapshots.some((snapshot) => entryProgrammeLocked(races, snapshot));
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

/** Category or gender edits are PC-only when programme is locked or racing has started. */
export function entryCategoryOrGenderLockedAny(
  races: readonly EntryWriteRace[],
  snapshots: readonly EntryWriteSnapshot[],
): boolean {
  return snapshots.some(
    (snapshot) =>
      entryProgrammeLocked(races, snapshot) ||
      entryRacingStarted(races, snapshot.categoryId, snapshot.events),
  );
}
