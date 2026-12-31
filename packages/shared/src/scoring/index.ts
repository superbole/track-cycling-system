export {
  computeLaps,
  defaultSprintIntervalLaps,
  resolveSprintInterval,
  sprintLapNumbers,
} from "./laps.js";
export {
  FINAL_SPRINT_POINTS,
  INTERMEDIATE_SPRINT_POINTS,
  LAP_POINTS,
  finalSprintPoints,
  intermediateSprintPoints,
  lapPointsByEntry,
  totalPointsByEntry,
} from "./points.js";
export {
  FULL_1500M_TARGET_M,
  FULL_1500M_TOLERANCE_M,
  compareWinnerTimeToRecords,
  isCombinedRace,
  isFull1500mDistance,
  recordEligibility,
} from "./records.js";
export { scoreRace } from "./score.js";
export { splitResultsByCategory, type CategorySplitGroup } from "./split.js";
export type {
  ComputedRaceResult,
  Discipline,
  DistanceUnit,
  MeetingLevel,
  RecordFlag,
  RiderStatusCode,
  ScoreRaceInput,
  ScoreRaceOutput,
  ScoringCategory,
  ScoringFinalLapPosition,
  ScoringFinishPosition,
  ScoringGender,
  ScoringIssue,
  ScoringIssueCode,
  ScoringLapEvent,
  ScoringLappedRider,
  ScoringRace,
  ScoringRecord,
  ScoringSprintResult,
  ScoringStartListEntry,
} from "./types.js";
