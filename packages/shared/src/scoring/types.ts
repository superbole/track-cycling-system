/** Pure scoring types. No I/O. See SPEC.md sections 4.1–4.6 and 3.2 RaceResult. */

export type Discipline = "points" | "scratch" | "1500m";

export type RiderStatusCode = "DNS" | "DNF" | "DSQ" | "WBC" | "REL" | "WD" | "DNQ";

export type RecordFlag =
  "none" | "provincial_equalled" | "provincial_broken" | "national_equalled" | "national_broken";

export type MeetingLevel = "national" | "provincial";

export type DistanceUnit = "m" | "km" | "laps";

export type ScoringGender = "M" | "W" | "X";

export type ScoringCategory = {
  id: string;
  parentCategoryId: string | null;
  isSubClassification: boolean;
  recordCategory: string | null;
  gender: ScoringGender;
};

export type ScoringStartListEntry = {
  entryId: string;
  categoryId: string;
  status: RiderStatusCode | null;
  /** For REL: place relegated to (SPEC.md 4.5). */
  relToPlace: number | null;
  /**
   * For REL: order of relegation in the race (1 = relegated first). When
   * several riders are relegated to the same place, the first-relegated
   * finishes lowest (decided 1 Jan 2027, #411). Null/omitted ⇒ unknown;
   * ties then fall back to pre-relegation place, then entry id.
   */
  relSequence?: number | null;
  /**
   * Among WBC riders, lower means withdrawn earlier and placed lower
   * (V1 default from #18).
   */
  wbcSequence: number | null;
  /**
   * Rider's province for provincial record checks at national meetings
   * (SPEC.md 4.4). Null/omitted ⇒ no provincial record match.
   */
  province?: string | null;
};

export type ScoringSprintResult = {
  sprintNo: number;
  firstEntryId: string | null;
  secondEntryId: string | null;
  thirdEntryId: string | null;
  fourthEntryId: string | null;
};

export type ScoringLapEvent = {
  entryId: string;
  /** +1 gained, −1 lost. */
  delta: 1 | -1;
  voided: boolean;
};

export type ScoringFinalLapPosition = {
  entryId: string;
  position: number;
};

export type ScoringFinishPosition = {
  entryId: string;
  /**
   * Shared place number for draws (e.g. two riders both 2 → next is 4).
   * Lead-lap finishers only; lapped riders use `lappedOrder`.
   */
  position: number;
  isDraw: boolean;
};

export type ScoringLappedRider = {
  entryId: string;
  /** Lower = lapped earlier = placed lower among lapped riders (SPEC.md 4.3). */
  sequence: number;
};

export type ScoringRecord = {
  scope: "national" | "provincial";
  province: string | null;
  gender: ScoringGender;
  recordCategory: string;
  discipline: "1500m";
  timeMs: number;
};

export type ScoringRace = {
  discipline: Discipline;
  /** Category ids riding together. Length > 1 ⇒ combined. */
  categoryIds: string[];
  laps: number;
  trackLengthM: number;
  /** Distance actually ridden; used for 1500m record eligibility. */
  riddenDistanceM: number;
  /** Points Race; null ⇒ default from track length (SPEC.md 4.1). */
  sprintIntervalLaps: number | null;
  meetingLevel: MeetingLevel;
  meetingProvince: string | null;
};

export type ScoreRaceInput = {
  race: ScoringRace;
  categories: ScoringCategory[];
  startList: ScoringStartListEntry[];
  /** Intermediate sprints only; final sprint comes from final-lap order. */
  sprints: ScoringSprintResult[];
  lapEvents: ScoringLapEvent[];
  finalLapOrder: ScoringFinalLapPosition[];
  finishOrder: ScoringFinishPosition[];
  lappedOrder: ScoringLappedRider[];
  winnerTimeMs: number | null;
  records: ScoringRecord[];
};

export type ComputedRaceResult = {
  entryId: string;
  overallPlace: number | null;
  categoryPlace: number | null;
  subClassificationPlace: number | null;
  totalPoints: number | null;
  finishOrderFinalLap: number | null;
  winnerTimeMs: number | null;
  recordFlag: RecordFlag;
  /** Always false from the engine; commissaire sign-off is elsewhere. */
  recordSignedOff: false;
  status: RiderStatusCode | null;
};

export type ScoringIssueCode =
  | "incomplete_final_lap_order"
  | "unresolved_points_tie"
  | "missing_combined_places"
  | "missing_top_3"
  | "missing_winner_time"
  | "records_not_checked_distance"
  | "records_not_checked_combined"
  | "rel_missing_place"
  | "rel_place_clamped"
  | "rel_place_conflict";

export type ScoringIssue = {
  code: ScoringIssueCode;
  message: string;
  entryIds: string[];
};

export type ScoreRaceOutput = {
  results: ComputedRaceResult[];
  /** Blocks moving to provisional (e.g. missing 1500m winner time). */
  errors: ScoringIssue[];
  warnings: ScoringIssue[];
};
