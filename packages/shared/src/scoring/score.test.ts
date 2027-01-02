import { describe, expect, it } from "vitest";
import {
  computeLaps,
  defaultSprintIntervalLaps,
  recordEligibility,
  scoreRace,
  sprintLapNumbers,
  type ScoreRaceInput,
  type ScoringCategory,
  type ScoringStartListEntry,
} from "./index.js";

const eliteMen: ScoringCategory = {
  id: "elite-men",
  parentCategoryId: null,
  isSubClassification: false,
  recordCategory: "Elite",
  gender: "M",
};
const u23Men: ScoringCategory = {
  id: "u23-men",
  parentCategoryId: "elite-men",
  isSubClassification: true,
  recordCategory: "Elite",
  gender: "M",
};
const juniorMen: ScoringCategory = {
  id: "junior-men",
  parentCategoryId: null,
  isSubClassification: false,
  recordCategory: "Junior",
  gender: "M",
};

function entry(
  entryId: string,
  categoryId: string,
  status: ScoringStartListEntry["status"] = null,
  extras: Partial<ScoringStartListEntry> = {},
): ScoringStartListEntry {
  const row: ScoringStartListEntry = {
    entryId,
    categoryId,
    status,
    relToPlace: extras.relToPlace ?? null,
    wbcSequence: extras.wbcSequence ?? null,
  };
  if (extras.province !== undefined) {
    row.province = extras.province;
  }
  return row;
}

function baseInput(
  overrides: Partial<ScoreRaceInput> & {
    race?: Partial<ScoreRaceInput["race"]>;
  } = {},
): ScoreRaceInput {
  const { race: raceOverrides, ...rest } = overrides;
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
      ...raceOverrides,
    },
    categories: [eliteMen],
    startList: [],
    sprints: [],
    lapEvents: [],
    finalLapOrder: [],
    finishOrder: [],
    lappedOrder: [],
    winnerTimeMs: null,
    records: [],
    ...rest,
  };
}

describe("laps helpers (SPEC.md 4.1)", () => {
  it("defaults sprint interval by track length", () => {
    expect(defaultSprintIntervalLaps(250)).toBe(10);
    expect(defaultSprintIntervalLaps(333)).toBe(8);
    expect(defaultSprintIntervalLaps(333.33)).toBe(8);
    expect(defaultSprintIntervalLaps(334)).toBe(8);
    expect(defaultSprintIntervalLaps(457)).toBe(5);
  });

  it("computes laps from metres and kilometres", () => {
    expect(computeLaps(10, "km", 250)).toBe(40);
    expect(computeLaps(1500, "m", 250)).toBe(6);
    expect(computeLaps(1500, "m", 457)).toBe(3);
    expect(computeLaps(22, "laps", 457)).toBe(22);
  });

  it("lists sprint laps counting back from the finish", () => {
    expect(sprintLapNumbers(40, 10)).toEqual([10, 20, 30, 40]);
    expect(sprintLapNumbers(22, 5)).toEqual([2, 7, 12, 17, 22]);
  });
});

