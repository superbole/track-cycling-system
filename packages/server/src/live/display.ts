import {
  INTERMEDIATE_SPRINT_POINTS,
  type LiveDisplayBranding,
  type LiveDisplayResponse,
  type LiveDisplayRow,
  type RaceResultRow,
} from "@tcs/shared";
import { getBranding } from "../branding/store.js";
import type { SqliteDatabase } from "../db/open.js";
import { listSprints, loadPointsRace, sprintLapsForRace } from "../points-race/store.js";
import { listRacesForMeeting, toRaceResponse } from "../races/store.js";
import { buildRaceResultsResponse } from "../results/store.js";

const FINISHED = new Set(["provisional", "official", "corrected"]);
const UPCOMING = new Set(["scheduled", "start_list"]);
const NEXT_RACES_LIMIT = 6;

/**
 * Pick the race to show: the pinned one, else the lowest-numbered race that is racing,
 * else the highest-numbered race that has results. Cancelled races show only when pinned.
 */
function pickRace<T extends { eventNo: number; status: string }>(
  races: T[],
  pinned: number | undefined,
): T | undefined {
  if (pinned !== undefined) {
    return races.find((r) => r.eventNo === pinned);
  }
  const racing = races.filter((r) => r.status === "racing").sort((a, b) => a.eventNo - b.eventNo);
  if (racing[0]) {
    return racing[0];
  }
  return races.filter((r) => FINISHED.has(r.status)).sort((a, b) => b.eventNo - a.eventNo)[0];
}

function displayBranding(db: SqliteDatabase, meetingId: string): LiveDisplayBranding {
  const saved = getBranding(db, meetingId);
  return {
    eventName: saved.eventName,
    logoUrl: saved.logoUrl,
    primaryColour: saved.primaryColour,
    accentColour: saved.accentColour,
    primaryTextColour: saved.primaryTextColour,
    sponsors: saved.sponsors.map(({ name, imageUrl }) => ({ name, imageUrl })),
  };
}

/**
 * Public live-screen view of one meeting (SPEC.md 6.5 D). Rows carry public fields
 * only: never CSA ID or internal ids. U23 sub-classifications are not shown in V1.
 */
export function buildLiveDisplay(
  db: SqliteDatabase,
  meeting: { id: string; name: string },
  pinnedEventNo?: number,
): LiveDisplayResponse {
  const races = listRacesForMeeting(db, meeting.id);
  const row = pickRace(races, pinnedEventNo);
  const branding = displayBranding(db, meeting.id);

  const nextRaces = races
    .filter((r) => UPCOMING.has(r.status) && (!row || r.eventNo !== row.eventNo))
    .sort((a, b) => a.eventNo - b.eventNo)
    .slice(0, NEXT_RACES_LIMIT)
    .map((r) => ({
      eventNo: r.eventNo,
      discipline: r.discipline,
      round: r.round,
      raceGroup: r.raceGroup,
      startTime: r.startTime,
      status: r.status,
    }));

  if (!row) {
    return { meetingName: meeting.name, branding, race: null, nextRaces };
  }

  const race = toRaceResponse(row);
  const results = buildRaceResultsResponse(db, row.id);

  const entryInfo = new Map(
    (
      db
        .prepare(
          `SELECT rr.entry_id AS entryId, e.province_or_club AS provinceOrClub, c.name AS categoryName
           FROM RaceResult rr
           JOIN Entry e ON e.id = rr.entry_id
           JOIN Category c ON c.id = e.category_id
           WHERE rr.race_id = ?`,
        )
        .all(row.id) as Array<{ entryId: string; provinceOrClub: string; categoryName: string }>
    ).map((r) => [r.entryId, r]),
  );

  let sprintNo: number | null = null;
  let sprintCount: number | null = null;
  const lastSprintPoints = new Map<string, number>();
  if (row.discipline === "points") {
    sprintCount = sprintLapsForRace(db, loadPointsRace(db, row.id)).length;
    const saved = listSprints(db, row.id).filter((s) =>
      [s.firstEntryId, s.secondEntryId, s.thirdEntryId, s.fourthEntryId].some((id) => id !== null),
    );
    const latest = saved[saved.length - 1];
    if (latest) {
      sprintNo = latest.sprintNo;
      [
        latest.firstEntryId,
        latest.secondEntryId,
        latest.thirdEntryId,
        latest.fourthEntryId,
      ].forEach((entryId, i) => {
        if (entryId) {
          lastSprintPoints.set(entryId, INTERMEDIATE_SPRINT_POINTS[i] ?? 0);
        }
      });
    }
  }

  const toRow = (r: RaceResultRow): LiveDisplayRow => ({
    position: r.overallPlace,
    raceNumber: r.raceNumber,
    name: `${r.firstName} ${r.lastName}`.trim(),
    categoryId: r.categoryId,
    categoryName: entryInfo.get(r.entryId)?.categoryName ?? r.categoryId,
    provinceOrClub: entryInfo.get(r.entryId)?.provinceOrClub ?? "",
    totalPoints: r.totalPoints,
    lastSprintPoints: lastSprintPoints.get(r.entryId) ?? null,
    winnerTimeMs: r.winnerTimeMs,
    status: r.status,
    recordFlag: r.recordFlag,
    recordSignedOff: r.recordSignedOff,
  });

  const split = FINISHED.has(row.status) && race.categories.length > 1;

  return {
    meetingName: meeting.name,
    branding,
    race: {
      eventNo: race.eventNo,
      discipline: race.discipline,
      round: race.round,
      raceGroup: race.raceGroup,
      categories: race.categories,
      distanceValue: race.distanceValue,
      distanceUnit: race.distanceUnit,
      status: race.status,
      cancelReason: race.cancelReason,
      sprintNo,
      sprintCount,
      overall: results.overall.map(toRow),
      categoryGroups: split
        ? results.categories.map((g) => ({
            categoryId: g.categoryId,
            name: g.name,
            rows: g.results.map(toRow),
          }))
        : null,
      recordCheckMessage: results.recordCheck.message,
    },
    nextRaces,
  };
}
