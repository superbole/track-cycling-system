import { randomUUID } from "node:crypto";
import {
  meetingDayCount,
  type CreateRaceInput,
  type RaceResponse,
  type RaceStatus,
  type ReorderRacesInput,
  type ShortenRaceInput,
  type UpdateRaceInput,
  type UpdateRaceStatusInput,
  isRacingRollbackToSchedule,
  resolveDistanceFields,
  validateRiddenDistanceM,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { getMeetingById, type MeetingRow } from "../auth/meetings.js";
import { getCategoryById, listCategories } from "../entries/store.js";
import { assertPointsRaceReadyForProvisional } from "../points-race/provisional.js";
import { assertReadyForProvisional } from "../results/finish-order-store.js";
import { RaceWriteError, isSqliteUniqueConstraint } from "./errors.js";

type RaceRow = {
  id: string;
  meetingId: string;
  eventNo: number;
  day: number | null;
  discipline: "points" | "scratch" | "1500m";
  round: string | null;
  raceGroup: string;
  categories: string;
  distanceValue: number;
  distanceUnit: "m" | "km" | "laps";
  laps: number;
  riddenDistanceM: number;
  sprintIntervalLaps: number | null;
  startTime: string | null;
  status: RaceStatus;
  cancelReason: string | null;
  startListClosedAt: string | null;
  version: number;
};

const RACE_SELECT = `SELECT id, meeting_id AS meetingId, event_no AS eventNo, day,
         discipline, round, race_group AS raceGroup, categories,
         distance_value AS distanceValue, distance_unit AS distanceUnit,
         laps, ridden_distance_m AS riddenDistanceM,
         sprint_interval_laps AS sprintIntervalLaps, start_time AS startTime,
         status, cancel_reason AS cancelReason,
         start_list_closed_at AS startListClosedAt, version
  FROM Race`;

function parseCategories(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("Race.categories is not a JSON list");
  }
  return parsed as string[];
}

export function toRaceResponse(row: RaceRow): RaceResponse {
  return {
    id: row.id,
    meetingId: row.meetingId,
    eventNo: row.eventNo,
    day: row.day,
    discipline: row.discipline,
    round: row.round,
    raceGroup: row.raceGroup,
    categories: parseCategories(row.categories),
    distanceValue: row.distanceValue,
    distanceUnit: row.distanceUnit,
    laps: row.laps,
    riddenDistanceM: row.riddenDistanceM,
    sprintIntervalLaps: row.sprintIntervalLaps,
    startTime: row.startTime,
    status: row.status,
    cancelReason: row.cancelReason,
    startListClosedAt: row.startListClosedAt,
    version: row.version,
  };
}

export function getRaceById(db: SqliteDatabase, raceId: string): RaceRow | undefined {
  return db.prepare(`${RACE_SELECT} WHERE id = ?`).get(raceId) as RaceRow | undefined;
}

export function listRacesForMeeting(db: SqliteDatabase, meetingId: string): RaceRow[] {
  return db
    .prepare(`${RACE_SELECT} WHERE meeting_id = ? ORDER BY event_no ASC`)
    .all(meetingId) as RaceRow[];
}

