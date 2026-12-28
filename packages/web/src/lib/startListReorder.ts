import type { DraftState } from "./startListDraft.js";
import { orderedActiveIds } from "./startListDraft.js";

export type DropPlacement = "before" | "after" | "end";

export function dropPlacementForDrag(
  draft: DraftState,
  draggingId: string,
  anchorId: string | null,
  useRailSides: boolean,
): DropPlacement {
  if (anchorId === null) {
    return "end";
  }
  const ids = orderedActiveIds(draft, useRailSides);
  const from = ids.indexOf(draggingId);
  const to = ids.indexOf(anchorId);
  if (from < 0 || to < 0) {
    return "before";
  }
  return from < to ? "after" : "before";
}

export function insertIntoList(
  list: string[],
  movedId: string,
  anchorId: string | null,
  placement: DropPlacement,
): string[] {
  const next = list.filter((id) => id !== movedId);
  if (placement === "end" || anchorId === null) {
    next.push(movedId);
    return next;
  }
  const at = next.indexOf(anchorId);
  const insertAt = at < 0 ? next.length : placement === "after" ? at + 1 : at;
  next.splice(insertAt, 0, movedId);
  return next;
}
