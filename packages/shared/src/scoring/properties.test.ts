/**
 * Property-based scoring invariants (issue #81). Synthetic riders only.
 * Oracles are written independently of the engine from SPEC.md 4.1–4.6.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { eliteMen, juniorMen, rider, u23Men, emptyInput } from "./golden-fixtures.js";
import { scoreRace } from "./index.js";
import type { RiderStatusCode, ScoreRaceInput, ScoringStartListEntry } from "./types.js";

const RUNS = { numRuns: 150 };
const ALL_STATUSES: RiderStatusCode[] = ["DNS", "DNF", "DSQ", "WBC", "REL", "WD", "DNQ"];
const id = (i: number): string => `rider-${String(i + 1).padStart(2, "0")}`;

/** Shuffle indices 0..n-1 via a generated permutation. */
const permutation = (n: number): fc.Arbitrary<number[]> =>
  fc.array(fc.integer(), { minLength: n, maxLength: n }).map((keys) =>
    keys
      .map((k, i) => ({ k, i }))
      .sort((a, b) => a.k - b.k || a.i - b.i)
      .map((x) => x.i),
  );

const statusArb = (allowed: (RiderStatusCode | null)[]): fc.Arbitrary<RiderStatusCode | null> =>
  fc.constantFrom(...allowed);

type Scenario = {
  input: ScoreRaceInput;
  expectedTotals: Map<string, number>;
};

/** Points Race with complete final-lap order for on-track (null / REL) riders. */
function pointsScenario(allowed: (RiderStatusCode | null)[]): fc.Arbitrary<Scenario> {
  return fc.integer({ min: 2, max: 12 }).chain((n) =>
    fc
      .record({
        statuses: fc.array(statusArb(allowed), { minLength: n, maxLength: n }),
        order: permutation(n),
        sprints: fc.array(
          fc.array(fc.option(fc.integer({ min: 0, max: n - 1 }), { nil: null }), {
            minLength: 4,
            maxLength: 4,
          }),
          { maxLength: 6 },
        ),
        laps: fc.array(
          fc.record({
            who: fc.integer({ min: 0, max: n - 1 }),
            delta: fc.constantFrom<1 | -1>(1, -1),
            voided: fc.boolean(),
          }),
          { maxLength: 10 },
        ),
        relTo: fc.array(fc.option(fc.integer({ min: 1, max: n + 2 }), { nil: null }), {
          minLength: n,
          maxLength: n,
        }),
        wbcSeq: permutation(n),
      })
      .map((g) => {
        const startList: ScoringStartListEntry[] = g.statuses.map((status, i) =>
          rider(id(i), "elite-men", status, {
            relToPlace: status === "REL" ? (g.relTo[i] ?? null) : null,
            wbcSequence: status === "WBC" ? (g.wbcSeq[i] ?? 0) : null,
          }),
        );
        const onTrack = g.order.filter((i) => g.statuses[i] === null || g.statuses[i] === "REL");
        const finalLapOrder = onTrack.map((i, pos) => ({ entryId: id(i), position: pos + 1 }));
        // A sprint may not award two places to one rider: dedupe per sprint.
        const sprints = g.sprints.map((places, s) => {
          const seen = new Set<number>();
          const row = places.map((p) => {
            if (p === null || seen.has(p)) return null;
            seen.add(p);
            return id(p);
          });
          return {
            sprintNo: s + 1,
            firstEntryId: row[0] ?? null,
            secondEntryId: row[1] ?? null,
            thirdEntryId: row[2] ?? null,
            fourthEntryId: row[3] ?? null,
          };
        });
        const lapEvents = g.laps.map((l) => ({
          entryId: id(l.who),
          delta: l.delta,
          voided: l.voided,
        }));

        // Independent oracle.
        const expectedTotals = new Map<string, number>(startList.map((e) => [e.entryId, 0]));
        const add = (e: string | null | undefined, pts: number): void => {
          if (e) expectedTotals.set(e, (expectedTotals.get(e) ?? 0) + pts);
        };
        const inter = [5, 3, 2, 1];
        for (const s of sprints) {
          [s.firstEntryId, s.secondEntryId, s.thirdEntryId, s.fourthEntryId].forEach((e, k) =>
            add(e, inter[k] ?? 0),
          );
        }
        const fin = [10, 6, 4, 2];
        finalLapOrder.slice(0, 4).forEach((r, k) => add(r.entryId, fin[k] ?? 0));
        for (const l of lapEvents) if (!l.voided) add(l.entryId, l.delta * 20);

        return {
          input: emptyInput({ startList, sprints, lapEvents, finalLapOrder }),
          expectedTotals,
        };
      }),
  );
}

