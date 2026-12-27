import type { StartListEntryOfficial, StartListResponse, StartSide } from "@tcs/shared";
import { isScratchLineStatus } from "./startListPermissions.js";
import { type DropPlacement, insertIntoList } from "./startListReorder.js";

export type DraftState = {
  railOrder: string[];
  blueOrder: string[];
  plainOrder: string[];
  sides: Record<string, StartSide | null>;
  versions: Record<string, number>;
};

export function officialRows(list: StartListResponse): StartListEntryOfficial[] {
  return list.entries.filter((row): row is StartListEntryOfficial => "csaId" in row.entry);
}

export function initDraft(list: StartListResponse, useRailSides: boolean): DraftState {
  const rows = officialRows(list).sort((a, b) => a.startPosition - b.startPosition);
  const sides: Record<string, StartSide | null> = {};
  const versions: Record<string, number> = {};
  const railOrder: string[] = [];
  const blueOrder: string[] = [];
  const plainOrder: string[] = [];

  for (const row of rows) {
    if (isScratchLineStatus(row.status)) {
      continue;
    }
    sides[row.entryId] = row.startSide;
    versions[row.entryId] = row.version;
    if (useRailSides) {
      const side = row.startSide ?? "rail";
      sides[row.entryId] = row.startSide ?? "rail";
      if (side === "blue_band") {
        blueOrder.push(row.entryId);
      } else {
        railOrder.push(row.entryId);
      }
    } else {
      plainOrder.push(row.entryId);
    }
  }

  return { railOrder, blueOrder, plainOrder, sides, versions };
}

export function orderedActiveIds(draft: DraftState, useRailSides: boolean): string[] {
  return useRailSides ? [...draft.railOrder, ...draft.blueOrder] : draft.plainOrder;
}

export function renumberDraft(draft: DraftState, useRailSides: boolean): DraftState {
  if (!useRailSides) {
    return draft;
  }
  const next = { ...draft, sides: { ...draft.sides } };
  for (const id of next.railOrder) {
    next.sides[id] = "rail";
  }
  for (const id of next.blueOrder) {
    next.sides[id] = "blue_band";
  }
  return next;
}

export function draftEquals(a: DraftState, b: DraftState, useRailSides: boolean): boolean {
  if (useRailSides) {
    return (
      a.railOrder.join() === b.railOrder.join() &&
      a.blueOrder.join() === b.blueOrder.join() &&
      orderedActiveIds(a, true).every((id) => a.sides[id] === b.sides[id])
    );
  }
  return a.plainOrder.join() === b.plainOrder.join();
}

export function buildPutEntries(
  list: StartListResponse,
  draft: DraftState,
  useRailSides: boolean,
): Array<{
  entryId: string;
  startPosition: number;
  startSide?: StartSide | null;
  version: number;
}> {
  const rows = officialRows(list);
  const byId = new Map(rows.map((row) => [row.entryId, row] as const));
  const activeIds = orderedActiveIds(draft, useRailSides);
  let position = 0;
  const activePayload = activeIds.map((entryId) => {
    const row = byId.get(entryId)!;
    position += 1;
    const base = {
      entryId,
      startPosition: position,
      version: draft.versions[entryId] ?? row.version,
    };
    if (useRailSides) {
      return { ...base, startSide: draft.sides[entryId] ?? "rail" };
    }
    return base;
  });
  const scratch = rows
    .filter((row) => isScratchLineStatus(row.status))
    .sort((a, b) => a.startPosition - b.startPosition)
    .map((row) => ({
      entryId: row.entryId,
      startPosition: ++position,
      startSide: row.startSide,
      version: row.version,
    }));
  return [...activePayload, ...scratch];
}

export function countMissingEligible(list: StartListResponse): number {
  const onList = new Set(officialRows(list).map((row) => row.entryId));
  return Math.max(0, list.eligibleEntryCount - onList.size);
}

export function moveActiveEntry(
  draft: DraftState,
  entryId: string,
  targetSection: "rail" | "blue" | "plain",
  anchorId: string | null,
  useRailSides: boolean,
  placement: DropPlacement = anchorId === null ? "end" : "before",
): DraftState {
  const remove = (ids: string[]) => ids.filter((id) => id !== entryId);
  const next: DraftState = {
    ...draft,
    railOrder: remove(draft.railOrder),
    blueOrder: remove(draft.blueOrder),
    plainOrder: remove(draft.plainOrder),
    sides: { ...draft.sides },
  };
  if (useRailSides) {
    if (targetSection === "blue") {
      next.blueOrder = insertIntoList(next.blueOrder, entryId, anchorId, placement);
      next.sides[entryId] = "blue_band";
    } else {
      next.railOrder = insertIntoList(next.railOrder, entryId, anchorId, placement);
      next.sides[entryId] = "rail";
    }
  } else {
    next.plainOrder = insertIntoList(next.plainOrder, entryId, anchorId, placement);
    next.sides[entryId] = null;
  }
  return renumberDraft(next, useRailSides);
}

