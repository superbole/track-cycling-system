import type { RaceResponse } from "@tcs/shared";
import { fetchEntries, fetchMeeting, fetchRaces, fetchStartList } from "../api";
import { countMissingEligible } from "./startListDraft";
import type { RaceListSummary, WorkflowData } from "./workflowGuidance";

/** Entry count and per-race start list counts. A failed request leaves that value unknown. */
export async function loadWorkflowExtras(
  races: readonly RaceResponse[],
  meetingId: string,
): Promise<Pick<WorkflowData, "entryCount" | "summaries">> {
  const [entries, lists] = await Promise.all([
    fetchEntries(meetingId).then(
      (result) => result.entries.length,
      () => null,
    ),
    Promise.allSettled(races.map((race) => fetchStartList(race.id))),
  ]);
  const summaries: Record<string, RaceListSummary> = {};
  races.forEach((race, index) => {
    const result = lists[index];
    if (result?.status !== "fulfilled") {
      return;
    }
    const list = result.value;
    summaries[race.id] = {
      eligible: list.eligibleEntryCount,
      listed: list.entries.length,
      missing: countMissingEligible(list),
      closed: list.startListClosedAt != null,
    };
  });
  return { entryCount: entries, summaries };
}

export async function loadMeetingWorkflow(meetingId: string): Promise<WorkflowData> {
  const [meeting, racesList] = await Promise.all([fetchMeeting(meetingId), fetchRaces(meetingId)]);
  const extras = await loadWorkflowExtras(racesList.races, meetingId);
  return { meeting, races: racesList.races, ...extras };
}
