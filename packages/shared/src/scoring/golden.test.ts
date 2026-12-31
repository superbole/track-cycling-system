import { describe, expect, it } from "vitest";
import { GOLDEN_FIXTURES } from "./golden-fixtures.js";
import { scoreRace } from "./index.js";

describe("golden scoring fixtures (anonymized, issue #81)", () => {
  for (const { name, input, expected } of GOLDEN_FIXTURES) {
    it(name, () => {
      const out = scoreRace(input);
      const byId = new Map(out.results.map((r) => [r.entryId, r]));

      // Every start-list rider appears exactly once.
      expect(out.results).toHaveLength(input.startList.length);
      expect(byId.size).toBe(input.startList.length);

      for (const [id, place] of Object.entries(expected.places)) {
        expect(byId.get(id)?.overallPlace, `overall place ${id}`).toBe(place);
      }
      for (const [id, place] of Object.entries(expected.categoryPlaces ?? {})) {
        expect(byId.get(id)?.categoryPlace, `category place ${id}`).toBe(place);
      }
      for (const [id, place] of Object.entries(expected.subClassificationPlaces ?? {})) {
        expect(byId.get(id)?.subClassificationPlace, `sub place ${id}`).toBe(place);
      }
      for (const [id, pts] of Object.entries(expected.totalPoints ?? {})) {
        expect(byId.get(id)?.totalPoints, `points ${id}`).toBe(pts);
      }
      for (const [id, flag] of Object.entries(expected.recordFlags ?? {})) {
        expect(byId.get(id)?.recordFlag, `record flag ${id}`).toBe(flag);
      }
      for (const [id, time] of Object.entries(expected.winnerTimes ?? {})) {
        expect(byId.get(id)?.winnerTimeMs, `winner time ${id}`).toBe(time);
      }
      expect(out.warnings.map((w) => w.code).sort()).toEqual([...expected.warnings].sort());
      expect(out.errors.map((e) => e.code).sort()).toEqual([...expected.errors].sort());
      for (const r of out.results) expect(r.recordSignedOff).toBe(false);
    });
  }

  it("has no duplicate fixture names", () => {
    const names = GOLDEN_FIXTURES.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