function withoutId(ids: string[], entryId: string): string[] {
  return ids.filter((id) => id !== entryId);
}

/** Keep local order when a status PATCH returns; sync versions and scratch moves only. */
export function applyServerListToDraft(
  draft: DraftState,
  list: StartListResponse,
  useRailSides: boolean,
): DraftState {
  const rows = officialRows(list);
  const byId = new Map(rows.map((row) => [row.entryId, row] as const));
  const next: DraftState = {
    ...draft,
    railOrder: [...draft.railOrder],
    blueOrder: [...draft.blueOrder],
    plainOrder: [...draft.plainOrder],
    sides: { ...draft.sides },
    versions: { ...draft.versions },
  };
  for (const id of orderedActiveIds(next, useRailSides)) {
    const row = byId.get(id);
    if (!row || isScratchLineStatus(row.status)) {
      next.railOrder = withoutId(next.railOrder, id);
      next.blueOrder = withoutId(next.blueOrder, id);
      next.plainOrder = withoutId(next.plainOrder, id);
      continue;
    }
    next.versions[id] = row.version;
  }
  for (const row of rows) {
    if (!isScratchLineStatus(row.status)) {
      const inOrder = orderedActiveIds(next, useRailSides).includes(row.entryId);
      if (!inOrder) {
        next.versions[row.entryId] = row.version;
        if (useRailSides) {
          const side = row.startSide ?? "rail";
          next.sides[row.entryId] = side;
          if (side === "blue_band") {
            next.blueOrder.push(row.entryId);
          } else {
            next.railOrder.push(row.entryId);
          }
        } else {
          next.plainOrder.push(row.entryId);
        }
      }
    }
  }
  return renumberDraft(next, useRailSides);
}

export function nudgeActiveEntry(
  draft: DraftState,
  entryId: string,
  direction: -1 | 1,
  useRailSides: boolean,
): DraftState {
  const ids = orderedActiveIds(draft, useRailSides);
  const index = ids.indexOf(entryId);
  if (index < 0) {
    return draft;
  }
  const swap = index + direction;
  if (swap < 0) {
    if (useRailSides && direction === -1 && draft.blueOrder.includes(entryId)) {
      if (draft.railOrder.length === 0) {
        return moveActiveEntry(draft, entryId, "rail", null, true, "end");
      }
    }
    return draft;
  }
  if (swap >= ids.length) {
    if (useRailSides && direction === 1 && draft.railOrder.includes(entryId)) {
      if (draft.blueOrder.length === 0) {
        return moveActiveEntry(draft, entryId, "blue", null, true, "end");
      }
    }
    if (useRailSides && direction === -1 && draft.blueOrder.includes(entryId)) {
      if (draft.railOrder.length === 0) {
        return moveActiveEntry(draft, entryId, "rail", null, true, "end");
      }
    }
    return draft;
  }
  const other = ids[swap]!;
  const sectionFor = (id: string): "rail" | "blue" | "plain" => {
    if (!useRailSides) {
      return "plain";
    }
    return draft.blueOrder.includes(id) ? "blue" : "rail";
  };
  const a = sectionFor(entryId);
  const b = sectionFor(other);
  if (a === b) {
    let next = { ...draft };
    if (useRailSides) {
      const list = a === "blue" ? [...draft.blueOrder] : [...draft.railOrder];
      const i = list.indexOf(entryId);
      const j = list.indexOf(other);
      [list[i], list[j]] = [list[j]!, list[i]!];
      next = a === "blue" ? { ...next, blueOrder: list } : { ...next, railOrder: list };
    } else {
      const list = [...draft.plainOrder];
      const i = list.indexOf(entryId);
      const j = list.indexOf(other);
      [list[i], list[j]] = [list[j]!, list[i]!];
      next = { ...next, plainOrder: list };
    }
    return next;
  }
  const placement = direction === 1 ? "before" : "after";
  return moveActiveEntry(draft, entryId, b, other, useRailSides, placement);
}