describe("SPEC.md 8.6 example 1 — Points Race", () => {
  const startList = ["11", "12", "13", "14", "15", "16", "17", "18"].map((id) =>
    entry(id, "elite-men"),
  );

  const example1 = (): ScoreRaceInput =>
    baseInput({
      startList,
      sprints: [
        {
          sprintNo: 1,
          firstEntryId: "11",
          secondEntryId: "12",
          thirdEntryId: "13",
          fourthEntryId: "14",
        },
        {
          sprintNo: 2,
          firstEntryId: "12",
          secondEntryId: "11",
          thirdEntryId: "15",
          fourthEntryId: "13",
        },
        {
          sprintNo: 3,
          firstEntryId: "11",
          secondEntryId: "15",
          thirdEntryId: "12",
          fourthEntryId: "16",
        },
      ],
      lapEvents: [
        { entryId: "16", delta: 1, voided: false },
        { entryId: "14", delta: -1, voided: false },
      ],
      finalLapOrder: [
        { entryId: "15", position: 1 },
        { entryId: "11", position: 2 },
        { entryId: "12", position: 3 },
        { entryId: "13", position: 4 },
        { entryId: "17", position: 5 },
        { entryId: "18", position: 6 },
        { entryId: "16", position: 7 },
        { entryId: "14", position: 8 },
      ],
    });

  it("matches totals and places from the worked example", () => {
    const { results, errors, warnings } = scoreRace(example1());
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);

    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    const expectRow = (id: string, total: number, finalLap: number, place: number) => {
      expect(byId[id]?.totalPoints).toBe(total);
      expect(byId[id]?.finishOrderFinalLap).toBe(finalLap);
      expect(byId[id]?.overallPlace).toBe(place);
    };

    expectRow("16", 21, 7, 1);
    expectRow("11", 19, 2, 2);
    expectRow("15", 15, 1, 3);
    expectRow("12", 14, 3, 4);
    expectRow("13", 5, 4, 5);
    expectRow("17", 0, 5, 6);
    expectRow("18", 0, 6, 7);
    expectRow("14", -19, 8, 8);
  });

  it("derives the final sprint from the final-lap order", () => {
    const { results } = scoreRace(example1());
    // Rider 15: intermediate 2+3=5 + final 10 = 15
    expect(results.find((r) => r.entryId === "15")?.totalPoints).toBe(15);
    // Rider 11: 5+3+5=13 + final 6 = 19
    expect(results.find((r) => r.entryId === "11")?.totalPoints).toBe(19);
  });

  it("breaks equal points by higher final-lap position", () => {
    const { results } = scoreRace(example1());
    const seventeen = results.find((r) => r.entryId === "17");
    const eighteen = results.find((r) => r.entryId === "18");
    expect(seventeen?.totalPoints).toBe(0);
    expect(eighteen?.totalPoints).toBe(0);
    expect(seventeen?.overallPlace).toBe(6);
    expect(eighteen?.overallPlace).toBe(7);
  });

  it("warns when the final-lap order is incomplete", () => {
    const input = example1();
    input.finalLapOrder = input.finalLapOrder.filter(
      (r) => r.entryId !== "17" && r.entryId !== "18",
    );
    const { warnings } = scoreRace(input);
    const incomplete = warnings.find((w) => w.code === "incomplete_final_lap_order");
    expect(incomplete?.entryIds).toEqual(["17", "18"]);
  });

  it("flags unresolved ties when final-lap order cannot break them", () => {
    const input = example1();
    input.finalLapOrder = input.finalLapOrder.filter(
      (r) => r.entryId !== "17" && r.entryId !== "18",
    );
    const { warnings } = scoreRace(input);
    const unresolved = warnings.filter((w) => w.code === "unresolved_points_tie");
    // One warning per tie group (not pairwise).
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]?.entryIds).toEqual(["17", "18"]);
  });
});

describe("SPEC.md 8.6 example 2 — Combined Points Race Elite & U23", () => {
  it("splits overall into category_place and sub_classification_place", () => {
    const input = baseInput({
      race: { categoryIds: ["elite-men", "u23-men"] },
      categories: [eliteMen, u23Men],
      startList: [
        entry("e1", "elite-men"),
        entry("u1", "u23-men"),
        entry("e2", "elite-men"),
        entry("u2", "u23-men"),
      ],
      sprints: [],
      finalLapOrder: [
        { entryId: "e1", position: 1 },
        { entryId: "u1", position: 2 },
        { entryId: "e2", position: 3 },
        { entryId: "u2", position: 4 },
      ],
    });

    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));

    expect(byId["e1"]?.overallPlace).toBe(1);
    expect(byId["e1"]?.categoryPlace).toBe(1);
    expect(byId["e1"]?.subClassificationPlace).toBeNull();

    // U23 2nd overall: 2nd in Elite result, 1st in U23
    expect(byId["u1"]?.overallPlace).toBe(2);
    expect(byId["u1"]?.categoryPlace).toBe(2);
    expect(byId["u1"]?.subClassificationPlace).toBe(1);

    expect(byId["e2"]?.overallPlace).toBe(3);
    expect(byId["e2"]?.categoryPlace).toBe(3);

    expect(byId["u2"]?.overallPlace).toBe(4);
    expect(byId["u2"]?.categoryPlace).toBe(4);
    expect(byId["u2"]?.subClassificationPlace).toBe(2);
  });
});

