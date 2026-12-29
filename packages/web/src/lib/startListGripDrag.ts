export const START_LIST_LONG_PRESS_MS = 400;
export const START_LIST_LONG_PRESS_MOVE_PX = 8;
export const START_LIST_HAPTIC_MS = 20;

export function gripMoveCancelsLongPress(dx: number, dy: number): boolean {
  return (
    Math.abs(dx) > START_LIST_LONG_PRESS_MOVE_PX ||
    Math.abs(dy) > START_LIST_LONG_PRESS_MOVE_PX
  );
}

export function startListPickUpHaptic(): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate(START_LIST_HAPTIC_MS);
  }
}