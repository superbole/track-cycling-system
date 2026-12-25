import type {
  ComputedRaceResult,
  ScoringCategory,
  ScoringIssue,
  ScoringStartListEntry,
} from "./types.js";

export type PlacedRider = {
  entryId: string;
  place: number;
};

/** Statuses that never appear in the result order (SPEC.md 4.2 / 4.5). */
export const EXCLUDED_FROM_ORDER = new Set(["DNS", "WD", "DNQ"]);

/** Statuses listed after placed riders with no place. */
export const AFTER_PLACED_NO_PLACE = new Set(["DNF", "DSQ"]);

export function isOnTrackStatus(status: ScoringStartListEntry["status"]): boolean {
  if (status === null) return true;
  if (status === "REL") return true;
  return false;
}

export function isNonFinishingStatus(status: ScoringStartListEntry["status"]): boolean {
  if (status === null) return false;
  return EXCLUDED_FROM_ORDER.has(status) || AFTER_PLACED_NO_PLACE.has(status);
}

/**
 * Apply REL to the final result only (V1 default #18): move the rider to
 * `relToPlace`, shifting riders between the old and new place.
 *
 * - Missing `relToPlace` ⇒ warning, rider stays put.
 * - `relToPlace` past the last place ⇒ clamp to field size and warn.
 * - Multiple RELs are applied in ascending current-place order (deterministic).
 */
export function applyRelegations(
  placed: PlacedRider[],
  startList: ScoringStartListEntry[],
): { placed: PlacedRider[]; warnings: ScoringIssue[] } {
  const warnings: ScoringIssue[] = [];
  const relEntries = startList.filter((e) => e.status === "REL");
  if (relEntries.length === 0) return { placed, warnings };

  let current = [...placed].sort((a, b) => a.place - b.place);

  for (const entry of relEntries) {
    if (entry.relToPlace === null) {
      warnings.push({
        code: "rel_missing_place",
        message: `REL rider ${entry.entryId} has no rel_to_place; left in current place.`,
        entryIds: [entry.entryId],
      });
    }
  }

  const withTarget = relEntries
    .filter((e) => e.relToPlace !== null)
    .map((e) => ({
      entryId: e.entryId,
      requested: e.relToPlace as number,
    }));

  // Apply in place order so several RELs are deterministic.
  withTarget.sort((a, b) => {
    const pa = current.find((r) => r.entryId === a.entryId)?.place ?? Number.MAX_SAFE_INTEGER;
    const pb = current.find((r) => r.entryId === b.entryId)?.place ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    return a.entryId.localeCompare(b.entryId);
  });

  for (const { entryId, requested } of withTarget) {
    const fromIndex = current.findIndex((r) => r.entryId === entryId);
    if (fromIndex < 0) continue;
    const fromRow = current[fromIndex];
    if (fromRow === undefined) continue;
    const fromPlace = fromRow.place;
    const fieldSize = current.length;
    let relToPlace = requested;
    if (relToPlace < 1) relToPlace = 1;
    if (relToPlace > fieldSize) {
      warnings.push({
        code: "rel_place_clamped",
        message: `REL rider ${entryId}: rel_to_place ${requested} is past the field (${fieldSize}); clamped to ${fieldSize}.`,
        entryIds: [entryId],
      });
      relToPlace = fieldSize;
    }
    if (relToPlace === fromPlace) continue;

    const without = current.filter((r) => r.entryId !== entryId);
    if (relToPlace > fromPlace) {
      // Move down: places from+1..to shift up by one.
      const shifted = without.map((r) => {
        if (r.place > fromPlace && r.place <= relToPlace) {
          return { entryId: r.entryId, place: r.place - 1 };
        }
        return r;
      });
      shifted.push({ entryId, place: relToPlace });
      current = shifted.sort((a, b) => a.place - b.place);
    } else {
      // Move up (unusual): places to..from-1 shift down by one.
      const shifted = without.map((r) => {
        if (r.place >= relToPlace && r.place < fromPlace) {
          return { entryId: r.entryId, place: r.place + 1 };
        }
        return r;
      });
      shifted.push({ entryId, place: relToPlace });
      current = shifted.sort((a, b) => a.place - b.place);
    }
  }
  return { placed: current, warnings };
}

