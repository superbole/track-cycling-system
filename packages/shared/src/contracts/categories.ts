import { z } from "zod";

export const CategoryGenderSchema = z.enum(["M", "W", "X"]);
export type CategoryGender = z.infer<typeof CategoryGenderSchema>;

export const CategoryIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Must be a canonical category id");

export type CategoryId = z.infer<typeof CategoryIdSchema>;

/**
 * Canonical V1 categories (SPEC.md 3.2).
 * U23 is a South African national-level-only sub-classification of Elite,
 * linked through parent_category_id / is_sub_classification.
 */
export const CANONICAL_CATEGORIES = [
  {
    id: "elite-men",
    name: "Elite Men",
    gender: "M",
    ageBand: "Elite",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "Elite",
  },
  {
    id: "elite-women",
    name: "Elite Women",
    gender: "W",
    ageBand: "Elite",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "Elite",
  },
  {
    id: "u23-men",
    name: "U23 Men",
    gender: "M",
    ageBand: "U23",
    parentCategoryId: "elite-men",
    isSubClassification: true,
    recordCategory: "Elite",
  },
  {
    id: "u23-women",
    name: "U23 Women",
    gender: "W",
    ageBand: "U23",
    parentCategoryId: "elite-women",
    isSubClassification: true,
    recordCategory: "Elite",
  },
  {
    id: "junior-men",
    name: "Junior Men",
    gender: "M",
    ageBand: "Junior",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "Junior",
  },
  {
    id: "junior-women",
    name: "Junior Women",
    gender: "W",
    ageBand: "Junior",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "Junior",
  },
  {
    id: "u17-boys",
    name: "U17 Boys",
    gender: "M",
    ageBand: "U17",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "U17",
  },
  {
    id: "u17-girls",
    name: "U17 Girls",
    gender: "W",
    ageBand: "U17",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "U17",
  },
  {
    id: "u15-boys",
    name: "U15 Boys",
    gender: "M",
    ageBand: "U15",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "U15",
  },
  {
    id: "u15-girls",
    name: "U15 Girls",
    gender: "W",
    ageBand: "U15",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "U15",
  },
  {
    id: "u13-boys",
    name: "U13 Boys",
    gender: "M",
    ageBand: "U13",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "U13",
  },
  {
    id: "u13-girls",
    name: "U13 Girls",
    gender: "W",
    ageBand: "U13",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "U13",
  },
  {
    id: "masters-men-45-49",
    name: "Masters Men 45-49",
    gender: "M",
    ageBand: "45-49",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "45-49",
  },
  {
    id: "masters-women-open",
    name: "Masters Women Open",
    gender: "W",
    ageBand: "Open Masters",
    parentCategoryId: null,
    isSubClassification: false,
    recordCategory: "Open Masters",
  },
] as const;

export type CanonicalCategory = (typeof CANONICAL_CATEGORIES)[number];

export const CategoryResponseSchema = z.object({
  id: CategoryIdSchema,
  name: z.string().min(1),
  gender: CategoryGenderSchema,
  ageBand: z.string().nullable(),
  parentCategoryId: CategoryIdSchema.nullable(),
  isSubClassification: z.boolean(),
  recordCategory: z.string().nullable(),
});

export type CategoryResponse = z.infer<typeof CategoryResponseSchema>;

export const CategoriesListResponseSchema = z.object({
  categories: z.array(CategoryResponseSchema),
});

export type CategoriesListResponse = z.infer<typeof CategoriesListResponseSchema>;

export function isU23CategoryId(categoryId: string): boolean {
  return categoryId === "u23-men" || categoryId === "u23-women";
}

/** Categories offered on the entry form for a rider gender (SPEC.md 3.2). */
export function entryCategoriesForGender(
  categories: readonly CategoryResponse[],
  gender: CategoryGender,
): CategoryResponse[] {
  if (gender === "X") {
    return [...categories];
  }
  return categories.filter((category) => category.gender === gender);
}
