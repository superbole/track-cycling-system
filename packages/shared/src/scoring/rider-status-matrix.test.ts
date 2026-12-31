import { describe, expect, it } from "vitest";
import {
  scoreRace,
  type Discipline,
  type RiderStatusCode,
  type ScoreRaceInput,
  type ScoringStartListEntry,
} from "./index.js";

const elite = {
  id: "elite-men",
  parentCategoryId: null,
  isSubClassification: false,
  recordCategory: "Elite",
  gender: "M" as const,
};

function row(
  entryId: string,
  status: RiderStatusCode | null = null,
  extras: Partial<ScoringStartListEntry> = {},
): ScoringStartListEntry {
  return {
    entryId,
    categoryId: "elite-men",
    status,
    relToPlace: extras.relToPlace ?? null,
    wbcSequence: extras.wbcSequence ?? null,
  };
}

/** Five riders: 1..3 clean, "x" carries the status under test, 4 clean. */
function input(
  discipline: Discipline,
  startList: ScoringStartListEntry[],
  order: string[],
): ScoreRaceInput {
  const base: ScoreRaceInput = {
    race: {
      discipline,
      categoryIds: ["elite-men"],
      laps: discipline === "1500m" ? 6 : 40,
      trackLengthM: 250,
      riddenDistanceM: discipline === "1500m" ? 1500 : 10_000,
      sprintIntervalLaps: discipline === "points" ? 10 : null,
      meetingLevel: "national",
      meetingProvince: null,
    },
    categories: [elite],
    startList,
    sprints: [],
    lapEvents: [],
    finalLapOrder: [],
    finishOrder: [],
    lappedOrder: [],
    winnerTimeMs: discipline === "1500m" ? 120_000 : null,
    records: [],
  };
  if (discipline === "points") {
    base.finalLapOrder = order.map((entryId, i) => ({ entryId, position: i + 1 }));
  } else {
    base.finishOrder = order.map((entryId, i) => ({ entryId, position: i + 1, isDraw: false }));
  }
  return base;
}

const DISCIPLINES: Discipline[] = ["points", "scratch", "1500m"];

describe.each(DISCIPLINES)("all seven status codes in %s results", (discipline) => {
  const places = (list: ScoringStartListEntry[], order: string[]) => {
    const { results } = scoreRace(input(discipline, list, order));
    return Object.fromEntries(results.map((r) => [r.entryId, r]));
  };

  it.each(["DNS", "WD", "DNQ"] as const)("%s: code kept, no place", (code) => {
    const byId = places([row("1"), row("x", code), row("2")], ["1", "2"]);
    expect(byId["x"]?.overallPlace).toBeNull();
    expect(byId["x"]?.status).toBe(code);
    expect(byId["2"]?.overallPlace).toBe(2);
  });

  it.each(["DNF", "DSQ"] as const)("%s: no place and riders below move up", (code) => {
    const byId = places([row("1"), row("x", code), row("2"), row("3")], ["1", "2", "3"]);
    expect(byId["x"]?.overallPlace).toBeNull();
    expect(byId["x"]?.status).toBe(code);
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["2"]?.overallPlace).toBe(2);
    expect(byId["3"]?.overallPlace).toBe(3);
  });

  it("WBC: takes the last available places, first withdrawn lowest", () => {
    const byId = places(
      [
        row("1"),
        row("w1", "WBC", { wbcSequence: 1 }),
        row("2"),
        row("w2", "WBC", { wbcSequence: 2 }),
      ],
      ["1", "2"],
    );
    expect(byId["2"]?.overallPlace).toBe(2);
    expect(byId["w2"]?.overallPlace).toBe(3);
    expect(byId["w1"]?.overallPlace).toBe(4);
    expect(byId["w1"]?.status).toBe("WBC");
  });

  it("REL: moves down to rel_to_place and keeps the code", () => {
    const byId = places(
      [row("1"), row("x", "REL", { relToPlace: 3 }), row("2"), row("3")],
      ["1", "x", "2", "3"],
    );
    expect(byId["1"]?.overallPlace).toBe(1);
    expect(byId["2"]?.overallPlace).toBe(2);
    expect(byId["x"]?.overallPlace).toBe(3);
    expect(byId["3"]?.overallPlace).toBe(4);
    expect(byId["x"]?.status).toBe("REL");
  });

  it("copies a null status for riders with no code", () => {
    const byId = places([row("1"), row("2")], ["1", "2"]);
    expect(byId["1"]?.status).toBeNull();
  });
});
