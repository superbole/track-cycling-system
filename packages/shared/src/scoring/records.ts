import type {
  MeetingLevel,
  RecordFlag,
  ScoringCategory,
  ScoringRecord,
  ScoringStartListEntry,
} from "./types.js";

/** Record check runs only when ridden distance is within 1 m of 1500 (SPEC.md 4.4). */
export const FULL_1500M_TOLERANCE_M = 1;
export const FULL_1500M_TARGET_M = 1500;

export function isFull1500mDistance(riddenDistanceM: number): boolean {
  return Math.abs(riddenDistanceM - FULL_1500M_TARGET_M) <= FULL_1500M_TOLERANCE_M;
}

export function isCombinedRace(categoryIds: string[]): boolean {
  return categoryIds.length > 1;
}

export type RecordEligibility =
  | { status: "checked"; message: null }
  | { status: "not_checked_combined"; message: string }
  | { status: "not_checked_distance"; message: string };

/**
 * Whether a 1500m winner's time is checked against records, and the exact
 * on-screen message when it is not (SPEC.md 4.4). Combined is tested first.
 */
export function recordEligibility(args: {
  categoryIds: string[];
  riddenDistanceM: number;
}): RecordEligibility {
  if (isCombinedRace(args.categoryIds)) {
    return {
      status: "not_checked_combined",
      message: "Not checked against records: combined race",
    };
  }
  if (!isFull1500mDistance(args.riddenDistanceM)) {
    return {
      status: "not_checked_distance",
      message: `Not checked against records: distance ridden ${args.riddenDistanceM} m`,
    };
  }
  return { status: "checked", message: null };
}

type RecordMatch = {
  flag: RecordFlag;
  scope: "national" | "provincial";
};

function matchAgainstRecord(timeMs: number, record: ScoringRecord): RecordMatch | null {
  if (timeMs > record.timeMs) return null;
  const equalled = timeMs === record.timeMs;
  if (record.scope === "national") {
    return {
      scope: "national",
      flag: equalled ? "national_equalled" : "national_broken",
    };
  }
  return {
    scope: "provincial",
    flag: equalled ? "provincial_equalled" : "provincial_broken",
  };
}

/**
 * Pick the applicable record flag for a winner's time.
 * When both national and provincial match/beat, keep the national flag
 * (decided 25 Dec 2026).
 *
 * Provincial records only match the winning rider's own province. At a
 * provincial meeting that is `meetingProvince`; at a national meeting it is
 * `entry.province`. No rider province ⇒ no provincial match.
 */
export function compareWinnerTimeToRecords(args: {
  timeMs: number;
  entry: ScoringStartListEntry;
  category: ScoringCategory | undefined;
  records: ScoringRecord[];
  meetingLevel: MeetingLevel;
  meetingProvince: string | null;
}): RecordFlag {
  const { timeMs, category, records, meetingLevel, meetingProvince, entry } = args;
  if (!category?.recordCategory) return "none";

  const gender = category.gender;
  const recordCategory = category.recordCategory;
  const riderProvince = meetingLevel === "provincial" ? meetingProvince : (entry.province ?? null);

  const applicable = records.filter((r) => {
    if (r.discipline !== "1500m") return false;
    if (r.gender !== gender) return false;
    if (r.recordCategory !== recordCategory) return false;
    if (r.scope === "national") return true;
    if (riderProvince === null || riderProvince === undefined) return false;
    return r.province === riderProvince;
  });

  let national: RecordMatch | null = null;
  let provincial: RecordMatch | null = null;
  for (const record of applicable) {
    const match = matchAgainstRecord(timeMs, record);
    if (!match) continue;
    if (match.scope === "national") {
      if (
        !national ||
        (match.flag === "national_broken" && national.flag === "national_equalled")
      ) {
        national = match;
      }
    } else if (
      !provincial ||
      (match.flag === "provincial_broken" && provincial.flag === "provincial_equalled")
    ) {
      provincial = match;
    }
  }

  if (national) return national.flag;
  if (provincial) return provincial.flag;
  return "none";
}