describe("recordEligibility", () => {
  it("returns the exact on-screen messages, combined first", () => {
    expect(recordEligibility({ categoryIds: ["a"], riddenDistanceM: 1500 })).toEqual({
      status: "checked",
      message: null,
    });
    expect(recordEligibility({ categoryIds: ["a"], riddenDistanceM: 1371 }).message).toBe(
      "Not checked against records: distance ridden 1371 m",
    );
    expect(recordEligibility({ categoryIds: ["a", "b"], riddenDistanceM: 1371 }).status).toBe(
      "not_checked_combined",
    );
  });
});

describe("SPEC.md 8.6 example 3 — 1500m record check", () => {
  const recordMs = 110_000; // 1:50.00

  const singleCategory1500 = (
    winnerTimeMs: number | null,
    extras: Partial<ScoreRaceInput> & {
      race?: Partial<ScoreRaceInput["race"]>;
    } = {},
  ): ScoreRaceInput => {
    const { race: raceOverrides, ...rest } = extras;
    return baseInput({
      race: {
        discipline: "1500m",
        categoryIds: ["elite-men"],
        laps: 6,
        trackLengthM: 250,
        riddenDistanceM: 1500,
        sprintIntervalLaps: null,
        ...raceOverrides,
      },
      startList: [entry("a", "elite-men"), entry("b", "elite-men"), entry("c", "elite-men")],
      finishOrder: [
        { entryId: "a", position: 1, isDraw: false },
        { entryId: "b", position: 2, isDraw: false },
        { entryId: "c", position: 3, isDraw: false },
      ],
      winnerTimeMs,
      records: [
        {
          scope: "national",
          province: null,
          gender: "M",
          recordCategory: "Elite",
          discipline: "1500m",
          timeMs: recordMs,
        },
      ],
      ...rest,
    });
  };

  it("flags national_broken when the winner beats the record", () => {
    const { results, errors } = scoreRace(singleCategory1500(109_800));
    expect(errors).toEqual([]);
    const winner = results.find((r) => r.entryId === "a");
    expect(winner?.winnerTimeMs).toBe(109_800);
    expect(winner?.recordFlag).toBe("national_broken");
    expect(winner?.recordSignedOff).toBe(false);
  });

  it("flags national_equalled on an exact tie", () => {
    const { results } = scoreRace(singleCategory1500(110_000));
    expect(results.find((r) => r.entryId === "a")?.recordFlag).toBe("national_equalled");
  });

  it("leaves record_flag none when slower than the record", () => {
    const { results } = scoreRace(singleCategory1500(110_001));
    expect(results.find((r) => r.entryId === "a")?.recordFlag).toBe("none");
  });

  it("does not check records when ridden distance is not a full 1500 m", () => {
    const { results, warnings } = scoreRace(
      singleCategory1500(100_000, {
        race: {
          trackLengthM: 457,
          laps: 3,
          riddenDistanceM: 1371,
        },
      }),
    );
    expect(results.find((r) => r.entryId === "a")?.recordFlag).toBe("none");
    expect(warnings.find((w) => w.code === "records_not_checked_distance")?.message).toContain(
      "1371",
    );
  });

  it("does not check records in a combined Elite + Junior race", () => {
    const { results, warnings } = scoreRace(
      singleCategory1500(109_800, {
        race: { categoryIds: ["elite-men", "junior-men"] },
        categories: [eliteMen, juniorMen],
        startList: [entry("a", "elite-men"), entry("b", "junior-men"), entry("c", "elite-men")],
      }),
    );
    expect(results.every((r) => r.recordFlag === "none")).toBe(true);
    expect(warnings.find((w) => w.code === "records_not_checked_combined")?.message).toContain(
      "combined race",
    );
  });

  it("treats Elite with U23 as combined (no records) until the TD answers", () => {
    const { results, warnings } = scoreRace(
      singleCategory1500(109_800, {
        race: { categoryIds: ["elite-men", "u23-men"] },
        categories: [eliteMen, u23Men],
        startList: [entry("a", "elite-men"), entry("b", "u23-men"), entry("c", "elite-men")],
      }),
    );
    expect(results.every((r) => r.recordFlag === "none")).toBe(true);
    expect(warnings.some((w) => w.code === "records_not_checked_combined")).toBe(true);
  });

  it("gives both drawers for first the winner time and the same record flag", () => {
    const { results } = scoreRace(
      singleCategory1500(109_800, {
        finishOrder: [
          { entryId: "a", position: 1, isDraw: true },
          { entryId: "b", position: 1, isDraw: true },
          { entryId: "c", position: 3, isDraw: false },
        ],
      }),
    );
    const a = results.find((r) => r.entryId === "a");
    const b = results.find((r) => r.entryId === "b");
    expect(a?.overallPlace).toBe(1);
    expect(b?.overallPlace).toBe(1);
    expect(a?.winnerTimeMs).toBe(109_800);
    expect(b?.winnerTimeMs).toBe(109_800);
    expect(a?.recordFlag).toBe("national_broken");
    expect(b?.recordFlag).toBe("national_broken");
  });

  it("blocks provisional with an error when the winner's time is missing", () => {
    const { errors, warnings } = scoreRace(singleCategory1500(null));
    expect(errors).toEqual([expect.objectContaining({ code: "missing_winner_time" })]);
    expect(warnings.every((w) => w.code !== "missing_winner_time")).toBe(true);
  });

  it("prefers the national flag when both national and provincial are beaten", () => {
    const { results } = scoreRace(
      singleCategory1500(109_800, {
        startList: [
          entry("a", "elite-men", null, { province: "GP" }),
          entry("b", "elite-men"),
          entry("c", "elite-men"),
        ],
        records: [
          {
            scope: "national",
            province: null,
            gender: "M",
            recordCategory: "Elite",
            discipline: "1500m",
            timeMs: recordMs,
          },
          {
            scope: "provincial",
            province: "GP",
            gender: "M",
            recordCategory: "Elite",
            discipline: "1500m",
            timeMs: 112_000,
          },
        ],
      }),
    );
    expect(results.find((r) => r.entryId === "a")?.recordFlag).toBe("national_broken");
  });
});