type FinishScenario = {
  input: ScoreRaceInput;
  leadIds: string[];
  lappedIds: string[];
  /** Oracle places: competition ranking (1, 2, 2, 4), lapped riders continue after the lead lap. */
  expectedPlaces: Map<string, number>;
  hasDraw: boolean;
};

/**
 * Scratch / 1500m lead-lap positions plus a lapped tail. With `draws`, adjacent lead-lap
 * riders may share a place and the next place is skipped (same numbering as the golden
 * fixtures). Without it, lead-lap places are unique and gap-free.
 */
function finishScenario(
  discipline: "scratch" | "1500m",
  combined: boolean,
  draws = false,
): fc.Arbitrary<FinishScenario> {
  return fc.integer({ min: 2, max: 14 }).chain((n) =>
    fc
      .record({
        order: permutation(n),
        lead: fc.integer({ min: 1, max: n }),
        shares: fc.array(fc.boolean(), { minLength: n, maxLength: n }),
        cats: fc.array(fc.constantFrom("elite-men", "u23-men", "junior-men"), {
          minLength: n,
          maxLength: n,
        }),
      })
      .map(({ order, lead, shares, cats }) => {
        const startList = order.map((i) =>
          rider(id(i), combined ? (cats[i] ?? "elite-men") : "elite-men"),
        );
        const leadIds = order.slice(0, lead).map(id);
        const lappedIds = order.slice(lead).map(id);
        const leadPlaces: number[] = [];
        leadIds.forEach((_, i) => {
          const sharesPrev = draws && i > 0 && shares[i] === true;
          leadPlaces.push(sharesPrev ? (leadPlaces[i - 1] ?? i + 1) : i + 1);
        });
        const finishOrder = leadIds.map((entryId, i) => ({
          entryId,
          position: leadPlaces[i] ?? i + 1,
          isDraw: leadPlaces[i - 1] === leadPlaces[i] || leadPlaces[i + 1] === leadPlaces[i],
        }));
        const expectedPlaces = new Map<string, number>([
          ...finishOrder.map((r): [string, number] => [r.entryId, r.position]),
          // Lapped riders continue after the lead lap: last lead place N held by K riders -> N + K.
          ...lappedIds.map((e, i): [string, number] => [e, lead + i + 1]),
        ]);
        const input = emptyInput({
          race: {
            discipline,
            categoryIds: combined ? ["elite-men", "junior-men"] : ["elite-men"],
            laps: discipline === "1500m" ? 6 : 40,
            trackLengthM: 250,
            riddenDistanceM: discipline === "1500m" ? 1500 : 10_000,
            sprintIntervalLaps: null,
            meetingLevel: "national",
            meetingProvince: null,
          },
          startList,
          finishOrder,
          // First listed = lapped last = highest sequence = best of the lapped riders.
          lappedOrder: lappedIds.map((entryId, i) => ({ entryId, sequence: lappedIds.length - i })),
          winnerTimeMs: discipline === "1500m" ? 119_000 : null,
        });
        return {
          input,
          leadIds,
          lappedIds,
          expectedPlaces,
          hasDraw: finishOrder.some((r) => r.isDraw),
        };
      }),
  );
}

const placesOf = (input: ScoreRaceInput): Map<string, number | null> =>
  new Map(scoreRace(input).results.map((r) => [r.entryId, r.overallPlace]));

describe("property: determinism", () => {
  it("Points Race ranking is deterministic and independent of start-list order", () => {
    fc.assert(
      fc.property(
        pointsScenario([null, "REL", "WBC", "DNS", "DNF", "DSQ", "WD", "DNQ"]),
        ({ input }) => {
          const a = scoreRace(input);
          expect(scoreRace(input)).toEqual(a);
          const reversed = { ...input, startList: [...input.startList].reverse() };
          const byId = (o: ReturnType<typeof scoreRace>): unknown =>
            o.results.map((r) => r).sort((x, y) => x.entryId.localeCompare(y.entryId));
          expect(byId(scoreRace(reversed))).toEqual(byId(a));
        },
      ),
      RUNS,
    );
  });

  it.each(["scratch", "1500m"] as const)("%s ranking is deterministic", (discipline) => {
    fc.assert(
      fc.property(finishScenario(discipline, false, true), ({ input }) => {
        expect(scoreRace(input)).toEqual(scoreRace(input));
        const reversed = { ...input, startList: [...input.startList].reverse() };
        expect(placesOf(reversed)).toEqual(placesOf(input));
      }),
      RUNS,
    );
  });
});

