import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAllDrafts,
  deleteDraft,
  draftKey,
  isNoAnswerError,
  loadDraft,
  saveDraft,
  withSaveTimeout,
} from "./drafts";

describe("drafts", () => {
  beforeEach(() => localStorage.clear());

  it("round-trips and deletes a draft", () => {
    const key = draftKey("entry", "m1", "new");
    saveDraft(key, { raceNumber: "12" }, 0);
    expect(loadDraft<{ raceNumber: string }>(key)?.values.raceNumber).toBe("12");
    expect(loadDraft(key)?.baseVersion).toBe(0);
    deleteDraft(key);
    expect(loadDraft(key)).toBeNull();
  });

  it("clearAllDrafts removes only draft keys", () => {
    saveDraft(draftKey("a"), { x: 1 }, 1);
    saveDraft(draftKey("b"), { x: 2 }, 1);
    localStorage.setItem("other", "keep");
    clearAllDrafts();
    expect(loadDraft(draftKey("a"))).toBeNull();
    expect(loadDraft(draftKey("b"))).toBeNull();
    expect(localStorage.getItem("other")).toBe("keep");
  });

  it("ignores corrupt storage", () => {
    localStorage.setItem(draftKey("bad"), "{nope");
    expect(loadDraft(draftKey("bad"))).toBeNull();
  });

  it("classifies no-answer errors", () => {
    expect(isNoAnswerError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNoAnswerError({ status: 504 })).toBe(true);
    expect(isNoAnswerError({ status: 409 })).toBe(false);
  });
});

describe("withSaveTimeout", () => {
  it("rejects a hung save with a no-answer error after the timeout", async () => {
    vi.useFakeTimers();
    try {
      const result = withSaveTimeout(new Promise<never>(() => {}), 1000);
      const assertion = expect(result).rejects.toSatisfy(isNoAnswerError);
      await vi.advanceTimersByTimeAsync(1001);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes through a result that arrives in time", async () => {
    await expect(withSaveTimeout(Promise.resolve(5), 1000)).resolves.toBe(5);
  });
});
