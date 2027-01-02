import { CANONICAL_CATEGORIES, type RaceStatus } from "@tcs/shared";

/** Display-only labels. Stored values and API contracts are unchanged. */
const DISCIPLINE_LABELS: Record<string, string> = {
  points: "Points Race",
  scratch: "Scratch Race",
  "1500m": "1500",
};

const SCOPE_LABELS: Record<string, string> = {
  national: "National",
  provincial: "Provincial",
};

const GENDER_LABELS: Record<string, string> = { M: "Men", W: "Women" };

const RACE_STATUS_LABELS: Record<RaceStatus, string> = {
  scheduled: "Scheduled",
  start_list: "Start list",
  racing: "Racing",
  provisional: "Provisional",
  official: "Official",
  cancelled: "Cancelled",
  corrected: "Corrected",
};

export function disciplineLabel(discipline: string): string {
  return DISCIPLINE_LABELS[discipline] ?? discipline;
}

export function disciplinesLabel(disciplines: readonly string[]): string {
  return disciplines.map(disciplineLabel).join(", ");
}

/** Record scope or meeting level (national / provincial). */
export function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] ?? scope;
}

export function genderLabel(gender: string): string {
  return GENDER_LABELS[gender] ?? gender;
}

export function raceStatusLabel(status: RaceStatus): string {
  return RACE_STATUS_LABELS[status] ?? status;
}

/** Display name for a category id; an unknown id stays readable as the id itself. */
export function categoryDisplayName(categoryId: string): string {
  return CANONICAL_CATEGORIES.find((category) => category.id === categoryId)?.name ?? categoryId;
}