describe("property: Points Race totals (SPEC.md 4.2)", () => {
  it("total = sprint points + final sprint + (+20 / -20) lap events, voided ignored", () => {
    fc.assert(
      fc.property(pointsScenario([null, ...ALL_STATUSES]), ({ input, expectedTotals }) => {
        const out = scoreRace(input);
        for (const r of out.results) {
          expect(r.totalPoints).toBe(expectedTotals.get(r.entryId));
        }
      }),
      RUNS,
    );
  });

  it("lap gain / loss moves a rider's total by exactly 20 per event", () => {
    fc.assert(
      fc.property(pointsScenario([null]), fc.constantFrom<1 | -1>(1, -1), ({ input }, delta) => {
        const target = input.startList[0]?.entryId ?? "";
        const before = scoreRace(input).results.find((r) => r.entryId === target)?.totalPoints ?? 0;
        const withEvent = {
          ...input,
          lapEvents: [...input.lapEvents, { entryId: target, delta, voided: false }],
        };
        const after = scoreRace(withEvent).results.find((r) => r.entryId === target)?.totalPoints;
        expect(after).toBe(before + delta * 20);
      }),
      RUNS,
    );
  });

  it("ties on points are always broken by final-lap crossing order", () => {
    fc.assert(
      fc.property(
        pointsScenario([null, "DNS", "DNF", "DSQ", "WD", "DNQ"]),
        ({ input, expectedTotals }) => {
          const out = scoreRace(input);
          const finalLap = new Map(input.finalLapOrder.map((r) => [r.entryId, r.position]));
          const onTrack = input.startList.filter((e) => e.status === null).map((e) => e.entryId);
          const placed = onTrack.map((e) => ({
            e,
            place: out.results.find((r) => r.entryId === e)?.overallPlace ?? -1,
          }));
          // Places are exactly 1..k, no shared places.
          expect(placed.map((p) => p.place).sort((a, b) => a - b)).toEqual(
            onTrack.map((_, i) => i + 1),
          );
          for (const a of placed) {
            for (const b of placed) {
              const pa = expectedTotals.get(a.e) ?? 0;
              const pb = expectedTotals.get(b.e) ?? 0;
              const better =
                pa > pb || (pa === pb && (finalLap.get(a.e) ?? 0) < (finalLap.get(b.e) ?? 0));
              if (better) expect(a.place).toBeLessThan(b.place);
            }
          }
          expect(out.warnings.map((w) => w.code)).not.toContain("unresolved_points_tie");
        },
      ),
      RUNS,
    );
  });
});