describe("SPEC.md 8.6 example 4 — Scratch Race draw", () => {
  it("shares places for a draw (1, 2, 2, 4)", () => {
    const input = baseInput({
      race: {
        discipline: "scratch",
        categoryIds: ["elite-men"],
        laps: 40,
        riddenDistanceM: 10_000,
        sprintIntervalLaps: null,
      },
      startList: [
        entry("21", "elite-men"),
        entry("22", "elite-men"),
        entry("23", "elite-men"),
        entry("24", "elite-men"),
      ],
      finishOrder: [
        { entryId: "21", position: 1, isDraw: false },
        { entryId: "22", position: 2, isDraw: true },
        { entryId: "23", position: 2, isDraw: true },
        { entryId: "24", position: 4, isDraw: false },
      ],
    });

    const { results, errors } = scoreRace(input);
    expect(errors).toEqual([]);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["21"]?.overallPlace).toBe(1);
    expect(byId["22"]?.overallPlace).toBe(2);
    expect(byId["23"]?.overallPlace).toBe(2);
    expect(byId["24"]?.overallPlace).toBe(4);
  });

  it("warns listing missing riders when a combined scratch only has top 3", () => {
    const ids = Array.from({ length: 10 }, (_, i) => String(i + 1));
    const input = baseInput({
      race: {
        discipline: "scratch",
        categoryIds: ["elite-men", "u23-men"],
        laps: 40,
        riddenDistanceM: 10_000,
        sprintIntervalLaps: null,
      },
      categories: [eliteMen, u23Men],
      startList: ids.map((id, i) => entry(id, i % 2 === 0 ? "elite-men" : "u23-men")),
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
        { entryId: "3", position: 3, isDraw: false },
      ],
    });

    const { warnings } = scoreRace(input);
    const missing = warnings.find((w) => w.code === "missing_combined_places");
    expect(missing?.entryIds).toEqual(["10", "4", "5", "6", "7", "8", "9"]);
  });
});

