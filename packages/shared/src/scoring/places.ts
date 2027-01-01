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
 * Apply REL to the final result only (V1 default #18): each relegated rider
 * ends at `relToPlace` in the final order.
 *
 * - Missing `relToPlace` ⇒ warning, rider stays put.
 * - `relToPlace` past the last place ⇒ clamp to field size and warn.
 * - All relegated riders are lifted out first, then re-inserted from the best
 *   target place to the worst, so one relegation never undoes another.
 * - A relegation targets any place (back of a bunch) or the last place (back
 *   of the race). Two or more riders relegated to the same place (decided
 *   1 Jan 2027, #411): the one relegated first (lowest `relSequence`) finishes
 *   lowest; later relegations sit above it. At the last place the group takes
 *   the last places, first-relegated last. Every rider who does not end on the
 *   place asked for gets a `rel_place_conflict` warning naming the place
 *   actually given. Without `relSequence` the rider who was higher before
 *   relegation (then lower entry id) is treated as relegated later.
 * - When any REL is applied, a draw (shared place) is flattened to a strict
 *   order, ties broken by entry id, so the result never has two riders on one
 *   place. Draws are only possible in Scratch / 1500m, not Points.
 *   Open rules question for the TD: #18.
 */
export function applyRelegations(
  placed: PlacedRider[],
  startList: ScoringStartListEntry[],
): { placed: PlacedRider[]; warnings: ScoringIssue[] } {
  const warnings: ScoringIssue[] = [];
  const relEntries = startList.filter((e) => e.status === "REL");
  if (relEntries.length === 0) return { placed, warnings };

  const byOrder = (a: PlacedRider, b: PlacedRider): number =>
    a.place - b.place || a.entryId.localeCompare(b.entryId);
  const ordered = [...placed].sort(byOrder);
  const placeOf = new Map(ordered.map((r) => [r.entryId, r.place]));

  const moving: { entryId: string; target: number; relSequence: number | null }[] = [];
  const seenRel = new Set<string>();
  for (const entry of relEntries) {
    // A duplicate REL row for the same entry is ignored: first row wins.
    if (seenRel.has(entry.entryId)) continue;
    seenRel.add(entry.entryId);
    if (entry.relToPlace === null) {
      warnings.push({
        code: "rel_missing_place",
        message: `REL rider ${entry.entryId} has no rel_to_place; left in current place.`,
        entryIds: [entry.entryId],
      });
      continue;
    }
    if (!placeOf.has(entry.entryId)) continue;
    moving.push({
      entryId: entry.entryId,
      target: entry.relToPlace,
      relSequence: entry.relSequence ?? null,
    });
  }
  if (moving.length === 0) return { placed, warnings };

  const movingIds = new Set(moving.map((m) => m.entryId));
  const sequence = ordered.filter((r) => !movingIds.has(r.entryId)).map((r) => r.entryId);
  const fieldSize = ordered.length;

  for (const m of moving) {
    let target = Math.max(1, m.target);
    if (target > fieldSize) {
      warnings.push({
        code: "rel_place_clamped",
        message: `REL rider ${m.entryId}: rel_to_place ${m.target} is past the field (${fieldSize}); clamped to ${fieldSize}.`,
        entryIds: [m.entryId],
      });
      target = fieldSize;
    }
    m.target = target;
  }

  moving.sort(
    (a, b) =>
      a.target - b.target ||
      // Later relegation is inserted first, so it keeps the higher place.
      (b.relSequence ?? -1) - (a.relSequence ?? -1) ||
      (placeOf.get(a.entryId) ?? 0) - (placeOf.get(b.entryId) ?? 0) ||
      a.entryId.localeCompare(b.entryId),
  );

  const taken = new Set<number>();
  const targetCount = new Map<number, number>();
  for (const m of moving) targetCount.set(m.target, (targetCount.get(m.target) ?? 0) + 1);
  const conflicts: { entryId: string; target: number }[] = [];
  for (const m of moving) {
    let slot = m.target;
    while (taken.has(slot)) slot += 1;
    if (slot !== m.target || (targetCount.get(m.target) ?? 0) > 1) {
      conflicts.push({ entryId: m.entryId, target: m.target });
    }
    taken.add(slot);
    sequence.splice(Math.min(slot - 1, sequence.length), 0, m.entryId);
  }

  // Report the place the rider actually got (never past the field size).
  for (const c of conflicts) {
    const finalPlace = sequence.indexOf(c.entryId) + 1;
    // The rider who ends on the requested place (the first-relegated one) needs no warning.
    if (finalPlace === c.target) continue;
    warnings.push({
      code: "rel_place_conflict",
      message: `REL rider ${c.entryId}: place ${c.target} is shared with another relegated rider (the one relegated first finishes lowest); placed ${finalPlace} instead.`,
      entryIds: [c.entryId],
    });
  }

  return {
    placed: sequence.map((entryId, index) => ({ entryId, place: index + 1 })),
    warnings,
  };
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