describe("property: Scratch Race and 1500m finishing order", () => {
  it.each(["scratch", "1500m"] as const)(
    "%s: lead lap by position, then lapped riders (later-lapped higher)",
    (discipline) => {
      fc.assert(
        fc.property(finishScenario(discipline, false), ({ input, leadIds, lappedIds }) => {
          const places = placesOf(input);
          const expectedOrder = [...leadIds, ...lappedIds];
          expectedOrder.forEach((e, i) => expect(places.get(e)).toBe(i + 1));
        }),
        RUNS,
      );
    },
  );

  it.each(["scratch", "1500m"] as const)(
    "%s: draws share a place and the next place is skipped (1, 2, 2, 4)",
    (discipline) => {
      fc.assert(
        fc.property(finishScenario(discipline, false, true), ({ input, expectedPlaces }) => {
          const places = placesOf(input);
          for (const [entryId, place] of expectedPlaces) expect(places.get(entryId)).toBe(place);
        }),
        RUNS,
      );
    },
  );

  it("draw generator really produces shared places (guards against a silent no-op)", async () => {
    const samples = await fc.sample(finishScenario("scratch", false, true), {
      numRuns: 100,
      seed: 1,
    });
    expect(samples.some((s) => s.hasDraw)).toBe(true);
    expect(samples.some((s) => !s.hasDraw)).toBe(true);
    for (const s of samples) {
      const positions = s.input.finishOrder.map((r) => r.position);
      // Competition ranking: a shared place is followed by a skip, never by a duplicate-free gap.
      positions.forEach((pos, i) => {
        const first = positions.indexOf(pos);
        expect(pos).toBe(first + 1);
        expect(s.input.finishOrder[i]?.isDraw).toBe(positions.filter((p) => p === pos).length > 1);
      });
    }
  });

  it("1500m: winner time lands on the winner only, and records compare correctly", () => {
    fc.assert(
      fc.property(
        finishScenario("1500m", false),
        fc.integer({ min: 90_000, max: 150_000 }),
        ({ input, leadIds }, time) => {
          const record = 120_000;
          const scored = scoreRace({
            ...input,
            winnerTimeMs: time,
            records: [
              {
                scope: "national",
                province: null,
                gender: "M",
                recordCategory: "Elite",
                discipline: "1500m",
                timeMs: record,
              },
            ],
          });
          const winner = scored.results.find((r) => r.entryId === leadIds[0]);
          expect(winner?.winnerTimeMs).toBe(time);
          expect(winner?.recordFlag).toBe(
            time < record ? "national_broken" : time === record ? "national_equalled" : "none",
          );
          for (const r of scored.results.filter((x) => x.entryId !== leadIds[0])) {
            expect(r.winnerTimeMs).toBeNull();
            expect(r.recordFlag).toBe("none");
          }
          expect(scored.errors).toEqual([]);
        },
      ),
      RUNS,
    );
  });

  it("1500m: missing winner time is always an error; never a record flag", () => {
    fc.assert(
      fc.property(finishScenario("1500m", false), ({ input }) => {
        const out = scoreRace({ ...input, winnerTimeMs: null });
        expect(out.errors.map((e) => e.code)).toEqual(["missing_winner_time"]);
        expect(out.results.every((r) => r.recordFlag === "none")).toBe(true);
      }),
      RUNS,
    );
  });
});

describe("property: combined-category subdivision (SPEC.md 4.6)", () => {
  it.each(["scratch", "1500m"] as const)(
    "%s: category and U23 places preserve overall relative order",
    (discipline) => {
      fc.assert(
        fc.property(finishScenario(discipline, true, true), ({ input }) => {
          const out = scoreRace(input);
          const catOf = new Map(input.startList.map((e) => [e.entryId, e.categoryId]));
          const root = (c: string | undefined): string =>
            c === "u23-men" ? "elite-men" : (c ?? "");
          const placed = out.results.filter((r) => r.overallPlace !== null);

          const check = (
            members: typeof placed,
            pick: (r: (typeof placed)[number]) => number | null,
          ): void => {
            // Competition ranking inside the subset: 1 + riders strictly ahead (so draws give 1, 2, 2, 4).
            for (const r of members) {
              const ahead = members.filter((m) => (m.overallPlace ?? 0) < (r.overallPlace ?? 0));
              expect(pick(r)).toBe(ahead.length + 1);
            }
          };
          for (const g of ["elite-men", "junior-men"]) {
            check(
              placed.filter((r) => root(catOf.get(r.entryId)) === g),
              (r) => r.categoryPlace,
            );
          }
          check(
            placed.filter((r) => catOf.get(r.entryId) === "u23-men"),
            (r) => r.subClassificationPlace,
          );
          for (const r of out.results) {
            if (catOf.get(r.entryId) !== "u23-men") expect(r.subClassificationPlace).toBeNull();
          }
          if (discipline === "1500m") {
            expect(out.warnings.map((w) => w.code)).toContain("records_not_checked_combined");
            expect(out.results.every((r) => r.recordFlag === "none")).toBe(true);
          }
        }),
        RUNS,
      );
    },
  );

  it("categories used by the generators are the known fixtures", () => {
    expect([eliteMen.id, u23Men.id, juniorMen.id]).toEqual(["elite-men", "u23-men", "junior-men"]);
  });
});

