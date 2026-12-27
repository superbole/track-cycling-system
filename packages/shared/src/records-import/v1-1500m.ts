import {
  BLOCK_TITLE_MEN_1500M,
  BLOCK_TITLE_WOMEN_1500M,
  RECORDS_SHEET_MEN,
  RECORDS_SHEET_WOMEN,
} from "./constants.js";
import type { ScoringGender } from "../scoring/types.js";

/** V1 discipline import targets; extend here when adding disciplines. */
export const V1_RECORDS_IMPORT_TARGETS = [
  {
    gender: "M" as const satisfies ScoringGender,
    sheetName: RECORDS_SHEET_MEN,
    blockTitle: BLOCK_TITLE_MEN_1500M,
    discipline: "1500m" as const,
  },
  {
    gender: "W" as const satisfies ScoringGender,
    sheetName: RECORDS_SHEET_WOMEN,
    blockTitle: BLOCK_TITLE_WOMEN_1500M,
    discipline: "1500m" as const,
  },
] as const;