/**
 * Append WBC riders after everyone still on the track.
 * Among WBC, earlier withdrawal (lower sequence) is placed lowest (#18).
 */
export function appendWbcPlaces(
  placed: PlacedRider[],
  startList: ScoringStartListEntry[],
): PlacedRider[] {
  const wbc = startList
    .filter((e) => e.status === "WBC")
    .sort((a, b) => {
      const sa = a.wbcSequence ?? Number.MAX_SAFE_INTEGER;
      const sb = b.wbcSequence ?? Number.MAX_SAFE_INTEGER;
      // Later withdrawal (higher sequence) places higher → sort descending for assignment.
      if (sa !== sb) return sb - sa;
      return a.entryId.localeCompare(b.entryId);
    });
  if (wbc.length === 0) return placed;

  const maxPlace = placed.reduce((m, r) => Math.max(m, r.place), 0);
  const result = [...placed];
  let next = maxPlace + 1;
  for (const entry of wbc) {
    result.push({ entryId: entry.entryId, place: next });
    next += 1;
  }
  return result;
}

/**
 * Category / sub-classification places from overall order (SPEC.md 4.6).
 * U23 riders: category_place among parent+U23; sub_classification_place among U23.
 */
export function assignCategoryPlaces(
  results: ComputedRaceResult[],
  startList: ScoringStartListEntry[],
  categories: ScoringCategory[],
): void {
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const entryById = new Map(startList.map((e) => [e.entryId, e]));

  const placed = results.filter((r) => r.overallPlace !== null);

  const assignCompetitionPlaces = (
    group: ComputedRaceResult[],
    write: (row: ComputedRaceResult, place: number) => void,
  ): void => {
    const sorted = [...group].sort((a, b) => (a.overallPlace ?? 0) - (b.overallPlace ?? 0));
    let i = 0;
    while (i < sorted.length) {
      const row = sorted[i];
      if (row === undefined) break;
      const placeValue = row.overallPlace;
      let j = i + 1;
      while (j < sorted.length) {
        const next = sorted[j];
        if (next === undefined || next.overallPlace !== placeValue) break;
        j += 1;
      }
      const place = i + 1;
      for (let k = i; k < j; k++) {
        const member = sorted[k];
        if (member) write(member, place);
      }
      i = j;
    }
  };

  // category_place per root group (parent + its sub-classifications)
  const rootGroups = new Map<string, ComputedRaceResult[]>();
  for (const row of placed) {
    const entry = entryById.get(row.entryId);
    if (!entry) continue;
    const cat = categoryById.get(entry.categoryId);
    const rootKey =
      cat?.isSubClassification && cat.parentCategoryId
        ? cat.parentCategoryId
        : (cat?.id ?? entry.categoryId);
    const list = rootGroups.get(rootKey) ?? [];
    list.push(row);
    rootGroups.set(rootKey, list);
  }
  for (const group of rootGroups.values()) {
    assignCompetitionPlaces(group, (row, place) => {
      row.categoryPlace = place;
    });
  }

  // sub_classification_place among each sub-classification only
  const subGroups = new Map<string, ComputedRaceResult[]>();
  for (const row of placed) {
    const entry = entryById.get(row.entryId);
    if (!entry) continue;
    const cat = categoryById.get(entry.categoryId);
    if (!cat?.isSubClassification) continue;
    const list = subGroups.get(cat.id) ?? [];
    list.push(row);
    subGroups.set(cat.id, list);
  }
  for (const group of subGroups.values()) {
    assignCompetitionPlaces(group, (row, place) => {
      row.subClassificationPlace = place;
    });
  }
}
