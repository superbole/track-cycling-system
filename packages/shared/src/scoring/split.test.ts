import { describe, expect, it } from "vitest";
import {
  scoreRace,
  splitResultsByCategory,
  type ScoreRaceInput,
  type ScoringCategory,
  type ScoringStartListEntry,
} from "./index.js";

const cat = (
  id: string,
  parentCategoryId: string | null = null,
  isSubClassification = false,
): ScoringCategory => ({
  id,
  parentCategoryId,
  isSubClassification,
  recordCategory: null,
  gender: "M",
});

const categories = [cat("elite-men"), cat("u23-men", "elite-men", true), cat("junior-men")];

const entry = (
  entryId: string,
  categoryId: string,
  status: ScoringStartListEntry["status"] = null,
): ScoringStartListEntry => ({
  entryId,
  categoryId,
  status,
  relToPlace: null,
  wbcSequence: null,
});

function scratchInput(): ScoreRaceInput {
  return {
    race: {
      discipline: "scratch",
      categoryIds: ["elite-men", "u23-men", "junior-men"],
      laps: 20,
      trackLengthM: 250,
      riddenDistanceM: 5000,
      sprintIntervalLaps: null,
      meetingLevel: "national",
      meetingProvince: null,
    },
    categories,
    startList: [
      entry("e1", "elite-men"),
      entry("u1", "u23-men"),
      entry("e2", "elite-men"),
      entry("j1", "junior-men"),
      entry("u2", "u23-men"),
      entry("j2", "junior-men", "DNF"),
      entry("e3", "elite-men", "DNS"),
    ],
    sprints: [],
    lapEvents: [],
    finalLapOrder: [],
    finishOrder: [
      { entryId: "e1", position: 1, isDraw: false },
      { entryId: "u1", position: 2, isDraw: true },
      { entryId: "e2", position: 2, isDraw: true },
      { entryId: "j1", position: 4, isDraw: false },
      { entryId: "u2", position: 5, isDraw: false },
    ],
    lappedOrder: [],
    winnerTimeMs: null,
    records: [],
  };
}

describe("splitResultsByCategory (SPEC.md 4.6)", () => {
  it("keeps overall order inside each category, including draws and status rows", () => {
    const input = scratchInput();
    const { results } = scoreRace(input);
    const groups = splitResultsByCategory(
      results,
      input.startList,
      input.categories,
      input.race.categoryIds,
    );

    expect(groups.map((g) => g.categoryId)).toEqual(["elite-men", "junior-men"]);
    const elite = groups[0];
    // Elite + U23 ridden together; DNS sorts after placed riders.
    expect(elite?.entryIds).toEqual(["e1", "u1", "e2", "u2", "e3"]);
    expect(elite?.subClassifications).toEqual([{ categoryId: "u23-men", entryIds: ["u1", "u2"] }]);
    expect(groups[1]?.entryIds).toEqual(["j1", "j2"]);
    expect(groups[1]?.subClassifications).toEqual([]);

    const byId = Object.fromEntries(results.map((r) => [r.entryId, r]));
    // Draw across Elite/U23 for 2nd keeps shared category place.
    expect(byId["u1"]?.categoryPlace).toBe(2);
    expect(byId["e2"]?.categoryPlace).toBe(2);
    expect(byId["u2"]?.categoryPlace).toBe(4);
    expect(byId["u1"]?.subClassificationPlace).toBe(1);
    expect(byId["u2"]?.subClassificationPlace).toBe(2);
    expect(byId["e1"]?.subClassificationPlace).toBeNull();
    expect(byId["j1"]?.categoryPlace).toBe(1);
    // Status riders carry no place.
    expect(byId["j2"]?.categoryPlace).toBeNull();
    expect(byId["e3"]?.categoryPlace).toBeNull();
  });

  it("omits sub-classification groups when no U23 rider is present", () => {
    const input = scratchInput();
    input.startList = [entry("e1", "elite-men")];
    input.finishOrder = [{ entryId: "e1", position: 1, isDraw: false }];
    const { results } = scoreRace(input);
    const groups = splitResultsByCategory(results, input.startList, input.categories);
    expect(groups).toEqual([{ categoryId: "elite-men", entryIds: ["e1"], subClassifications: [] }]);
  });
});
