import type { ComputedRaceResult, ScoringCategory, ScoringStartListEntry } from "./types.js";

export type CategorySplitGroup = {
  /** Root (original) category id, e.g. `elite-men`. */
  categoryId: string;
  /** Entry ids in overall-result order (draws, DNF/DSQ and other statuses included). */
  entryIds: string[];
  /** Sub-classifications inside this category (e.g. U23 within Elite). */
  subClassifications: Array<{ categoryId: string; entryIds: string[] }>;
};

/**
 * Split one overall result order into the riders' original categories and their
 * sub-classifications (SPEC.md 4.6). Nothing is re-ranked: every group keeps the
 * relative order of `results`, so draws and status rows stay where the overall
 * result put them. Places themselves come from `assignCategoryPlaces`.
 *
 * `raceCategoryIds` fixes the order of the groups; categories not listed there
 * follow in order of first appearance.
 */
export function splitResultsByCategory(
  results: ComputedRaceResult[],
  startList: ScoringStartListEntry[],
  categories: ScoringCategory[],
  raceCategoryIds: string[] = [],
): CategorySplitGroup[] {
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const entryById = new Map(startList.map((e) => [e.entryId, e]));

  const rootOf = (categoryId: string): string => {
    const cat = categoryById.get(categoryId);
    return cat?.isSubClassification && cat.parentCategoryId ? cat.parentCategoryId : categoryId;
  };

  const groups = new Map<string, CategorySplitGroup>();
  const ensure = (rootId: string): CategorySplitGroup => {
    let group = groups.get(rootId);
    if (!group) {
      group = { categoryId: rootId, entryIds: [], subClassifications: [] };
      groups.set(rootId, group);
    }
    return group;
  };

  for (const id of raceCategoryIds) ensure(rootOf(id));

  for (const row of results) {
    const entry = entryById.get(row.entryId);
    if (!entry) continue;
    const group = ensure(rootOf(entry.categoryId));
    group.entryIds.push(row.entryId);
    const cat = categoryById.get(entry.categoryId);
    if (cat?.isSubClassification && cat.parentCategoryId) {
      let sub = group.subClassifications.find((s) => s.categoryId === cat.id);
      if (!sub) {
        sub = { categoryId: cat.id, entryIds: [] };
        group.subClassifications.push(sub);
      }
      sub.entryIds.push(row.entryId);
    }
  }

  return [...groups.values()];
}
