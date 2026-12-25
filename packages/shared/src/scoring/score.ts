import {
  AFTER_PLACED_NO_PLACE,
  EXCLUDED_FROM_ORDER,
  appendWbcPlaces,
  applyRelegations,
  assignCategoryPlaces,
  isOnTrackStatus,
  type PlacedRider,
} from "./places.js";
import { totalPointsByEntry } from "./points.js";
import { compareWinnerTimeToRecords, isCombinedRace, isFull1500mDistance } from "./records.js";
import type {
  ComputedRaceResult,
  ScoreRaceInput,
  ScoreRaceOutput,
  ScoringFinalLapPosition,
  ScoringIssue,
  ScoringStartListEntry,
} from "./types.js";

function emptyResult(entry: ScoringStartListEntry): ComputedRaceResult {
  return {
    entryId: entry.entryId,
    overallPlace: null,
    categoryPlace: null,
    subClassificationPlace: null,
    totalPoints: null,
    finishOrderFinalLap: null,
    winnerTimeMs: null,
    recordFlag: "none",
    recordSignedOff: false,
    status: entry.status,
  };
}

function finalLapPositionMap(finalLapOrder: ScoringFinalLapPosition[]): Map<string, number> {
  return new Map(finalLapOrder.map((r) => [r.entryId, r.position]));
}

function rankPointsRaceOnTrack(
  onTrack: ScoringStartListEntry[],
  totals: Map<string, number>,
  finalLap: Map<string, number>,
): { placed: PlacedRider[]; unresolvedTies: string[][] } {
  const sorted = [...onTrack].sort((a, b) => {
    const pa = totals.get(a.entryId) ?? 0;
    const pb = totals.get(b.entryId) ?? 0;
    if (pa !== pb) return pb - pa;
    const fa = finalLap.get(a.entryId);
    const fb = finalLap.get(b.entryId);
    if (fa !== undefined && fb !== undefined && fa !== fb) return fa - fb;
    return a.entryId.localeCompare(b.entryId);
  });

  const unresolvedTies: string[][] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      if (a === undefined || b === undefined) continue;
      const pa = totals.get(a.entryId) ?? 0;
      const pb = totals.get(b.entryId) ?? 0;
      if (pa !== pb) break;
      const fa = finalLap.get(a.entryId);
      const fb = finalLap.get(b.entryId);
      if (fa === undefined || fb === undefined) {
        unresolvedTies.push([a.entryId, b.entryId]);
      }
    }
  }

  const placed: PlacedRider[] = sorted.map((entry, index) => ({
    entryId: entry.entryId,
    place: index + 1,
  }));
  return { placed, unresolvedTies };
}

function rankScratchFinishers(input: ScoreRaceInput): PlacedRider[] {
  const lead = [...input.finishOrder].sort((a, b) => a.position - b.position);
  const placed: PlacedRider[] = lead.map((row) => ({
    entryId: row.entryId,
    place: row.position,
  }));

  const maxLeadPlace = placed.reduce((m, r) => Math.max(m, r.place), 0);
  const lapped = [...input.lappedOrder].sort((a, b) => {
    // Last lapped (higher sequence) placed higher.
    if (a.sequence !== b.sequence) return b.sequence - a.sequence;
    return a.entryId.localeCompare(b.entryId);
  });
  let next = maxLeadPlace + 1;
  for (const row of lapped) {
    placed.push({ entryId: row.entryId, place: next });
    next += 1;
  }
  return placed;
}

function missingFinalLapEntryIds(
  startList: ScoringStartListEntry[],
  finalLapOrder: ScoringFinalLapPosition[],
): string[] {
  const present = new Set(finalLapOrder.map((r) => r.entryId));
  return startList
    .filter((e) => isOnTrackStatus(e.status) && !present.has(e.entryId))
    .map((e) => e.entryId)
    .sort();
}

function missingScratchPlaceEntryIds(
  startList: ScoringStartListEntry[],
  placedIds: Set<string>,
): string[] {
  return startList
    .filter((e) => {
      if (EXCLUDED_FROM_ORDER.has(e.status ?? "")) return false;
      if (AFTER_PLACED_NO_PLACE.has(e.status ?? "")) return false;
      if (e.status === "WBC") return false; // engine assigns WBC places
      return !placedIds.has(e.entryId);
    })
    .map((e) => e.entryId)
    .sort();
}

function reportMissingTop3(placed: PlacedRider[], eligibleCount: number): ScoringIssue | null {
  const placedCount = new Set(placed.map((p) => p.entryId)).size;
  const needed = Math.min(3, eligibleCount);
  if (placedCount >= needed) return null;
  const entryIds = [...placed.map((p) => p.entryId)].sort();
  return {
    code: "missing_top_3",
    message:
      placedCount === 0
        ? "Missing top 3 places: no finishers recorded."
        : `Missing top 3 places: only ${placedCount} finisher(s) recorded.`,
    entryIds,
  };
}

function applyPlacesToResults(
  results: Map<string, ComputedRaceResult>,
  placed: PlacedRider[],
): void {
  for (const row of placed) {
    const result = results.get(row.entryId);
    if (result) result.overallPlace = row.place;
  }
}