/** Locks meeting start-list side setting once any race has started (SPEC.md 5.6). */
export function meetingHasStartedRace(db: SqliteDatabase, meetingId: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM Race
       WHERE meeting_id = ?
         AND status IN ('racing', 'provisional', 'official', 'corrected')
       LIMIT 1`,
    )
    .get(meetingId) as { ok: 1 } | undefined;
  return row != null;
}

function assertCategories(db: SqliteDatabase, categoryIds: string[], meeting: MeetingRow): void {
  const allowed = new Set(
    listCategories(db, { meetingLevel: meeting.level }).map((category) => category.id),
  );
  for (const id of categoryIds) {
    if (!allowed.has(id) || !getCategoryById(db, id)) {
      throw new RaceWriteError("unknown_category", 400, `Unknown category: ${id}`);
    }
  }
}

/** The day must be one of the meeting's dates (#516). */
function assertDayInMeeting(day: number | null | undefined, meeting: MeetingRow): void {
  const days = meetingDayCount(meeting);
  if (day != null && day > days) {
    throw new RaceWriteError(
      "day_outside_meeting",
      400,
      `Day ${day} is outside the meeting, which has ${days} day${days === 1 ? "" : "s"}`,
    );
  }
}

function assertProgrammeEditable(meeting: MeetingRow): void {
  if (meeting.publishedAt) {
    throw new RaceWriteError(
      "programme_locked",
      409,
      "Programme cannot be changed after publication",
    );
  }
}

function assertNotRaceLocked(row: RaceRow): void {
  if (row.status === "official" || row.status === "corrected" || row.status === "cancelled") {
    throw new RaceWriteError("race_locked", 409, "Race is locked");
  }
}

function distanceFieldsChanged(
  current: RaceRow,
  patch: {
    distanceValue?: number;
    distanceUnit?: RaceRow["distanceUnit"];
    riddenDistanceM?: number;
    sprintIntervalLaps?: number | null;
  },
): boolean {
  return (
    patch.distanceValue !== undefined ||
    patch.distanceUnit !== undefined ||
    patch.riddenDistanceM !== undefined ||
    patch.sprintIntervalLaps !== undefined
  );
}

function assertRiddenDistanceInBounds(
  riddenDistanceM: number,
  laps: number,
  trackLengthM: number,
): void {
  const message = validateRiddenDistanceM(riddenDistanceM, laps, trackLengthM);
  if (message) {
    throw new RaceWriteError("ridden_distance_out_of_bounds", 400, message);
  }
}

function assertDistancesEditable(meeting: MeetingRow, changingDistance: boolean): void {
  if (!changingDistance) {
    return;
  }
  if (meeting.publishedAt) {
    throw new RaceWriteError(
      "distances_locked",
      409,
      "Race distances cannot be changed after publication",
    );
  }
}

const RACING_STATUSES = new Set<RaceStatus>(["racing", "provisional", "official", "corrected"]);

function assertCancelContextAllowed(
  roles: string[],
  currentStatus: RaceStatus,
  meeting: MeetingRow,
): void {
  if (roles.includes("pc")) {
    return;
  }
  const raceSecretaryOk = roles.includes("race_secretary") && !RACING_STATUSES.has(currentStatus);
  const raceDirectorOk = roles.includes("race_director") && !meeting.publishedAt;
  if (raceSecretaryOk || raceDirectorOk) {
    return;
  }
  if (roles.includes("race_secretary") && RACING_STATUSES.has(currentStatus)) {
    throw new RaceWriteError(
      "cancel_not_allowed",
      403,
      "Race Secretary cannot cancel after racing has started",
    );
  }
  if (roles.includes("race_director") && meeting.publishedAt) {
    throw new RaceWriteError(
      "cancel_not_allowed",
      403,
      "Race Director cannot cancel after publication",
    );
  }
  throw new RaceWriteError("cancel_not_allowed", 403, "Not permitted to cancel this race");
}

export function createRace(
  db: SqliteDatabase,
  meetingId: string,
  input: CreateRaceInput,
): RaceResponse {
  const meeting = getMeetingById(db, meetingId);
  if (!meeting) {
    throw new RaceWriteError("not_found", 404, "Meeting not found");
  }
  assertProgrammeEditable(meeting);
  assertCategories(db, input.categories, meeting);
  assertDayInMeeting(input.day, meeting);

  const distance = resolveDistanceFields(
    input.distanceValue,
    input.distanceUnit,
    meeting.trackLengthM,
    input.riddenDistanceM,
  );
  assertRiddenDistanceInBounds(distance.riddenDistanceM, distance.laps, meeting.trackLengthM);

  const id = randomUUID();
  const now = utcNowIso();
  const round = input.round ?? "Final";
  const day = input.day ?? null;
  const sprintIntervalLaps =
    input.discipline === "points" ? (input.sprintIntervalLaps ?? null) : null;
  const startTime = input.startTime ?? null;
  const categoriesJson = JSON.stringify(input.categories);

  try {
    db.prepare(
      `INSERT INTO Race (
        id, meeting_id, event_no, day, discipline, round, race_group, categories,
        distance_value, distance_unit, laps, ridden_distance_m, sprint_interval_laps,
        start_time, status, cancel_reason, start_list_closed_at,
        final_lap_order_version, finish_order_version, winner_time_version,
        results_version, version, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, 'scheduled', NULL, NULL,
        0, 0, 0, 0, 0, ?, ?
      )`,
    ).run(
      id,
      meetingId,
      input.eventNo,
      day,
      input.discipline,
      round,
      input.raceGroup,
      categoriesJson,
      distance.distanceValue,
      distance.distanceUnit,
      distance.laps,
      distance.riddenDistanceM,
      sprintIntervalLaps,
      startTime,
      now,
      now,
    );
  } catch (error) {
    if (isSqliteUniqueConstraint(error)) {
      throw new RaceWriteError(
        "event_no_taken",
        409,
        "Event number is already used in this meeting",
      );
    }
    throw error;
  }

  const row = getRaceById(db, id);
  if (!row) {
    throw new Error("Race insert failed");
  }
  return toRaceResponse(row);
}

export function applyRaceUpdate(
  db: SqliteDatabase,
  raceId: string,
  expectedVersion: number,
  patch: UpdateRaceInput,
): RaceResponse | null {
  const current = getRaceById(db, raceId);
  if (!current) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  if (current.version !== expectedVersion) {
    return null;
  }

  const meeting = getMeetingById(db, current.meetingId);
  if (!meeting) {
    throw new RaceWriteError("not_found", 404, "Meeting not found");
  }

  assertNotRaceLocked(current);

  const structuralChange =
    patch.eventNo !== undefined ||
    patch.day !== undefined ||
    patch.discipline !== undefined ||
    patch.round !== undefined ||
    patch.raceGroup !== undefined ||
    patch.categories !== undefined ||
    patch.startTime !== undefined;

  if (structuralChange) {
    assertProgrammeEditable(meeting);
  }

  const distancePatch: {
    distanceValue?: number;
    distanceUnit?: RaceRow["distanceUnit"];
    riddenDistanceM?: number;
    sprintIntervalLaps?: number | null;
  } = {};
  if (patch.distanceValue !== undefined) {
    distancePatch.distanceValue = patch.distanceValue;
  }
  if (patch.distanceUnit !== undefined) {
    distancePatch.distanceUnit = patch.distanceUnit;
  }
  if (patch.riddenDistanceM !== undefined) {
    distancePatch.riddenDistanceM = patch.riddenDistanceM;
  }
  if (patch.sprintIntervalLaps !== undefined) {
    distancePatch.sprintIntervalLaps = patch.sprintIntervalLaps;
  }
  const changingDistance = distanceFieldsChanged(current, distancePatch);
  assertDistancesEditable(meeting, changingDistance);

  if (patch.day !== current.day) {
    assertDayInMeeting(patch.day, meeting);
  }

  const nextCategories = patch.categories ?? parseCategories(current.categories);
  if (patch.categories) {
    assertCategories(db, nextCategories, meeting);
  }

  const distanceValue = patch.distanceValue ?? current.distanceValue;
  const distanceUnit = patch.distanceUnit ?? current.distanceUnit;
  const distance = changingDistance
    ? resolveDistanceFields(
        distanceValue,
        distanceUnit,
        meeting.trackLengthM,
        patch.riddenDistanceM,
      )
    : {
        distanceValue: current.distanceValue,
        distanceUnit: current.distanceUnit,
        laps: current.laps,
        riddenDistanceM: patch.riddenDistanceM ?? current.riddenDistanceM,
      };

  if (changingDistance || patch.riddenDistanceM !== undefined) {
    assertRiddenDistanceInBounds(distance.riddenDistanceM, distance.laps, meeting.trackLengthM);
  }

  const discipline = patch.discipline ?? current.discipline;
  let sprintIntervalLaps = current.sprintIntervalLaps;
  if (discipline !== "points") {
    sprintIntervalLaps = null;
  } else if (patch.sprintIntervalLaps !== undefined) {
    sprintIntervalLaps = patch.sprintIntervalLaps;
  } else if (patch.discipline === "points" && current.discipline !== "points") {
    sprintIntervalLaps = null;
  }

  const now = utcNowIso();
  const result = db
    .prepare(
      `UPDATE Race SET
         event_no = ?, day = ?, discipline = ?, round = ?, race_group = ?, categories = ?,
         distance_value = ?, distance_unit = ?, laps = ?, ridden_distance_m = ?,
         sprint_interval_laps = ?, start_time = ?,
         version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
    )
    .run(
      patch.eventNo ?? current.eventNo,
      patch.day !== undefined ? patch.day : current.day,
      discipline,
      patch.round !== undefined ? patch.round : current.round,
      patch.raceGroup ?? current.raceGroup,
      JSON.stringify(nextCategories),
      distance.distanceValue,
      distance.distanceUnit,
      distance.laps,
      distance.riddenDistanceM,
      sprintIntervalLaps,
      patch.startTime !== undefined ? patch.startTime : current.startTime,
      now,
      raceId,
      expectedVersion,
    );

  if (result.changes === 0) {
    return null;
  }

  const updated = getRaceById(db, raceId);
  return updated ? toRaceResponse(updated) : null;
}