describe("rider statuses (SPEC.md 4.5) and V1 defaults from #18", () => {
  it("keeps DNS, WD, DNQ out of the order with no place", () => {
    const input = baseInput({
      race: {
        discipline: "scratch",
        sprintIntervalLaps: null,
      },
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men", "DNS"),
        entry("3", "elite-men", "WD"),
        entry("4", "elite-men", "DNQ"),
        entry("5", "elite-men"),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "5", position: 2, isDraw: false },
      ],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["5"]?.overallPlace).toBe(2);
    expect(byId["2"]?.overallPlace).toBeNull();
    expect(byId["3"]?.overallPlace).toBeNull();
    expect(byId["4"]?.overallPlace).toBeNull();
  });

  it("lists DNF and DSQ after placed riders with no place; DSQ sprints stand", () => {
    const input = baseInput({
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men", "DSQ"),
        entry("3", "elite-men", "DNF"),
        entry("4", "elite-men"),
      ],
      sprints: [
        {
          sprintNo: 1,
          firstEntryId: "2",
          secondEntryId: "1",
          thirdEntryId: "4",
          fourthEntryId: null,
        },
      ],
      finalLapOrder: [
        { entryId: "1", position: 1 },
        { entryId: "4", position: 2 },
      ],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["2"]?.totalPoints).toBe(5); // sprint stands
    expect(byId["2"]?.overallPlace).toBeNull();
    expect(byId["3"]?.overallPlace).toBeNull();
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["4"]?.overallPlace).toBe(2);
    const order = results.map((r) => r.entryId);
    expect(order.indexOf("1")).toBeLessThan(order.indexOf("2"));
    expect(order.indexOf("4")).toBeLessThan(order.indexOf("3"));
  });

  it("places WBC after on-track riders; first withdrawn is lowest", () => {
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men"),
        entry("w1", "elite-men", "WBC", { wbcSequence: 1 }),
        entry("w2", "elite-men", "WBC", { wbcSequence: 2 }),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
      ],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["2"]?.overallPlace).toBe(2);
    expect(byId["w2"]?.overallPlace).toBe(3); // withdrawn later → higher
    expect(byId["w1"]?.overallPlace).toBe(4); // withdrawn first → lowest
  });

  it("applies REL to the final result only", () => {
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men", "REL", { relToPlace: 4 }),
        entry("3", "elite-men"),
        entry("4", "elite-men"),
        entry("5", "elite-men"),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
        { entryId: "3", position: 3, isDraw: false },
        { entryId: "4", position: 4, isDraw: false },
        { entryId: "5", position: 5, isDraw: false },
      ],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["3"]?.overallPlace).toBe(2);
    expect(byId["4"]?.overallPlace).toBe(3);
    expect(byId["2"]?.overallPlace).toBe(4);
    expect(byId["5"]?.overallPlace).toBe(5);
  });

  it("places lapped riders after the lead lap; last lapped higher", () => {
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men"),
        entry("l1", "elite-men"),
        entry("l2", "elite-men"),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
      ],
      lappedOrder: [
        { entryId: "l1", sequence: 1 },
        { entryId: "l2", sequence: 2 },
      ],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["2"]?.overallPlace).toBe(2);
    expect(byId["l2"]?.overallPlace).toBe(3);
    expect(byId["l1"]?.overallPlace).toBe(4);
  });
});

describe("missing top 3 reporting", () => {
  it("reports all finishers when fewer than three finish", () => {
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [entry("1", "elite-men"), entry("2", "elite-men"), entry("3", "elite-men", "DNS")],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
      ],
    });
    // Only 2 eligible finishers exist (3 is DNS), so top 3 cannot be filled —
    // needed = min(3, 2) = 2, and we have 2 → no warning.
    const ok = scoreRace(input);
    expect(ok.warnings.some((w) => w.code === "missing_top_3")).toBe(false);

    const short = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [entry("1", "elite-men"), entry("2", "elite-men"), entry("3", "elite-men")],
      finishOrder: [{ entryId: "1", position: 1, isDraw: false }],
    });
    const { warnings } = scoreRace(short);
    const top3 = warnings.find((w) => w.code === "missing_top_3");
    expect(top3?.entryIds).toEqual(["1"]);
  });
});

describe("WBC in a Points Race keeps points but places after on-track riders", () => {
  it("places a high-points WBC after lower-points finishers", () => {
    const input = baseInput({
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men"),
        entry("w", "elite-men", "WBC", { wbcSequence: 1 }),
      ],
      sprints: [
        {
          sprintNo: 1,
          firstEntryId: "w",
          secondEntryId: "1",
          thirdEntryId: "2",
          fourthEntryId: null,
        },
      ],
      finalLapOrder: [
        { entryId: "1", position: 1 },
        { entryId: "2", position: 2 },
      ],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["w"]?.totalPoints).toBe(5);
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["2"]?.overallPlace).toBe(2);
    expect(byId["w"]?.overallPlace).toBe(3);
  });
});

