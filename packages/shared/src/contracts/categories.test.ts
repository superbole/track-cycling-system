import { describe, expect, it } from "vitest";
import {
  CANONICAL_CATEGORIES,
  entryCategoriesForGender,
  type CategoryResponse,
} from "./categories.js";

const categories: CategoryResponse[] = [...CANONICAL_CATEGORIES];

describe("entryCategoriesForGender", () => {
  it("filters men and women categories by gender", () => {
    expect(entryCategoriesForGender(categories, "M").every((row) => row.gender === "M")).toBe(true);
    expect(entryCategoriesForGender(categories, "W").length).toBeGreaterThan(0);
  });

  it("shows all categories for Open/mixed (X) riders", () => {
    const open = entryCategoriesForGender(categories, "X");
    expect(open.length).toBe(categories.length);
    expect(open.length).toBeGreaterThan(0);
  });
});