/**
 * Reorder the whole programme before publication (#297).
 *
 * The meeting's existing event numbers (sorted ascending, gaps kept) are reassigned to the
 * races in the requested order. Cancelled races take part like any other race and keep their
 * identity; only their position can shift. Races with official/corrected results cannot move.
 * Runs inside the caller's transaction: any failure leaves every race untouched.
 */
export function applyProgrammeReorder(
  db: SqliteDatabase,
  meetingId: string,
  input: ReorderRacesInput,
): { before: RaceResponse[]; after: RaceResponse[] } {
  const meeting = getMeetingById(db, meetingId);
  if (!meeting) {
    throw new RaceWriteError("not_found", 404, "Meeting not found");
  }
  assertProgrammeEditable(meeting);

  const current = listRacesForMeeting(db, meetingId);
  const byId = new Map(current.map((race) => [race.id, race]));
  const requestedIds = input.races.map((item) => item.id);
  if (
    new Set(requestedIds).size !== requestedIds.length ||
    requestedIds.length !== current.length ||
    requestedIds.some((id) => !byId.has(id))
  ) {
    throw new RaceWriteError(
      "programme_conflict",
      409,
      "The programme changed. Reload and try again.",
    );
  }
  for (const item of input.races) {
    if (byId.get(item.id)!.version !== item.version) {
      throw new RaceWriteError(
        "programme_conflict",
        409,
        "The programme changed. Reload and try again.",
      );
    }
  }

  const slots = current.map((race) => race.eventNo);
  const moves = requestedIds
    .map((id, index) => ({ race: byId.get(id)!, eventNo: slots[index]! }))
    .filter((move) => move.race.eventNo !== move.eventNo);
  for (const move of moves) {
    if (move.race.status === "official" || move.race.status === "corrected") {
      throw new RaceWriteError(
        "reorder_invalid",
        409,
        "Races with official results cannot be moved",
      );
    }
  }

  const now = utcNowIso();
  // Park moved races on negative numbers first so the unique (meeting, event_no) index never
  // sees a duplicate part-way through.
  const park = db.prepare(`UPDATE Race SET event_no = -event_no WHERE id = ? AND version = ?`);
  const assign = db.prepare(
    `UPDATE Race SET event_no = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?`,
  );
  for (const move of moves) {
    if (park.run(move.race.id, move.race.version).changes === 0) {
      throw new RaceWriteError(
        "programme_conflict",
        409,
        "The programme changed. Reload and try again.",
      );
    }
  }
  for (const move of moves) {
    if (assign.run(move.eventNo, now, move.race.id, move.race.version).changes === 0) {
      throw new RaceWriteError(
        "programme_conflict",
        409,
        "The programme changed. Reload and try again.",
      );
    }
  }

  return {
    before: current.map(toRaceResponse),
    after: listRacesForMeeting(db, meetingId).map(toRaceResponse),
  };
}

