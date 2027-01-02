import { CANONICAL_CATEGORIES } from "@tcs/shared";
import { describe, expect, it } from "vitest";
import { generateBatchDrafts, validateBatchDrafts } from "./programmeBatch";

const distances = {
  points: { value: "20", unit: "km" as const },
  scratch: { value: "10", unit: "km" as const },
  "1500m": { value: "1.5", unit: "km" as const },
};

describe("generateBatchDrafts", () => {
  it("creates one draft per discipline × category with consecutive event numbers", () => {
    const drafts = generateBatchDrafts({
      disciplines: ["points", "scratch"],
      categoryIds: CANONICAL_CATEGORIES.slice(0, 2).map((c) => c.id),
      categories: CANONICAL_CATEGORIES,
      existingRaces: [],
      distances,
      sprintIntervalLaps: "10",
      day: null,
    });
    expect(drafts.map((d) => [d.eventNo, d.discipline, d.categoryId])).toEqual([
      ["1", "points", CANONICAL_CATEGORIES[0]!.id],
      ["2", "points", CANONICAL_CATEGORIES[1]!.id],
      ["3", "scratch", CANONICAL_CATEGORIES[0]!.id],
      ["4", "scratch", CANONICAL_CATEGORIES[1]!.id],
    ]);
    expect(drafts[0]!.raceGroup).toBe(CANONICAL_CATEGORIES[0]!.name);
    expect(drafts[0]!.sprintIntervalLaps).toBe("10");
    expect(drafts[2]!.sprintIntervalLaps).toBe("");
  });
});

describe("validateBatchDrafts", () => {
  const [draft] = generateBatchDrafts({
    disciplines: ["scratch"],
    categoryIds: [CANONICAL_CATEGORIES[0]!.id],
    categories: CANONICAL_CATEGORIES,
    existingRaces: [],
    distances,
    sprintIntervalLaps: "",
    day: null,
  });

  it("accepts a valid draft", () => {
    expect(validateBatchDrafts([draft!], [])).toEqual({});
  });

  it("flags duplicate event numbers inside the batch and blank fields", () => {
    const second = { ...draft!, key: "other" };
    expect(validateBatchDrafts([draft!, second], [])).toHaveProperty("other");
    expect(validateBatchDrafts([{ ...draft!, raceGroup: " " }], [])).toHaveProperty(draft!.key);
    expect(validateBatchDrafts([{ ...draft!, distanceValue: "" }], [])).toHaveProperty(draft!.key);
  });
});
