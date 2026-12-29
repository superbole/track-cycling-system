import { describe, expect, it, vi } from "vitest";
import {
  gripMoveCancelsLongPress,
  startListPickUpHaptic,
  START_LIST_LONG_PRESS_MOVE_PX,
} from "./startListGripDrag.js";

describe("startListGripDrag", () => {
  it("cancels long-press when the finger moves farther than a few pixels", () => {
    expect(gripMoveCancelsLongPress(0, START_LIST_LONG_PRESS_MOVE_PX + 1)).toBe(true);
    expect(gripMoveCancelsLongPress(START_LIST_LONG_PRESS_MOVE_PX + 1, 0)).toBe(true);
    expect(gripMoveCancelsLongPress(2, 2)).toBe(false);
  });

  it("vibrates briefly when supported", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    startListPickUpHaptic();
    expect(vibrate).toHaveBeenCalledWith(20);
    vi.unstubAllGlobals();
  });
});
