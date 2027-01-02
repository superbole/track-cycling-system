import {
  CREATE_RACES_BATCH_MAX,
  generateRaceGroupName,
  type CategoryResponse,
  type CreateRaceInput,
  type RaceResponse,
} from "@tcs/shared";
import { nextFreeEventNo } from "./formErrors";

export type BatchDiscipline = "points" | "scratch" | "1500m";
export type BatchUnit = "m" | "km" | "laps";

export type BatchDistance = { value: string; unit: BatchUnit };

/** One editable row of the preview (issue #295). All fields stay strings until saved. */
export type BatchDraft = {
  key: string;
  eventNo: string;
  discipline: BatchDiscipline;
  categoryId: string;
  raceGroup: string;
  distanceValue: string;
  distanceUnit: BatchUnit;
  sprintIntervalLaps: string;
  /** Day of the meeting, or null when not set (#516). */
  day: number | null;
};

/**
 * One separate race for each discipline × category, numbered from the next free
 * event number. Disciplines keep the order given, categories the programme order.
 */
export function generateBatchDrafts(options: {
  disciplines: readonly BatchDiscipline[];
  categoryIds: readonly string[];
  categories: readonly CategoryResponse[];
  existingRaces: readonly RaceResponse[];
  distances: Readonly<Record<BatchDiscipline, BatchDistance>>;
  sprintIntervalLaps: string;
  day: number | null;
}): BatchDraft[] {
  const chosen = options.categories.filter((c) => options.categoryIds.includes(c.id));
  let eventNo = nextFreeEventNo(options.existingRaces);
  const drafts: BatchDraft[] = [];
  for (const discipline of options.disciplines) {
    for (const category of chosen) {
      const distance = options.distances[discipline];
      drafts.push({
        key: `${discipline}:${category.id}`,
        eventNo: String(eventNo),
        discipline,
        categoryId: category.id,
        raceGroup: generateRaceGroupName([category.name]),
        distanceValue: distance.value,
        distanceUnit: distance.unit,
        sprintIntervalLaps: discipline === "points" ? options.sprintIntervalLaps : "",
        day: options.day,
      });
      eventNo += 1;
    }
  }
  return drafts;
}

export type BatchDraftErrors = Record<string, string>;

/** Validate the preview; keys are `<draft.key>` → first problem for that row. */
export function validateBatchDrafts(
  drafts: readonly BatchDraft[],
  existingRaces: readonly RaceResponse[],
): BatchDraftErrors {
  const errors: BatchDraftErrors = {};
  if (drafts.length > CREATE_RACES_BATCH_MAX) {
    errors._batch = `A batch can hold at most ${CREATE_RACES_BATCH_MAX} races.`;
  }
  const taken = new Set(existingRaces.map((race) => race.eventNo));
  const seen = new Set<number>();
  for (const draft of drafts) {
    const eventNo = Number(draft.eventNo);
    const distance = Number(draft.distanceValue);
    if (!Number.isInteger(eventNo) || eventNo <= 0) {
      errors[draft.key] = "Event number must be a positive integer.";
    } else if (taken.has(eventNo) || seen.has(eventNo)) {
      errors[draft.key] = `Event number ${eventNo} is already used.`;
    } else if (!draft.raceGroup.trim()) {
      errors[draft.key] = "Group name is required.";
    } else if (!draft.distanceValue.trim() || !Number.isFinite(distance) || distance <= 0) {
      errors[draft.key] = "Distance must be a positive number.";
    } else if (draft.sprintIntervalLaps.trim()) {
      const sprint = Number(draft.sprintIntervalLaps);
      if (!Number.isInteger(sprint) || sprint <= 0) {
        errors[draft.key] = "Sprint interval must be a positive whole number of laps.";
      }
    }
    if (Number.isInteger(eventNo)) {
      seen.add(eventNo);
    }
  }
  return errors;
}

export function draftToInput(draft: BatchDraft): CreateRaceInput {
  const sprint =
    draft.discipline === "points" && draft.sprintIntervalLaps.trim()
      ? Number(draft.sprintIntervalLaps)
      : null;
  return {
    eventNo: Number(draft.eventNo),
    discipline: draft.discipline,
    raceGroup: draft.raceGroup.trim(),
    categories: [draft.categoryId],
    distanceValue: Number(draft.distanceValue),
    distanceUnit: draft.distanceUnit,
    sprintIntervalLaps: sprint,
    day: draft.day,
  };
}