function applyWinnerTimeAndRecords(
  input: ScoreRaceInput,
  results: Map<string, ComputedRaceResult>,
  errors: ScoringIssue[],
  warnings: ScoringIssue[],
): void {
  const { race, winnerTimeMs } = input;
  const categoryById = new Map(input.categories.map((c) => [c.id, c]));
  const entryById = new Map(input.startList.map((e) => [e.entryId, e]));

  if (race.discipline === "1500m" && winnerTimeMs === null) {
    errors.push({
      code: "missing_winner_time",
      message: "Missing winner's time: required for 1500m before moving to provisional.",
      entryIds: [],
    });
    return;
  }

  if (winnerTimeMs === null) return;

  const winners = [...results.values()].filter((r) => r.overallPlace === 1);
  for (const winner of winners) {
    winner.winnerTimeMs = winnerTimeMs;
  }

  if (race.discipline !== "1500m") return;

  const combined = isCombinedRace(race.categoryIds);
  if (combined) {
    warnings.push({
      code: "records_not_checked_combined",
      message: "Not checked against records: combined race",
      entryIds: winners.map((w) => w.entryId),
    });
    return;
  }

  if (!isFull1500mDistance(race.riddenDistanceM)) {
    warnings.push({
      code: "records_not_checked_distance",
      message: `Not checked against records: distance ridden ${race.riddenDistanceM} m`,
      entryIds: winners.map((w) => w.entryId),
    });
    return;
  }

  for (const winner of winners) {
    const entry = entryById.get(winner.entryId);
    if (!entry) continue;
    const category = categoryById.get(entry.categoryId);
    winner.recordFlag = compareWinnerTimeToRecords({
      timeMs: winnerTimeMs,
      entry,
      category,
      records: input.records,
      meetingLevel: race.meetingLevel,
      meetingProvince: race.meetingProvince,
    });
  }
}

/**
 * Pure scoring entry point. No database, network, or clock access.
 * SPEC.md 4.1–4.6, 8.6.
 */
export function scoreRace(input: ScoreRaceInput): ScoreRaceOutput {
  const errors: ScoringIssue[] = [];
  const warnings: ScoringIssue[] = [];
  const results = new Map<string, ComputedRaceResult>();
  for (const entry of input.startList) {
    results.set(entry.entryId, emptyResult(entry));
  }

  const finalLap = finalLapPositionMap(input.finalLapOrder);
  for (const [entryId, position] of finalLap) {
    const row = results.get(entryId);
    if (row) row.finishOrderFinalLap = position;
  }

  const onTrack = input.startList.filter((e) => isOnTrackStatus(e.status));
  const eligibleForPodium = input.startList.filter((e) => {
    if (EXCLUDED_FROM_ORDER.has(e.status ?? "")) return false;
    if (AFTER_PLACED_NO_PLACE.has(e.status ?? "")) return false;
    return true;
  });

  let placed: PlacedRider[] = [];

  if (input.race.discipline === "points") {
    const scoringIds = input.startList.map((e) => e.entryId);
    const totals = totalPointsByEntry(
      input.sprints,
      input.finalLapOrder,
      input.lapEvents,
      scoringIds,
    );
    for (const [entryId, total] of totals) {
      const row = results.get(entryId);
      // Points are kept for DSQ (sprints stand, #18) and others who scored.
      if (row) row.totalPoints = total;
    }

    const ranked = rankPointsRaceOnTrack(onTrack, totals, finalLap);
    placed = ranked.placed;
    for (const pair of ranked.unresolvedTies) {
      warnings.push({
        code: "unresolved_points_tie",
        message:
          "Points tie cannot be resolved: final-lap order is incomplete. Flag for the commissaires.",
        entryIds: [...pair].sort(),
      });
    }

    const missing = missingFinalLapEntryIds(input.startList, input.finalLapOrder);
    if (missing.length > 0) {
      warnings.push({
        code: "incomplete_final_lap_order",
        message: `Incomplete final-lap order: ${missing.length} rider(s) missing.`,
        entryIds: missing,
      });
    }
  } else {
    placed = rankScratchFinishers(input);
    const placedIds = new Set(placed.map((p) => p.entryId));
    const missing = missingScratchPlaceEntryIds(input.startList, placedIds);
    if (isCombinedRace(input.race.categoryIds) && missing.length > 0) {
      warnings.push({
        code: "missing_combined_places",
        message: `Combined race is missing places for ${missing.length} rider(s).`,
        entryIds: missing,
      });
    }
  }

  placed = applyRelegations(placed, input.startList);
  placed = appendWbcPlaces(placed, input.startList);
  applyPlacesToResults(results, placed);

  const top3 = reportMissingTop3(placed, eligibleForPodium.length);
  if (top3) warnings.push(top3);

  applyWinnerTimeAndRecords(input, results, errors, warnings);

  const resultList = [...results.values()];
  assignCategoryPlaces(resultList, input.startList, input.categories);

  // Stable output: placed riders by place, then DNF/DSQ, then DNS/WD/DNQ.
  resultList.sort((a, b) => {
    if (a.overallPlace !== null && b.overallPlace !== null) {
      return a.overallPlace - b.overallPlace;
    }
    if (a.overallPlace !== null) return -1;
    if (b.overallPlace !== null) return 1;
    const order = (s: string | null): number => {
      if (s === "DNF") return 1;
      if (s === "DSQ") return 2;
      if (s === "DNS") return 3;
      if (s === "WD") return 4;
      if (s === "DNQ") return 5;
      return 6;
    };
    const oa = order(a.status);
    const ob = order(b.status);
    if (oa !== ob) return oa - ob;
    return a.entryId.localeCompare(b.entryId);
  });

  return { results: resultList, errors, warnings };
}