const SHORTEN_ALLOWED_STATUSES = new Set<RaceStatus>(["scheduled", "start_list"]);

export function applyRaceShorten(
  db: SqliteDatabase,
  raceId: string,
  expectedVersion: number,
  input: ShortenRaceInput,
): RaceResponse | null {
  const current = getRaceById(db, raceId);
  if (!current) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  if (current.version !== expectedVersion) {
    return null;
  }

  const meeting = getMeetingById(db, current.meetingId);
  if (!meeting) {
    throw new RaceWriteError("not_found", 404, "Meeting not found");
  }
  if (!meeting.publishedAt) {
    throw new RaceWriteError(
      "shorten_not_allowed",
      409,
      "Use programme edit to change distance before publication",
    );
  }
  if (!SHORTEN_ALLOWED_STATUSES.has(current.status)) {
    throw new RaceWriteError(
      "shorten_race_started",
      409,
      "Race distance can only be shortened before the race starts",
    );
  }
  assertNotRaceLocked(current);

  const distance = resolveDistanceFields(
    input.distanceValue,
    input.distanceUnit,
    meeting.trackLengthM,
    input.riddenDistanceM,
  );
  assertRiddenDistanceInBounds(distance.riddenDistanceM, distance.laps, meeting.trackLengthM);

  if (distance.riddenDistanceM >= current.riddenDistanceM) {
    throw new RaceWriteError(
      "shorten_not_shorter",
      400,
      "New distance must be shorter than the current ridden distance",
    );
  }

  if (
    current.discipline === "points" &&
    current.sprintIntervalLaps != null &&
    distance.laps < current.sprintIntervalLaps
  ) {
    throw new RaceWriteError(
      "shorten_below_sprint_interval",
      422,
      "Points Race cannot be shortened below its sprint interval",
    );
  }

  const now = utcNowIso();
  const result = db
    .prepare(
      `UPDATE Race SET
         distance_value = ?, distance_unit = ?, laps = ?, ridden_distance_m = ?,
         version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
    )
    .run(
      distance.distanceValue,
      distance.distanceUnit,
      distance.laps,
      distance.riddenDistanceM,
      now,
      raceId,
      expectedVersion,
    );

  if (result.changes === 0) {
    return null;
  }

  const updated = getRaceById(db, raceId);
  if (!updated) {
    throw new Error("Race shorten update failed");
  }
  return toRaceResponse(updated);
}

export function applyRaceStatusUpdate(
  db: SqliteDatabase,
  raceId: string,
  expectedVersion: number,
  input: UpdateRaceStatusInput,
  options: {
    roles: string[];
    meeting: MeetingRow;
  },
): RaceResponse | null {
  const current = getRaceById(db, raceId);
  if (!current) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  if (current.version !== expectedVersion) {
    return null;
  }

  // SPEC.md 4.7 rule 3: an official race leaves that state only through reopen.
  if (current.status === "official") {
    throw new RaceWriteError("race_locked", 409, "Official results cannot be changed here");
  }
  if (current.status === "cancelled") {
    throw new RaceWriteError("race_locked", 409, "Race is locked");
  }
  // A reopened race may only go back to provisional, and only the PC does that (SPEC.md 5.6).
  if (current.status === "corrected") {
    if (!options.roles.includes("pc")) {
      throw new RaceWriteError("status_not_allowed", 403, "Only the PC can move a corrected race");
    }
    if (input.status !== "provisional") {
      throw new RaceWriteError(
        "status_not_allowed",
        409,
        "A corrected race can only move back to provisional",
      );
    }
  }

  if (input.status === "cancelled") {
    assertCancelContextAllowed(options.roles, current.status, options.meeting);
  }

  if (isRacingRollbackToSchedule(current.status, input.status) && !options.roles.includes("pc")) {
    throw new RaceWriteError("status_not_allowed", 403, "Not permitted to change race status");
  }

  if (input.status === "provisional" && current.status !== "provisional") {
    // Scratch / 1500m: winner's time and places must be in (SPEC.md 4.3, 4.4).
    assertReadyForProvisional(db, raceId, input.acknowledgeWarnings === true);
    // Points Race: warn when the final-lap order is incomplete (SPEC.md 4.2).
    assertPointsRaceReadyForProvisional(db, raceId, input.acknowledgeWarnings === true);
  }

  const now = utcNowIso();
  const cancelReason = input.status === "cancelled" ? (input.cancelReason ?? null) : null;

  const result = db
    .prepare(
      `UPDATE Race SET
         status = ?, cancel_reason = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
    )
    .run(input.status, cancelReason, now, raceId, expectedVersion);

  if (result.changes === 0) {
    return null;
  }

  const updated = getRaceById(db, raceId);
  return updated ? toRaceResponse(updated) : null;
}