describe("final sprint skips riders out of the race (#496)", () => {
  it.each(["DNS", "WD", "DNQ", "DNF", "DSQ", "WBC"] as const)(
    "%s left first in the final-lap order scores nothing and shifts no award",
    (status) => {
      const ids = ["x", "1", "2", "3", "4", "5"];
      const { results } = scoreRace(
        baseInput({
          startList: ids.map((id) => entry(id, "elite-men", id === "x" ? status : null)),
          finalLapOrder: ids.map((entryId, i) => ({ entryId, position: i + 1 })),
        }),
      );
      const points = Object.fromEntries(results.map((r) => [r.entryId, r.totalPoints]));
      expect(points).toEqual({ x: 0, "1": 10, "2": 6, "3": 4, "4": 2, "5": 0 });
    },
  );

  it("a relegated rider still scores the final sprint", () => {
    const { results } = scoreRace(
      baseInput({
        startList: [entry("r", "elite-men", "REL", { relToPlace: 2 }), entry("1", "elite-men")],
        finalLapOrder: [
          { entryId: "r", position: 1 },
          { entryId: "1", position: 2 },
        ],
      }),
    );
    expect(results.find((r) => r.entryId === "r")?.totalPoints).toBe(10);
  });
});

describe("review fixes — provincial records by rider province", () => {
  const recordMs = 110_000;

  it("matches only the winner's own provincial record at a national meeting", () => {
    const input = baseInput({
      race: {
        discipline: "1500m",
        categoryIds: ["elite-men"],
        laps: 6,
        trackLengthM: 250,
        riddenDistanceM: 1500,
        sprintIntervalLaps: null,
        meetingLevel: "national",
      },
      startList: [
        entry("a", "elite-men", null, { province: "GP" }),
        entry("b", "elite-men", null, { province: "WC" }),
        entry("c", "elite-men"),
      ],
      finishOrder: [
        { entryId: "a", position: 1, isDraw: false },
        { entryId: "b", position: 2, isDraw: false },
        { entryId: "c", position: 3, isDraw: false },
      ],
      winnerTimeMs: 109_000,
      records: [
        {
          scope: "provincial",
          province: "WC",
          gender: "M",
          recordCategory: "Elite",
          discipline: "1500m",
          timeMs: recordMs,
        },
        {
          scope: "provincial",
          province: "GP",
          gender: "M",
          recordCategory: "Elite",
          discipline: "1500m",
          timeMs: recordMs,
        },
      ],
    });
    const { results } = scoreRace(input);
    expect(results.find((r) => r.entryId === "a")?.recordFlag).toBe("provincial_broken");
  });

  it("does not match another province's record", () => {
    const input = baseInput({
      race: {
        discipline: "1500m",
        categoryIds: ["elite-men"],
        laps: 6,
        trackLengthM: 250,
        riddenDistanceM: 1500,
        sprintIntervalLaps: null,
        meetingLevel: "national",
      },
      startList: [
        entry("a", "elite-men", null, { province: "GP" }),
        entry("b", "elite-men"),
        entry("c", "elite-men"),
      ],
      finishOrder: [
        { entryId: "a", position: 1, isDraw: false },
        { entryId: "b", position: 2, isDraw: false },
        { entryId: "c", position: 3, isDraw: false },
      ],
      winnerTimeMs: 109_000,
      records: [
        {
          scope: "provincial",
          province: "WC",
          gender: "M",
          recordCategory: "Elite",
          discipline: "1500m",
          timeMs: recordMs,
        },
      ],
    });
    const { results } = scoreRace(input);
    expect(results.find((r) => r.entryId === "a")?.recordFlag).toBe("none");
  });

  it("does not match provincial records when the rider has no province", () => {
    const input = baseInput({
      race: {
        discipline: "1500m",
        categoryIds: ["elite-men"],
        laps: 6,
        trackLengthM: 250,
        riddenDistanceM: 1500,
        sprintIntervalLaps: null,
        meetingLevel: "national",
      },
      startList: [entry("a", "elite-men"), entry("b", "elite-men"), entry("c", "elite-men")],
      finishOrder: [
        { entryId: "a", position: 1, isDraw: false },
        { entryId: "b", position: 2, isDraw: false },
        { entryId: "c", position: 3, isDraw: false },
      ],
      winnerTimeMs: 109_000,
      records: [
        {
          scope: "provincial",
          province: "GP",
          gender: "M",
          recordCategory: "Elite",
          discipline: "1500m",
          timeMs: recordMs,
        },
      ],
    });
    const { results } = scoreRace(input);
    expect(results.find((r) => r.entryId === "a")?.recordFlag).toBe("none");
  });
});

