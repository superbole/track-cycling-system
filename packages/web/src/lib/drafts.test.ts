import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAllDrafts,
  deleteDraft,
  draftKey,
  isNoAnswerError,
  loadDraft,
  saveDraft,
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
