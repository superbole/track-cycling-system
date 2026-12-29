import { type DropPlacement, dropPlacementForDrag } from "./startListReorder.js";
import type { DraftState } from "./startListDraft.js";

export type ListSection = "rail" | "blue" | "plain";

export function parseListSection(value: string | null | undefined): ListSection | null {
  if (value === "rail" || value === "blue" || value === "plain") {
    return value;
  }
  return null;
}

export type PointerDropHit = {
  section: ListSection;
  entryId: string | null;
  after: boolean;
};

/** Resolve drop target from pointer release coordinates (invalid = null → cancel drag). */
export function resolvePointerDropTarget(clientX: number, clientY: number): PointerDropHit | null {
  if (typeof document.elementFromPoint !== "function") {
    return null;
  }
  const hit = document.elementFromPoint(clientX, clientY);
  if (!hit?.closest(".start-list-body")) {
    return null;
  }
  const sectionEl = hit.closest("[data-drop-section]");
  const section = parseListSection(sectionEl?.getAttribute("data-drop-section"));
  if (!section) {
    return null;
  }
  const dropzone = hit.closest(".start-list-dropzone");
  if (dropzone) {
    return { section, entryId: null, after: false };
  }
  const rowEl = hit.closest("[data-entry-id]") as HTMLElement | null;
  if (!rowEl?.dataset.entryId) {
    return { section, entryId: null, after: false };
  }
  const rect = rowEl.getBoundingClientRect();
  const after = clientY > rect.top + rect.height / 2;
  return { section, entryId: rowEl.dataset.entryId, after };
}

export type DropIndicatorPosition = "before" | "after" | null;

/** Where to paint the insertion line for a row while dragging. */
export function dropIndicatorForRow(
  preview: PointerDropHit | null,
  draggingId: string | null,
  section: ListSection,
  entryId: string,
): DropIndicatorPosition {
  if (!preview || !draggingId || preview.entryId === draggingId) {
    return null;
  }
  if (preview.section !== section || preview.entryId !== entryId) {
    return null;
  }
  return preview.after ? "after" : "before";
}

export function dropzoneInsertActive(
  preview: PointerDropHit | null,
  draggingId: string | null,
  section: ListSection,
): boolean {
  return Boolean(
    preview && draggingId && preview.section === section && preview.entryId === null,
  );
}

export function placementForDrop(
  draft: DraftState,
  draggingId: string,
  target: PointerDropHit,
  useRailSides: boolean,
): DropPlacement {
  if (target.entryId === null) {
    return "end";
  }
  if (target.after) {
    return "after";
  }
  return dropPlacementForDrag(draft, draggingId, target.entryId, useRailSides);
}
