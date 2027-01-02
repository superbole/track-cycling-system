import { randomUUID } from "node:crypto";
import { hasStoredResults, rescoreRace } from "../results/rescore.js";
import {
  type PutStartListInput,
  type RaceStatus,
  type RiderStatusCode,
  type StartListResponse,
  type UpdateStartListRiderStatusInput,
  ROLES,
  canPerform,
  permissionForRiderStatus,
  type Role,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { getEntryJoin, toEntryResponse, type EntryJoinRow } from "../entries/store.js";
import { RaceWriteError } from "../races/errors.js";
import { getMeetingById } from "../auth/meetings.js";
import { getRaceById, toRaceResponse } from "../races/store.js";

type StartListRow = {
  id: string;
  raceId: string;
  entryId: string;
  startPosition: number;
  startSide: "rail" | "blue_band" | null;
  status: RiderStatusCode | null;
  statusNote: string | null;
  relToPlace: number | null;
  relSequence: number | null;
  wbcSequence: number | null;
  version: number;
};

const START_LIST_SELECT = `SELECT id, race_id AS raceId, entry_id AS entryId,
         start_position AS startPosition, start_side AS startSide,
         status, status_note AS statusNote, rel_to_place AS relToPlace,
         rel_sequence AS relSequence, wbc_sequence AS wbcSequence, version
  FROM StartListEntry`;

function assertNotRaceLocked(status: RaceStatus): void {
  if (status === "official" || status === "cancelled") {
    throw new RaceWriteError("race_locked", 409, "Race is locked");
  }
}

function assertStartListEditable(startListClosedAt: string | null, roles: readonly Role[]): void {
  if (startListClosedAt == null) {
    return;
  }
  if (roles.includes("pc")) {
    return;
  }
  throw new RaceWriteError("start_list_closed", 409, "Start list is closed");
}

function assertStartListBeforeRacing(status: RaceStatus, roles: readonly Role[]): void {
  // A reopened race counts as started too (SPEC.md 5.6).
  if (status !== "racing" && status !== "provisional" && status !== "corrected") {
    return;
  }
  if (roles.includes("pc")) {
    return;
  }
  throw new RaceWriteError(
    "start_list_race_underway",
    409,
    "Start list cannot be changed while the race is under way",
  );
}

export function startListAuditSnapshot(rows: StartListRow[]): Array<{
  entryId: string;
  startPosition: number;
  startSide: StartListRow["startSide"];
  status: StartListRow["status"];
}> {
  return rows.map((row) => ({
    entryId: row.entryId,
    startPosition: row.startPosition,
    startSide: row.startSide,
    status: row.status,
  }));
}

function entryEligibleForRace(
  entry: EntryJoinRow,
  meetingId: string,
  categoryIds: Set<string>,
  discipline: string,
): boolean {
  if (entry.meetingId !== meetingId) {
    return false;
  }
  if (!categoryIds.has(entry.categoryId)) {
    return false;
  }
  let events: unknown;
  try {
    events = JSON.parse(entry.events);
  } catch {
    return false;
  }
  return Array.isArray(events) && (events as string[]).includes(discipline);
}

function resolvePutStartSide(
  row: PutStartListInput["entries"][number],
  prior: StartListRow | undefined,
  defaultWhenSidesEnabled: StartListRow["startSide"],
): StartListRow["startSide"] {
  if (row.startSide !== undefined) {
    return row.startSide;
  }
  return prior?.startSide ?? defaultWhenSidesEnabled;
}

export function listEligibleEntries(
  db: SqliteDatabase,
  raceId: string,
): { meetingId: string; categoryIds: string[]; discipline: string; entries: EntryJoinRow[] } {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  const set = new Set(toRaceResponse(race).categories);
  const rows = db
    .prepare(
      `SELECT e.id, e.meeting_id AS meetingId, e.rider_id AS riderId,
              e.race_number AS raceNumber, e.category_id AS categoryId,
              e.province_or_club AS provinceOrClub, e.events, e.version,
              r.first_name AS firstName, r.last_name AS lastName, r.gender,
              r.csa_id AS csaId, r.version AS riderVersion
       FROM Entry e
       JOIN Rider r ON r.id = e.rider_id
       WHERE e.meeting_id = ?`,
    )
    .all(race.meetingId) as EntryJoinRow[];
  const eligible = rows.filter((row) =>
    entryEligibleForRace(row, race.meetingId, set, race.discipline),
  );
  return {
    meetingId: race.meetingId,
    categoryIds: [...set],
    discipline: race.discipline,
    entries: eligible,
  };
}

export function listStartListRows(db: SqliteDatabase, raceId: string): StartListRow[] {
  return db
    .prepare(`${START_LIST_SELECT} WHERE race_id = ? ORDER BY start_position ASC`)
    .all(raceId) as StartListRow[];
}

export function getStartListRow(
  db: SqliteDatabase,
  raceId: string,
  entryId: string,
): StartListRow | undefined {
  return db
    .prepare(`${START_LIST_SELECT} WHERE race_id = ? AND entry_id = ?`)
    .get(raceId, entryId) as StartListRow | undefined;
}

/**
 * Role that last changed each row, from the audit log. Saving the whole list raises the version
 * of every row, so the newest of that save and the row's own status change counts.
 */
function rowWriterRoles(db: SqliteDatabase, raceId: string): (rowId: string) => Role | null {
  const writes = db
    .prepare(
      `SELECT entity, entity_id AS entityId, actor_role AS role FROM AuditLog
       WHERE (entity = 'start_list' AND entity_id = ?)
          OR (entity = 'start_list_entry'
              AND entity_id IN (SELECT id FROM StartListEntry WHERE race_id = ?))
       ORDER BY id ASC`,
    )
    .all(raceId, raceId) as { entity: string; entityId: string; role: string }[];
  let listRole: string | undefined;
  const rowRoles = new Map<string, string>();
  for (const write of writes) {
    if (write.entity === "start_list") {
      listRole = write.role;
      rowRoles.clear();
    } else {
      rowRoles.set(write.entityId, write.role);
    }
  }
  return (rowId) => ROLES.find((role) => role === (rowRoles.get(rowId) ?? listRole)) ?? null;
}

export function toStartListResponse(
  db: SqliteDatabase,
  raceId: string,
  includeCsaId: boolean,
): StartListResponse {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  const eligible = listEligibleEntries(db, raceId).entries;
  const rows = listStartListRows(db, raceId);
  const changedBy = rowWriterRoles(db, raceId);
  const entries = rows.map((row) => {
    const entryJoin = getEntryJoin(db, race.meetingId, row.entryId);
    if (!entryJoin) {
      throw new RaceWriteError("not_found", 404, "Entry not found for start list row");
    }
    const entry = toEntryResponse(entryJoin, includeCsaId);
    return {
      id: row.id,
      entryId: row.entryId,
      startPosition: row.startPosition,
      startSide: row.startSide,
      status: row.status,
      statusNote: row.statusNote,
      relToPlace: row.relToPlace,
      version: row.version,
      changedByRole: changedBy(row.id),
      entry,
    };
  });
  return {
    raceId,
    startListClosedAt: race.startListClosedAt,
    eligibleEntryCount: eligible.length,
    entries,
  };
}

function mergeSeedEntries(
  db: SqliteDatabase,
  raceId: string,
  input: PutStartListInput,
): PutStartListInput["entries"] {
  if (!input.seed) {
    return input.entries;
  }
  const eligible = listEligibleEntries(db, raceId).entries;
  const present = new Set(input.entries.map((row) => row.entryId));
  let maxPos = input.entries.reduce((max, row) => Math.max(max, row.startPosition), 0);
  const extra = eligible
    .filter((entry) => !present.has(entry.id))
    .sort((a, b) => a.raceNumber.localeCompare(b.raceNumber, undefined, { numeric: true }))
    .map((entry) => ({
      entryId: entry.id,
      startPosition: ++maxPos,
    }));
  return [...input.entries, ...extra];
}

export function applyStartListPut(
  db: SqliteDatabase,
  raceId: string,
  expectedRaceVersion: number,
  input: PutStartListInput,
  roles: readonly Role[],
  includeCsaId: boolean,
): StartListResponse | null {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  if (!canPerform(roles, "manage_start_list")) {
    throw new RaceWriteError("forbidden", 403, "Not permitted to manage the start list");
  }
  assertNotRaceLocked(race.status);
  assertStartListBeforeRacing(race.status, roles);
  assertStartListEditable(race.startListClosedAt, roles);

  if (race.version !== expectedRaceVersion) {
    return null;
  }

  const meeting = getMeetingById(db, race.meetingId);
  const sidesEnabled = Boolean(meeting?.startListUseRailSides);
  const defaultSide: StartListRow["startSide"] = sidesEnabled ? "rail" : null;

  const categoryIds = new Set(toRaceResponse(race).categories);
  const merged = mergeSeedEntries(db, raceId, input);
  const existingRows = listStartListRows(db, raceId);
  const existingByEntry = new Map(existingRows.map((row) => [row.entryId, row] as const));
  const mergedIds = new Set(merged.map((row) => row.entryId));
  for (const existing of existingRows) {
    if (existing.status != null && !mergedIds.has(existing.entryId) && !roles.includes("pc")) {
      throw new RaceWriteError(
        "start_list_drop_forbidden",
        409,
        "Cannot remove a rider with a status from the start list",
      );
    }
  }

  for (const row of merged) {
    const entryJoin = getEntryJoin(db, race.meetingId, row.entryId);
    if (
      !entryJoin ||
      !entryEligibleForRace(entryJoin, race.meetingId, categoryIds, race.discipline)
    ) {
      throw new RaceWriteError("entry_not_eligible", 400, "Entry is not eligible for this race");
    }
    const existing = existingByEntry.get(row.entryId);
    if (existing && row.version !== undefined && existing.version !== row.version) {
      return null;
    }
  }

  const now = utcNowIso();
  let versionConflict = false;
  // Full replace bumps every row version; concurrent per-row status PATCHes will 409 until retried.
  const applyTx = db.transaction(() => {
    db.prepare(`DELETE FROM StartListEntry WHERE race_id = ?`).run(raceId);
    const insert = db.prepare(
      `INSERT INTO StartListEntry (
         id, race_id, entry_id, start_position, start_side,
         status, status_note, rel_to_place, rel_sequence, wbc_sequence, version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of merged) {
      const prior = existingByEntry.get(row.entryId);
      insert.run(
        prior?.id ?? randomUUID(),
        raceId,
        row.entryId,
        row.startPosition,
        resolvePutStartSide(row, prior, defaultSide),
        prior?.status ?? null,
        prior?.statusNote ?? null,
        prior?.relToPlace ?? null,
        prior?.relSequence ?? null,
        prior?.wbcSequence ?? null,
        (prior?.version ?? 0) + 1,
        now,
        now,
      );
    }
    const raceUpdate = db
      .prepare(
        `UPDATE Race SET
           version = version + 1,
           results_version = results_version + 1,
           updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .run(now, raceId, expectedRaceVersion);
    if (raceUpdate.changes === 0) {
      versionConflict = true;
      return;
    }
    // The PC may add or remove riders after the start, so stored results must follow (#483).
    // With nothing entered yet there is nothing to rescore.
    if (hasStoredResults(db, raceId)) rescoreRace(db, raceId, { bumpVersion: false });
  });

  applyTx();
  if (versionConflict) {
    return null;
  }
  return toStartListResponse(db, raceId, includeCsaId);
}

export function applyStartListClose(
  db: SqliteDatabase,
  raceId: string,
  expectedRaceVersion: number,
  close: boolean,
  roles: readonly Role[],
): ReturnType<typeof toRaceResponse> | null {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  if (!canPerform(roles, "manage_start_list")) {
    throw new RaceWriteError("forbidden", 403, "Not permitted to manage the start list");
  }
  assertNotRaceLocked(race.status);
  assertStartListBeforeRacing(race.status, roles);
  if (race.version !== expectedRaceVersion) {
    return null;
  }
  const alreadyInTargetState =
    (close && race.startListClosedAt != null) || (!close && race.startListClosedAt == null);
  if (alreadyInTargetState) {
    return toRaceResponse(race);
  }
  const now = utcNowIso();
  const closedAt = close ? now : null;
  const result = db
    .prepare(
      `UPDATE Race SET start_list_closed_at = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
    )
    .run(closedAt, now, raceId, expectedRaceVersion);
  if (result.changes === 0) {
    return null;
  }
  const updated = getRaceById(db, raceId);
  return updated ? toRaceResponse(updated) : null;
}

function isBeforeRaceStart(status: RaceStatus): boolean {
  return status === "scheduled" || status === "start_list";
}

const RIDER_STATUS_ACTIONS = [
  "set_dns",
  "set_wd",
  "set_dnq",
  "set_dnf_dsq_wbc",
  "set_rel",
] as const;

function canTouchRiderStatusFields(roles: readonly Role[]): boolean {
  if (roles.includes("pc")) {
    return true;
  }
  if (canPerform(roles, "manage_start_list")) {
    return true;
  }
  return RIDER_STATUS_ACTIONS.some((action) => canPerform(roles, action));
}

function assertStatusContext(
  raceStatus: RaceStatus,
  status: RiderStatusCode | null,
  roles: readonly Role[],
): void {
  if (status === null) {
    return;
  }
  const action = permissionForRiderStatus(status);
  if (!action || !canPerform(roles, action)) {
    throw new RaceWriteError("status_not_allowed", 403, "Not permitted to set this rider status");
  }
  const beforeStartOnly = status === "DNS" || status === "WD" || status === "DNQ";
  if (beforeStartOnly && !isBeforeRaceStart(raceStatus) && !roles.includes("pc")) {
    throw new RaceWriteError(
      "status_before_start_only",
      403,
      "This status may only be set before the race starts",
    );
  }
  const duringRaceOnly =
    status === "DNF" || status === "DSQ" || status === "WBC" || status === "REL";
  if (duringRaceOnly && isBeforeRaceStart(raceStatus) && !roles.includes("pc")) {
    throw new RaceWriteError(
      "status_not_allowed",
      403,
      "This status cannot be set before the race is under way",
    );
  }
}

function assertRiderStatusWriteAllowed(
  raceStatus: RaceStatus,
  row: StartListRow,
  input: UpdateStartListRiderStatusInput,
  roles: readonly Role[],
): void {
  const targetStatus = input.status;
  const existingStatus = row.status;

  if (targetStatus !== null) {
    assertStatusContext(raceStatus, targetStatus, roles);
  } else if (!canTouchRiderStatusFields(roles)) {
    throw new RaceWriteError(
      "status_not_allowed",
      403,
      "Not permitted to change rider status fields",
    );
  }

  const replacing =
    targetStatus !== null && existingStatus !== null && targetStatus !== existingStatus;
  const clearing = targetStatus === null && existingStatus !== null;

  if (replacing || clearing) {
    assertStatusContext(raceStatus, existingStatus, roles);
  }
  if (clearing) {
    const clearAction = permissionForRiderStatus(existingStatus);
    if (clearAction && !canPerform(roles, clearAction)) {
      throw new RaceWriteError(
        "status_not_allowed",
        403,
        "Not permitted to clear this rider status",
      );
    }
  }

  const effectiveStatus = targetStatus ?? existingStatus;
  if (effectiveStatus === null) {
    const touchesNoteOrRel =
      (input.statusNote !== undefined && input.statusNote !== row.statusNote) ||
      (input.relToPlace !== undefined && input.relToPlace !== row.relToPlace);
    if (touchesNoteOrRel && !canPerform(roles, "manage_start_list") && !roles.includes("pc")) {
      throw new RaceWriteError(
        "status_not_allowed",
        403,
        "Not permitted to edit this start-list row",
      );
    }
  }
}

export function applyStartListRiderStatus(
  db: SqliteDatabase,
  raceId: string,
  entryId: string,
  expectedRowVersion: number,
  input: UpdateStartListRiderStatusInput,
  roles: readonly Role[],
  includeCsaId: boolean,
): StartListResponse | null {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  assertNotRaceLocked(race.status);
  const targetStatus = input.status;

  const row = db
    .prepare(`${START_LIST_SELECT} WHERE race_id = ? AND entry_id = ?`)
    .get(raceId, entryId) as StartListRow | undefined;
  if (!row) {
    throw new RaceWriteError("start_list_row_missing", 404, "Rider is not on the start list");
  }

  assertRiderStatusWriteAllowed(race.status, row, input, roles);

  if (row.version !== expectedRowVersion) {
    return null;
  }

  const nextStatus = targetStatus;
  const nextNote = input.statusNote === undefined ? row.statusNote : input.statusNote;
  let nextRel = input.relToPlace === undefined ? row.relToPlace : input.relToPlace;
  if (nextStatus !== "REL") {
    nextRel = null;
  }
  if (nextStatus === "REL" && nextRel == null) {
    throw new RaceWriteError(
      "status_not_allowed",
      400,
      "relToPlace is required when status is REL",
    );
  }

  // Record the order of relegation: a rider newly set to REL goes after every
  // rider already relegated in this race; an existing REL keeps its slot.
  let nextRelSequence: number | null = null;
  if (nextStatus === "REL") {
    nextRelSequence =
      row.status === "REL" && row.relSequence !== null
        ? row.relSequence
        : ((
            db
              .prepare(`SELECT MAX(rel_sequence) AS m FROM StartListEntry WHERE race_id = ?`)
              .get(raceId) as { m: number | null }
          ).m ?? 0) + 1;
  }

  // Same for WBC: the first rider withdrawn is placed lowest (#18).
  let nextWbcSequence: number | null = null;
  if (nextStatus === "WBC") {
    nextWbcSequence =
      row.status === "WBC" && row.wbcSequence !== null
        ? row.wbcSequence
        : ((
            db
              .prepare(`SELECT MAX(wbc_sequence) AS m FROM StartListEntry WHERE race_id = ?`)
              .get(raceId) as { m: number | null }
          ).m ?? 0) + 1;
  }

  const now = utcNowIso();
  const result = db
    .prepare(
      `UPDATE StartListEntry SET
         status = ?, status_note = ?, rel_to_place = ?, rel_sequence = ?, wbc_sequence = ?,
         version = version + 1, updated_at = ?
       WHERE race_id = ? AND entry_id = ? AND version = ?`,
    )
    .run(
      nextStatus,
      nextNote,
      nextRel,
      nextRelSequence,
      nextWbcSequence,
      now,
      raceId,
      entryId,
      expectedRowVersion,
    );
  if (result.changes === 0) {
    return null;
  }
  db.prepare(
    `UPDATE Race SET results_version = results_version + 1, updated_at = ? WHERE id = ?`,
  ).run(now, raceId);
  // Results depend on rider statuses in every discipline (SPEC.md 4.5).
  rescoreRace(db, raceId, { bumpVersion: false });

  return toStartListResponse(db, raceId, includeCsaId);
}
