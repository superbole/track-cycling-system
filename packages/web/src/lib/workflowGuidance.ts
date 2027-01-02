import type { MeetingResponse, RaceResponse } from "@tcs/shared";
import { isRaceBeforeStart } from "./startListPermissions";

/** Per-race start list counts used for guidance (loaded from the start list API). */
export type RaceListSummary = {
  /** Entries that meet the race's category and discipline. */
  eligible: number;
  /** Riders already on the list (including WD and DNS rows). */
  listed: number;
  /** Eligible entries not yet on the list. */
  missing: number;
  closed: boolean;
};

export type WorkflowData = {
  meeting: MeetingResponse;
  races: RaceResponse[];
  /** `null` when entries could not be loaded. */
  entryCount: number | null;
  /** Keyed by race id. A race is missing here when its start list could not be loaded. */
  summaries: Record<string, RaceListSummary>;
};

export type WorkflowStepId = "meeting" | "programme" | "entries" | "publish" | "prepare" | "close";

export type WorkflowStep = {
  id: WorkflowStepId;
  title: string;
  detail: string;
  done: boolean;
  /** The first step that is not done. */
  current: boolean;
  href: string | null;
  linkLabel: string | null;
};

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function meetingDetailsComplete(meeting: MeetingResponse): boolean {
  return (
    meeting.name.trim() !== "" &&
    meeting.venue.trim() !== "" &&
    meeting.startDate !== "" &&
    meeting.endDate !== "" &&
    meeting.trackLengthM > 0 &&
    (meeting.level !== "provincial" || Boolean(meeting.province?.trim()))
  );
}

/** Races that will be run: not cancelled. */
export function activeRaces(races: readonly RaceResponse[]): RaceResponse[] {
  return races.filter((race) => race.status !== "cancelled");
}

/** Races whose start list can still be filled by a Race Secretary (before racing, list open). */
export function openStartListRaces(
  races: readonly RaceResponse[],
  summaries: Record<string, RaceListSummary>,
): RaceResponse[] {
  return races.filter((race) => {
    if (!isRaceBeforeStart(race.status) || race.startListClosedAt != null) {
      return false;
    }
    return !summaries[race.id]?.closed;
  });
}

/** Totals for the "add eligible riders to every open start list" action. */
export function bulkPopulatePreview(
  races: readonly RaceResponse[],
  summaries: Record<string, RaceListSummary>,
): { raceCount: number; riderCount: number } {
  let raceCount = 0;
  let riderCount = 0;
  for (const race of openStartListRaces(races, summaries)) {
    const missing = summaries[race.id]?.missing ?? 0;
    if (missing > 0) {
      raceCount += 1;
      riderCount += missing;
    }
  }
  return { raceCount, riderCount };
}

export function buildWorkflowSteps(data: WorkflowData): WorkflowStep[] {
  const { meeting, races, entryCount, summaries } = data;
  const base = `/meetings/${meeting.id}`;
  const active = activeRaces(races);
  const published = Boolean(meeting.publishedAt);

  const beforeStart = active.filter((race) => isRaceBeforeStart(race.status));
  const needingRiders = beforeStart.filter((race) => {
    const summary = summaries[race.id];
    return !summary || summary.listed === 0 || summary.missing > 0;
  });
  const prepared = active.length > 0 && needingRiders.length === 0;
  const stillOpen = beforeStart.filter(
    (race) => race.startListClosedAt == null && !summaries[race.id]?.closed,
  );
  const closedAll = active.length > 0 && stillOpen.length === 0;

  const steps: Omit<WorkflowStep, "current">[] = [
    {
      id: "meeting",
      title: "Check meeting details",
      detail: meetingDetailsComplete(meeting)
        ? "Name, dates, venue and track length are filled in."
        : "Name, dates, venue and track length must be filled in. The System Admin sets these.",
      done: meetingDetailsComplete(meeting),
      href: null,
      linkLabel: null,
    },
    {
      id: "programme",
      title: "Build the programme",
      detail:
        races.length === 0
          ? "Add each race: event number, group, categories and distance."
          : `${plural(races.length, "race", "races")} in the programme.`,
      done: races.length > 0,
      href: `${base}/programme`,
      linkLabel: "Open Programme",
    },
    {
      id: "entries",
      title: "Add entries",
      detail:
        entryCount === null
          ? "Add riders one at a time or import a CSV."
          : entryCount === 0
            ? "No riders yet. Add them one at a time or import a CSV."
            : `${plural(entryCount, "rider", "riders")} entered.`,
      done: (entryCount ?? 0) > 0,
      href: `${base}/entries`,
      linkLabel: "Open Entries",
    },
    {
      id: "publish",
      title: "Publish the programme",
      detail: published
        ? "Published. Distances and programme setup are locked."
        : "Locks distances and programme setup. It does not create start lists.",
      done: published,
      href: `${base}/programme`,
      linkLabel: "Open Programme",
    },
    {
      id: "prepare",
      title: "Prepare start lists",
      detail:
        active.length === 0
          ? "Build the programme first, then add riders to each race's start list."
          : prepared
            ? "Every race has its eligible riders on the start list."
            : `${plural(needingRiders.length, "race still needs", "races still need")} riders. Open a race's Start list and add eligible riders, or add them to all open start lists at once on Programme.`,
      done: prepared,
      href: `${base}/programme`,
      linkLabel: "Open Programme",
    },
    {
      id: "close",
      title: "Close start lists",
      detail:
        active.length === 0
          ? "Close each start list when the order is final."
          : closedAll
            ? "All start lists are closed or racing has started."
            : `${plural(stillOpen.length, "start list is", "start lists are")} still open. Close each one when the order is final.`,
      done: closedAll,
      href: `${base}/programme`,
      linkLabel: "Open Programme",
    },
  ];

  const firstOpen = steps.findIndex((step) => !step.done);
  return steps.map((step, index) => ({ ...step, current: index === firstOpen }));
}
