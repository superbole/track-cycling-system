import type { RaceResponse, Role } from "@tcs/shared";
import { fetchRace, fetchStartList, isApiError, putStartList } from "../api";
import { newIdempotencyKey } from "./idempotency";
import { buildPutEntries, countMissingEligible, initDraft } from "./startListDraft";
import { canEditStartListRows } from "./startListPermissions";

export type BulkRaceOutcome = {
  raceId: string;
  eventNo: number;
  kind: "added" | "unchanged" | "skipped" | "failed";
  added: number;
  message?: string;
};

/**
 * Adds eligible riders who are not yet listed to each open start list.
 *
 * Each race reuses the normal start list save with `seed: true`: the existing order, sides and
 * rider statuses are sent back unchanged and new riders are appended in race-number order. Races
 * are saved one at a time, so a failure on one race does not undo the others.
 */
export async function populateOpenStartLists(
  races: readonly RaceResponse[],
  roles: readonly Role[],
  useRailSides: boolean,
): Promise<BulkRaceOutcome[]> {
  const outcomes: BulkRaceOutcome[] = [];
  for (const listedRace of races) {
    const base = { raceId: listedRace.id, eventNo: listedRace.eventNo };
    try {
      const [race, list] = await Promise.all([
        fetchRace(listedRace.id),
        fetchStartList(listedRace.id),
      ]);
      if (!canEditStartListRows(roles, list.startListClosedAt, race.status)) {
        outcomes.push({ ...base, kind: "skipped", added: 0, message: "Start list is closed." });
        continue;
      }
      const missing = countMissingEligible(list);
      if (missing === 0) {
        outcomes.push({ ...base, kind: "unchanged", added: 0 });
        continue;
      }
      const draft = initDraft(list, useRailSides);
      const entries = buildPutEntries(list, draft, useRailSides);
      await putStartList(race.id, { entries, seed: true }, newIdempotencyKey(), race.version);
      outcomes.push({ ...base, kind: "added", added: missing });
    } catch (error) {
      outcomes.push({
        ...base,
        kind: "failed",
        added: 0,
        message: isApiError(error) ? error.message : "Save failed",
      });
    }
  }
  return outcomes;
}