describe("review fixes — lapped places after shared lead-lap draw", () => {
  it("starts the first lapped rider at maxLeadPlace + count sharing that place", () => {
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men"),
        entry("3a", "elite-men"),
        entry("3b", "elite-men"),
        entry("l1", "elite-men"),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
        { entryId: "3a", position: 3, isDraw: true },
        { entryId: "3b", position: 3, isDraw: true },
      ],
      lappedOrder: [{ entryId: "l1", sequence: 1 }],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["2"]?.overallPlace).toBe(2);
    expect(byId["3a"]?.overallPlace).toBe(3);
    expect(byId["3b"]?.overallPlace).toBe(3);
    expect(byId["l1"]?.overallPlace).toBe(5);
  });
});

describe("review fixes — REL edge cases", () => {
  it("warns when REL has no rel_to_place and leaves the rider in place", () => {
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men", "REL", { relToPlace: null }),
        entry("3", "elite-men"),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
        { entryId: "3", position: 3, isDraw: false },
      ],
    });
    const { results, warnings } = scoreRace(input);
    expect(warnings.some((w) => w.code === "rel_missing_place")).toBe(true);
    expect(results.find((r) => r.entryId === "2")?.overallPlace).toBe(2);
  });

  it("clamps rel_to_place past the field and warns", () => {
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men", "REL", { relToPlace: 99 }),
        entry("3", "elite-men"),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
        { entryId: "3", position: 3, isDraw: false },
      ],
    });
    const { results, warnings } = scoreRace(input);
    expect(warnings.some((w) => w.code === "rel_place_clamped")).toBe(true);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["3"]?.overallPlace).toBe(2);
    expect(byId["2"]?.overallPlace).toBe(3);
  });

  it("gives each of several RELs their own rel_to_place, whatever the start-list order", () => {
    // Places are 1,2,3,4,5. Both REL down: 2→4 and 3→5. Each ends exactly
    // where the commissaires put them; one REL does not undo the other.
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [
        entry("1", "elite-men"),
        entry("3", "elite-men", "REL", { relToPlace: 5 }),
        entry("2", "elite-men", "REL", { relToPlace: 4 }),
        entry("4", "elite-men"),
        entry("5", "elite-men"),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
        { entryId: "3", position: 3, isDraw: false },
        { entryId: "4", position: 4, isDraw: false },
        { entryId: "5", position: 5, isDraw: false },
      ],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["4"]?.overallPlace).toBe(2);
    expect(byId["5"]?.overallPlace).toBe(3);
    expect(byId["2"]?.overallPlace).toBe(4);
    expect(byId["3"]?.overallPlace).toBe(5);
  });
});

describe("review fixes — Scratch ignores non-finishing statuses in finishOrder", () => {
  it("excludes a DSQ rider left in finishOrder", () => {
    const input = baseInput({
      race: { discipline: "scratch", sprintIntervalLaps: null },
      startList: [
        entry("1", "elite-men"),
        entry("2", "elite-men", "DSQ"),
        entry("3", "elite-men"),
        entry("4", "elite-men"),
      ],
      finishOrder: [
        { entryId: "1", position: 1, isDraw: false },
        { entryId: "2", position: 2, isDraw: false },
        { entryId: "3", position: 3, isDraw: false },
        { entryId: "4", position: 4, isDraw: false },
      ],
    });
    const { results } = scoreRace(input);
    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["2"]?.overallPlace).toBeNull();
    expect(byId["2"]?.status).toBe("DSQ");
    expect(byId["3"]?.overallPlace).toBe(3);
    expect(byId["4"]?.overallPlace).toBe(4);
  });
});