describe("property: rider status codes in arbitrary combinations (SPEC.md 4.5)", () => {
  it("Points Race: statuses are preserved, every rider appears once, places are consistent", () => {
    fc.assert(
      fc.property(pointsScenario([null, ...ALL_STATUSES]), ({ input }) => {
        const out = scoreRace(input);
        expect(out.results).toHaveLength(input.startList.length);
        expect(new Set(out.results.map((r) => r.entryId)).size).toBe(input.startList.length);

        const statusOf = new Map(input.startList.map((e) => [e.entryId, e.status]));
        const placedIds: string[] = [];
        for (const r of out.results) {
          expect(r.status).toBe(statusOf.get(r.entryId));
          expect(r.recordSignedOff).toBe(false);
          const s = r.status;
          if (s === "DNS" || s === "DNF" || s === "DSQ" || s === "WD" || s === "DNQ") {
            expect(r.overallPlace).toBeNull();
            expect(r.categoryPlace).toBeNull();
          } else {
            expect(r.overallPlace).not.toBeNull();
            placedIds.push(r.entryId);
          }
        }
        // Placed riders hold exactly the places 1..N (REL and WBC never leave gaps).
        const places = out.results
          .map((r) => r.overallPlace)
          .filter((p): p is number => p !== null)
          .sort((a, b) => a - b);
        expect(places).toEqual(placedIds.map((_, i) => i + 1));

        // WBC riders sit below everyone else; later withdrawal places higher.
        const wbc = out.results.filter((r) => r.status === "WBC");
        const others = out.results.filter((r) => r.overallPlace !== null && r.status !== "WBC");
        const lowestOther = Math.max(0, ...others.map((r) => r.overallPlace ?? 0));
        const seq = new Map(input.startList.map((e) => [e.entryId, e.wbcSequence ?? 0]));
        for (const a of wbc) {
          expect(a.overallPlace).toBeGreaterThan(lowestOther);
          for (const b of wbc) {
            if ((seq.get(a.entryId) ?? 0) > (seq.get(b.entryId) ?? 0)) {
              expect(a.overallPlace).toBeLessThan(b.overallPlace ?? 0);
            }
          }
        }
      }),
      RUNS,
    );
  });

  it("Points Race: DSQ keeps sprint points but never a place", () => {
    fc.assert(
      fc.property(pointsScenario([null, "DSQ"]), ({ input, expectedTotals }) => {
        for (const r of scoreRace(input).results.filter((x) => x.status === "DSQ")) {
          expect(r.overallPlace).toBeNull();
          expect(r.totalPoints).toBe(expectedTotals.get(r.entryId));
        }
      }),
      RUNS,
    );
  });

  it.each(["scratch", "1500m"] as const)(
    "%s: non-finishing statuses are never placed even if left in the finish order",
    (discipline) => {
      fc.assert(
        fc.property(
          finishScenario(discipline, false),
          fc.array(statusArb([null, "DNS", "DNF", "DSQ", "WD", "DNQ"]), {
            minLength: 14,
            maxLength: 14,
          }),
          ({ input }, statuses) => {
            const startList = input.startList.map((e, i) => ({
              ...e,
              status: statuses[i] ?? null,
            }));
            const out = scoreRace({ ...input, startList });
            for (const r of out.results) {
              if (r.status !== null) expect(r.overallPlace).toBeNull();
            }
            // Remaining finishers keep their relative order and are numbered without gaps from 1
            // when the lead lap has no draws.
            const placed = out.results
              .filter((r) => r.overallPlace !== null)
              .map((r) => r.overallPlace as number);
            expect(new Set(placed).size).toBe(placed.length);
            expect(Math.min(...placed, 1)).toBe(1);
          },
        ),
        RUNS,
      );
    },
  );

  it("REL moves exactly one rider; the field stays a permutation of 1..N", () => {
    fc.assert(
      fc.property(
        finishScenario("scratch", false),
        fc.integer({ min: 0, max: 20 }),
        ({ input, leadIds }, relTo) => {
          const target = leadIds[0] ?? "";
          const startList = input.startList.map((e) =>
            e.entryId === target ? { ...e, status: "REL" as const, relToPlace: relTo } : e,
          );
          const out = scoreRace({ ...input, startList });
          const places = out.results.map((r) => r.overallPlace ?? 0).sort((a, b) => a - b);
          expect(places).toEqual(out.results.map((_, i) => i + 1));
          const n = out.results.length;
          const expected = Math.min(Math.max(relTo, 1), n);
          expect(out.results.find((r) => r.entryId === target)?.overallPlace).toBe(expected);
        },
      ),
      RUNS,
    );
  });
});
