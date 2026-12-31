/**
 * Anonymized golden regression fixtures for the scoring engine (issue #81).
 *
 * Synthetic data only: riders are `rider-NN`, provinces are `Province A/B/C`.
 * No real names, CSA IDs or national ID numbers (SPEC.md 8.2). Expected values
 * are hand-derived from SPEC.md 4.1–4.6 and 8.6, not copied from engine output.
 */
import type {
  RiderStatusCode,
  ScoreRaceInput,
  ScoringCategory,
  ScoringRecord,
  ScoringStartListEntry,
} from "./types.js";

export const eliteMen: ScoringCategory = {
  id: "elite-men",
  parentCategoryId: null,
  isSubClassification: false,
  recordCategory: "Elite",
  gender: "M",
};
export const u23Men: ScoringCategory = {
  id: "u23-men",
  parentCategoryId: "elite-men",
  isSubClassification: true,
  recordCategory: "Elite",
  gender: "M",
};
export const juniorMen: ScoringCategory = {
  id: "junior-men",
  parentCategoryId: null,
  isSubClassification: false,
  recordCategory: "Junior",
  gender: "M",
};

export function rider(
  entryId: string,
  categoryId = "elite-men",
  status: RiderStatusCode | null = null,
  extras: Partial<ScoringStartListEntry> = {},
): ScoringStartListEntry {
  return {
    entryId,
    categoryId,
    status,
    relToPlace: extras.relToPlace ?? null,
    wbcSequence: extras.wbcSequence ?? null,
    ...(extras.province !== undefined ? { province: extras.province } : {}),
  };
}

export function emptyInput(overrides: Partial<ScoreRaceInput> = {}): ScoreRaceInput {
  return {
    race: {
      discipline: "points",
      categoryIds: ["elite-men"],
      laps: 40,
      trackLengthM: 250,
      riddenDistanceM: 10_000,
      sprintIntervalLaps: 10,
      meetingLevel: "national",
      meetingProvince: null,
    },
    categories: [eliteMen, u23Men, juniorMen],
    startList: [],
    sprints: [],
    lapEvents: [],
    finalLapOrder: [],
    finishOrder: [],
    lappedOrder: [],
    winnerTimeMs: null,
    records: [],
    ...overrides,
  };
}

export type GoldenExpectation = {
  /** entryId → overall place (null = no place). */
  places: Record<string, number | null>;
  categoryPlaces?: Record<string, number | null>;
  subClassificationPlaces?: Record<string, number | null>;
  /** Only the listed riders are asserted. */
  totalPoints?: Record<string, number>;
  recordFlags?: Record<string, string>;
  winnerTimes?: Record<string, number | null>;
  warnings: string[];
  errors: string[];
};

export type GoldenFixture = {
  name: string;
  input: ScoreRaceInput;
  expected: GoldenExpectation;
};

const ids = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `rider-${String(i + 1).padStart(2, "0")}`);
const [r1, r2, r3, r4, r5, r6, r7, r8, r9] = ids(9) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

const NATIONAL_RECORDS: ScoringRecord[] = [
  {
    scope: "national",
    province: null,
    gender: "M",
    recordCategory: "Elite",
    discipline: "1500m",
    timeMs: 120_000,
  },
  {
    scope: "provincial",
    province: "Province A",
    gender: "M",
    recordCategory: "Elite",
    discipline: "1500m",
    timeMs: 125_000,
  },
  {
    scope: "provincial",
    province: "Province B",
    gender: "M",
    recordCategory: "Elite",
    discipline: "1500m",
    timeMs: 118_000,
  },
];

function race1500(
  winnerTimeMs: number | null,
  winnerProvince: string | null,
  raceOverrides: Partial<ScoreRaceInput["race"]> = {},
): ScoreRaceInput {
  return emptyInput({
    race: {
      discipline: "1500m",
      categoryIds: ["elite-men"],
      laps: 6,
      trackLengthM: 250,
      riddenDistanceM: 1500,
      sprintIntervalLaps: null,
      meetingLevel: "national",
      meetingProvince: null,
      ...raceOverrides,
    },
    startList: [
      rider(r1, "elite-men", null, { province: winnerProvince }),
      rider(r2, "elite-men", null, { province: "Province C" }),
      rider(r3, "elite-men", null, { province: "Province C" }),
    ],
    finishOrder: [
      { entryId: r1, position: 1, isDraw: false },
      { entryId: r2, position: 2, isDraw: false },
      { entryId: r3, position: 3, isDraw: false },
    ],
    winnerTimeMs,
    records: NATIONAL_RECORDS,
  });
}

