import type { ScoringGender } from "../scoring/types.js";

export type RecordsImportRowError = {
  sheet: string;
  row: number;
  column: string;
  message: string;
};

export type Parsed1500mRecord = {
  gender: ScoringGender;
  recordCategory: string;
  discipline: "1500m";
  timeMs: number;
  holderName: string | null;
  province: string | null;
  location: string | null;
  dateSet: string | null;
};

export type RecordsParseResult = {
  valid: boolean;
  records: Parsed1500mRecord[];
  recordCategories: string[];
  errors: RecordsImportRowError[];
};
