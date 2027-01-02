/** Move the item at `from` so it ends up at index `to` (both clamped to the list). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length) {
    return next;
  }
  const target = Math.max(0, Math.min(next.length - 1, to));
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved as T);
  return next;
}

/** Where to draw the drop line on the row at `index`; null when the race would not move. */
export function dropLineForRow(
  drag: { from: number; to: number } | null,
  index: number,
): "before" | "after" | null {
  if (!drag || drag.from === drag.to || index !== drag.to) {
    return null;
  }
  return drag.to < drag.from ? "before" : "after";
}

/**
 * Target index for a drop at pointer height `clientY` over rows with the given bounding boxes
 * (in current list order). Returns the index the dragged item should have after the move.
 */
export function dropIndexFromPointer(
  rects: readonly { top: number; bottom: number }[],
  from: number,
  clientY: number,
): number {
  let slot = rects.length;
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i]!;
    if (clientY < (rect.top + rect.bottom) / 2) {
      slot = i;
      break;
    }
  }
  // `slot` is an insertion point in the original list; convert to the index after removal.
  return slot > from ? slot - 1 : slot;
}