function record1500(flag: string, time: number | null = 120_000): GoldenExpectation {
  return {
    places: { [r1]: 1, [r2]: 2, [r3]: 3 },
    recordFlags: { [r1]: flag, [r2]: "none", [r3]: "none" },
    winnerTimes: { [r1]: time, [r2]: null, [r3]: null },
    warnings: [],
    errors: [],
  };
}

export const GOLDEN_FIXTURES: GoldenFixture[] = [
  {
    name: "points race: equal points broken by final-lap crossing order",
    input: emptyInput({
      startList: [r1, r2, r3, r4, r5, r6].map((id) => rider(id)),
      sprints: [
        { sprintNo: 1, firstEntryId: r1, secondEntryId: r2, thirdEntryId: r3, fourthEntryId: r4 },
      ],
      finalLapOrder: [r3, r2, r1, r4, r5, r6].map((entryId, i) => ({ entryId, position: i + 1 })),
    }),
    expected: {
      // r3: sprint 2 pts + final 10 = 12; r1 5+4 = 9; r2 3+6 = 9; r4 1+2 = 3.
      places: { [r3]: 1, [r2]: 2, [r1]: 3, [r4]: 4, [r5]: 5, [r6]: 6 },
      totalPoints: { [r1]: 9, [r2]: 9, [r3]: 12, [r4]: 3, [r5]: 0, [r6]: 0 },
      warnings: [],
      errors: [],
    },
  },
  {
    name: "points race: lap gains, a lap loss and a voided event (+20 / -20)",
    input: emptyInput({
      startList: [r1, r2, r3, r4, r5].map((id) => rider(id)),
      sprints: [1, 2].map((sprintNo) => ({
        sprintNo,
        firstEntryId: r1,
        secondEntryId: r2,
        thirdEntryId: r3,
        fourthEntryId: r4,
      })),
      finalLapOrder: [r1, r2, r3, r4, r5].map((entryId, i) => ({ entryId, position: i + 1 })),
      lapEvents: [
        { entryId: r5, delta: 1, voided: false },
        { entryId: r5, delta: 1, voided: false },
        { entryId: r1, delta: -1, voided: false },
        { entryId: r2, delta: 1, voided: true },
      ],
    }),
    expected: {
      // r1: 10 + 10 - 20 = 0; r2: 6 + 6 = 12; r3: 8; r4: 4; r5: 40.
      places: { [r5]: 1, [r2]: 2, [r3]: 3, [r4]: 4, [r1]: 5 },
      totalPoints: { [r1]: 0, [r2]: 12, [r3]: 8, [r4]: 4, [r5]: 40 },
      warnings: [],
      errors: [],
    },
  },
  {
    name: "points race: incomplete final-lap order leaves an unresolved tie",
    input: emptyInput({
      startList: [r1, r2, r3].map((id) => rider(id)),
      finalLapOrder: [{ entryId: r1, position: 1 }],
    }),
    expected: {
      places: { [r1]: 1, [r2]: 2, [r3]: 3 },
      totalPoints: { [r1]: 10, [r2]: 0, [r3]: 0 },
      warnings: ["incomplete_final_lap_order", "unresolved_points_tie"],
      errors: [],
    },
  },
  {
    name: "points race: status mix (DNS, DNF, DSQ keeps points, REL, WBC order)",
    input: emptyInput({
      startList: [
        rider(r1),
        rider(r2),
        rider(r3, "elite-men", "REL", { relToPlace: 4 }),
        rider(r4),
        rider(r5, "elite-men", "WBC", { wbcSequence: 1 }),
        rider(r6, "elite-men", "WBC", { wbcSequence: 2 }),
        rider(r7, "elite-men", "DNS"),
        rider(r8, "elite-men", "DNF"),
        rider(r9, "elite-men", "DSQ"),
      ],
      sprints: [
        { sprintNo: 1, firstEntryId: r1, secondEntryId: r2, thirdEntryId: r3, fourthEntryId: r4 },
        {
          sprintNo: 2,
          firstEntryId: r9,
          secondEntryId: null,
          thirdEntryId: null,
          fourthEntryId: null,
        },
      ],
      finalLapOrder: [r1, r2, r3, r4].map((entryId, i) => ({ entryId, position: i + 1 })),
    }),
    expected: {
      // On track: r1 15, r2 9, r3 6, r4 3 → REL moves r3 from 3rd to 4th.
      // WBC later withdrawal places higher: r6 (seq 2) 5th, r5 (seq 1) 6th.
      places: {
        [r1]: 1,
        [r2]: 2,
        [r4]: 3,
        [r3]: 4,
        [r6]: 5,
        [r5]: 6,
        [r7]: null,
        [r8]: null,
        [r9]: null,
      },
      totalPoints: { [r1]: 15, [r2]: 9, [r3]: 6, [r4]: 3, [r9]: 5 },
      warnings: [],
      errors: [],
    },
  },
  {
    name: "scratch race: draw for 2nd shares the place and skips 3rd",
    input: emptyInput({
      race: {
        discipline: "scratch",
        categoryIds: ["elite-men"],
        laps: 40,
        trackLengthM: 250,
        riddenDistanceM: 10_000,
        sprintIntervalLaps: null,
        meetingLevel: "national",
        meetingProvince: null,
      },
      startList: [r1, r2, r3, r4, r5, r6].map((id) => rider(id)),
      finishOrder: [
        { entryId: r1, position: 1, isDraw: false },
        { entryId: r2, position: 2, isDraw: true },
        { entryId: r3, position: 2, isDraw: true },
        { entryId: r4, position: 4, isDraw: false },
        { entryId: r5, position: 5, isDraw: false },
      ],
      lappedOrder: [{ entryId: r6, sequence: 1 }],
    }),
    expected: {
      places: { [r1]: 1, [r2]: 2, [r3]: 2, [r4]: 4, [r5]: 5, [r6]: 6 },
      categoryPlaces: { [r1]: 1, [r2]: 2, [r3]: 2, [r4]: 4, [r5]: 5, [r6]: 6 },
      warnings: [],
      errors: [],
    },
  },
  {
    name: "scratch race: shared last lead-lap place, lapped riders ordered by sequence",
    input: emptyInput({
      race: {
        discipline: "scratch",
        categoryIds: ["elite-men"],
        laps: 40,
        trackLengthM: 250,
        riddenDistanceM: 10_000,
        sprintIntervalLaps: null,
        meetingLevel: "national",
        meetingProvince: null,
      },
      startList: [r1, r2, r3, r4, r5, r6].map((id) => rider(id)),
      finishOrder: [
        { entryId: r1, position: 1, isDraw: false },
        { entryId: r2, position: 2, isDraw: false },
        { entryId: r3, position: 3, isDraw: true },
        { entryId: r4, position: 3, isDraw: true },
      ],
      // Higher sequence = lapped later = placed higher.
      lappedOrder: [
        { entryId: r5, sequence: 1 },
        { entryId: r6, sequence: 2 },
      ],
    }),
    expected: {
      places: { [r1]: 1, [r2]: 2, [r3]: 3, [r4]: 3, [r6]: 5, [r5]: 6 },
      warnings: [],
      errors: [],
    },
  },
  {
    name: "scratch race: statuses DNS / DNF / DSQ / WD / DNQ are never placed",
    input: emptyInput({
      race: {
        discipline: "scratch",
        categoryIds: ["elite-men"],
        laps: 40,
        trackLengthM: 250,
        riddenDistanceM: 10_000,
        sprintIntervalLaps: null,
        meetingLevel: "national",
        meetingProvince: null,
      },
      startList: [
        rider(r1),
        rider(r2),
        rider(r3),
        rider(r4, "elite-men", "DNS"),
        rider(r5, "elite-men", "DNF"),
        rider(r6, "elite-men", "DSQ"),
        rider(r7, "elite-men", "WD"),
        rider(r8, "elite-men", "DNQ"),
      ],
      finishOrder: [
        { entryId: r1, position: 1, isDraw: false },
        { entryId: r2, position: 2, isDraw: false },
        { entryId: r3, position: 3, isDraw: false },
        // Stale rows for non-finishers must be ignored.
        { entryId: r6, position: 4, isDraw: false },
      ],
    }),
    expected: {
      places: {
        [r1]: 1,
        [r2]: 2,
        [r3]: 3,
        [r4]: null,
        [r5]: null,
        [r6]: null,
        [r7]: null,
        [r8]: null,
      },
      warnings: [],
      errors: [],
    },
  },
  {
    name: "combined scratch race: elite + U23 + junior keep order within each category",
    input: emptyInput({
      race: {
        discipline: "scratch",
        categoryIds: ["elite-men", "junior-men"],
        laps: 40,
        trackLengthM: 250,
        riddenDistanceM: 10_000,
        sprintIntervalLaps: null,
        meetingLevel: "national",
        meetingProvince: null,
      },
      startList: [
        rider("rider-01", "u23-men"),
        rider("rider-02", "junior-men"),
        rider("rider-03", "elite-men"),
        rider("rider-04", "u23-men"),
        rider("rider-05", "junior-men"),
        rider("rider-06", "elite-men"),
      ],
      finishOrder: ["rider-01", "rider-02", "rider-03", "rider-04", "rider-05", "rider-06"].map(
        (entryId, i) => ({ entryId, position: i + 1, isDraw: false }),
      ),
    }),
    expected: {
      places: {
        "rider-01": 1,
        "rider-02": 2,
        "rider-03": 3,
        "rider-04": 4,
        "rider-05": 5,
        "rider-06": 6,
      },
      // Elite root group includes U23: 01, 03, 04, 06 → 1..4. Junior: 02, 05 → 1..2.
      categoryPlaces: {
        "rider-01": 1,
        "rider-03": 2,
        "rider-04": 3,
        "rider-06": 4,
        "rider-02": 1,
        "rider-05": 2,
      },
      subClassificationPlaces: {
        "rider-01": 1,
        "rider-04": 2,
        "rider-03": null,
        "rider-06": null,
        "rider-02": null,
        "rider-05": null,
      },
      warnings: [],
      errors: [],
    },
  },
  {
    name: "1500m: national record broken (national flag wins over provincial)",
    input: race1500(119_000, "Province B"),
    expected: record1500("national_broken", 119_000),
  },
  {
    name: "1500m: national record equalled",
    input: race1500(120_000, "Province C"),
    expected: record1500("national_equalled", 120_000),
  },
  {
    name: "1500m: provincial record broken at a national meeting (rider province)",
    input: race1500(121_000, "Province A"),
    expected: record1500("provincial_broken", 121_000),
  },
  {
    name: "1500m: no record for a province without one",
    input: race1500(121_000, "Province C"),
    expected: record1500("none", 121_000),
  },
  {
    name: "1500m: provincial record equalled at a provincial meeting",
    input: race1500(125_000, null, { meetingLevel: "provincial", meetingProvince: "Province A" }),
    expected: record1500("provincial_equalled", 125_000),
  },
  {
    name: "1500m: short distance ridden is not checked against records",
    input: race1500(110_000, "Province A", { riddenDistanceM: 1400 }),
    expected: {
      ...record1500("none", 110_000),
      warnings: ["records_not_checked_distance"],
    },
  },
  {
    name: "1500m: combined race is not checked against records",
    input: race1500(110_000, "Province A", { categoryIds: ["elite-men", "junior-men"] }),
    expected: {
      ...record1500("none", 110_000),
      warnings: ["records_not_checked_combined"],
    },
  },
  {
    name: "1500m: missing winner time blocks provisional",
    input: race1500(null, "Province A"),
    expected: {
      places: { [r1]: 1, [r2]: 2, [r3]: 3 },
      recordFlags: { [r1]: "none" },
      winnerTimes: { [r1]: null },
      warnings: [],
      errors: ["missing_winner_time"],
    },
  },
];
