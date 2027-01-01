import { canPerform, type Role } from "@tcs/shared";

/** Race states in which the server accepts Points Race results (#406). */
export function isPointsRaceOpenForResults(status: string): boolean {
  return status === "racing" || status === "provisional" || status === "corrected";
}

export function canEnterSprintsAndFinalLap(roles: readonly Role[]): boolean {
  return (
    canPerform(roles, "enter_sprint_places") && canPerform(roles, "enter_points_final_lap_order")
  );
}

export function canRecordLapEvents(roles: readonly Role[]): boolean {
  return canPerform(roles, "record_lap_gain_loss");
}

export type SprintSlots = [string | null, string | null, string | null, string | null];

/** Put a rider in a slot; a rider can only hold one place, so they leave any other slot. */
export function setSprintSlot(
  slots: SprintSlots,
  index: number,
  entryId: string | null,
): SprintSlots {
  const next = slots.map((id) => (entryId !== null && id === entryId ? null : id)) as SprintSlots;
  next[index] = entryId;
  return next;
}

/** First empty slot, or null when all four are filled. */
export function firstEmptySlot(slots: SprintSlots): number | null {
  const index = slots.findIndex((id) => id === null);
  return index === -1 ? null : index;
}

export function appendToOrder(order: readonly string[], entryId: string): string[] {
  return order.includes(entryId) ? [...order] : [...order, entryId];
}

export function removeFromOrder(order: readonly string[], entryId: string): string[] {
  return order.filter((id) => id !== entryId);
}

/** Move a rider up (-1) or down (+1) one position. */
export function nudgeInOrder(order: readonly string[], entryId: string, delta: -1 | 1): string[] {
  const from = order.indexOf(entryId);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= order.length) {
    return [...order];
  }
  const next = [...order];
  next[from] = next[to] as string;
  next[to] = entryId;
  return next;
}

/** Type a finishing place (1-based) for a rider; clamps to the end of the list. */
export function placeInOrder(order: readonly string[], entryId: string, place: number): string[] {
  const without = removeFromOrder(order, entryId);
  const index = Math.max(0, Math.min(without.length, Math.trunc(place) - 1));
  without.splice(index, 0, entryId);
  return without;
}

export function sameList(a: readonly (string | null)[], b: readonly (string | null)[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
