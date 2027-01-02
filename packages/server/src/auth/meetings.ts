import { randomUUID } from "node:crypto";
import {
  CreateMeetingInputSchema,
  CreateOfficialInputSchema,
  meetingDayCount,
  type CreateMeetingInput,
  type CreateOfficialInput,
  type OfficialRole,
  type UpdateMeetingInput,
} from "@tcs/shared";
import type { AuditActor } from "../audit/write.js";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { loadOfficialRoles } from "../rbac/load-roles.js";
import { HttpClientError } from "../http/client-error.js";
import { meetingHasStartedRace } from "../races/store.js";

const MEETING_SELECT = `SELECT id, name, start_date AS startDate, end_date AS endDate, venue,
              track_length_m AS trackLengthM, level, province,
              published_at AS publishedAt, closed_at AS closedAt,
              start_list_use_rail_sides AS startListUseRailSides, version
       FROM Meeting`;

export type MeetingRow = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  venue: string;
  trackLengthM: number;
  level: "national" | "provincial";
  province: string | null;
  publishedAt: string | null;
  closedAt: string | null;
  startListUseRailSides: boolean;
  version: number;
};

export type OfficialRow = {
  id: string;
  meetingId: string;
  personName: string | null;
  roles: OfficialRole[];
};

export type MeetingUpdateErrorCode =
  | "invalid_dates"
  | "province_required"
  | "meeting_published"
  | "start_list_sides_locked"
  | "races_outside_meeting";

export type PublishMeetingErrorCode = "not_found" | "already_published";

export class MeetingUpdateError extends Error {
  readonly code: MeetingUpdateErrorCode;
  readonly status: number;

  constructor(code: MeetingUpdateErrorCode, status: number, message: string) {
    super(message);
    this.name = "MeetingUpdateError";
    this.code = code;
    this.status = status;
  }
}

export class PublishMeetingError extends Error {
  readonly code: PublishMeetingErrorCode;
  readonly status: number;

  constructor(code: PublishMeetingErrorCode, status: number, message: string) {
    super(message);
    this.name = "PublishMeetingError";
    this.code = code;
    this.status = status;
  }
}

export type CreateMeetingOptions = {
  id?: string;
  actor?: AuditActor;
  audit?: boolean;
};

export type CreateOfficialOptions = {
  id?: string;
  actor?: AuditActor;
  audit?: boolean;
};

/** Load one meeting by id, or undefined when missing. */
type MeetingPatchFields = Omit<UpdateMeetingInput, "version">;

/**
 * True when a meeting PATCH changes only `startListUseRailSides` (and optional `version`).
 * Used by the permission hook and applyMeetingUpdate so published-meeting rails edits stay aligned.
 */
export function isMeetingRailsOnlyPatch(patch: MeetingPatchFields): boolean {
  return (
    patch.startListUseRailSides !== undefined &&
    patch.name === undefined &&
    patch.startDate === undefined &&
    patch.endDate === undefined &&
    patch.venue === undefined &&
    patch.trackLengthM === undefined &&
    patch.level === undefined &&
    patch.province === undefined
  );
}

export function getMeetingById(db: SqliteDatabase, meetingId: string): MeetingRow | undefined {
  const row = db.prepare(`${MEETING_SELECT} WHERE id = ?`).get(meetingId) as
    | (Omit<MeetingRow, "startListUseRailSides"> & { startListUseRailSides: number | boolean })
    | undefined;
  if (!row) {
    return undefined;
  }
  return { ...row, startListUseRailSides: Boolean(row.startListUseRailSides) };
}

/**
 * Fewer days must not leave a race on a day the meeting no longer has (#578). Cancelled races do
 * not count: they are not ridden, and their day can no longer be changed.
 */
function assertRacesFitDays(
  db: SqliteDatabase,
  current: MeetingRow,
  next: { startDate: string; endDate: string },
): void {
  const days = meetingDayCount(next);
  if (days >= meetingDayCount(current)) {
    return;
  }
  const races = db
    .prepare(
      `SELECT event_no AS eventNo, day FROM Race
       WHERE meeting_id = ? AND day > ? AND status <> 'cancelled' ORDER BY event_no`,
    )
    .all(current.id, days) as { eventNo: number; day: number }[];
  if (races.length === 0) {
    return;
  }
  const list = races.map((race) => `event ${race.eventNo} (day ${race.day})`).join(", ");
  throw new MeetingUpdateError(
    "races_outside_meeting",
    409,
    `The meeting would have ${days} day${days === 1 ? "" : "s"}, but these races are on a later day: ${list}. Move them to another day or clear their day first.`,
  );
}

/**
 * Apply a partial meeting update when `expectedVersion` still matches.
 * Returns the updated row, or null when the version was stale (concurrent write).
 * Does not write audit or idempotency rows; callers wrap this in executeVersionedWrite.
 */
export function applyMeetingUpdate(
  db: SqliteDatabase,
  meetingId: string,
  expectedVersion: number,
  patch: UpdateMeetingInput,
): MeetingRow | null {
  const current = getMeetingById(db, meetingId);
  if (!current) {
    return null;
  }
  if (current.version !== expectedVersion) {
    return null;
  }

  const railsOnlyPatch = isMeetingRailsOnlyPatch(patch);

  const next = {
    name: patch.name ?? current.name,
    startDate: patch.startDate ?? current.startDate,
    endDate: patch.endDate ?? current.endDate,
    venue: patch.venue ?? current.venue,
    trackLengthM: patch.trackLengthM ?? current.trackLengthM,
    level: patch.level ?? current.level,
    province: patch.province !== undefined ? patch.province : current.province,
    startListUseRailSides:
      patch.startListUseRailSides !== undefined
        ? patch.startListUseRailSides
        : current.startListUseRailSides,
  };

  if (next.endDate < next.startDate) {
    throw new MeetingUpdateError("invalid_dates", 400, "endDate must be on or after startDate");
  }
  if (next.level === "provincial" && !next.province) {
    throw new MeetingUpdateError(
      "province_required",
      400,
      "province is required for provincial meetings",
    );
  }
  // Permission is "edit meeting details before publication" (SPEC.md 5.6), so
  // a published meeting rejects every field, not only distances (SPEC.md 3.3).
  if (current.publishedAt && !railsOnlyPatch) {
    throw new MeetingUpdateError(
      "meeting_published",
      409,
      "Meeting details cannot be edited after publication",
    );
  }

  if (
    patch.startListUseRailSides !== undefined &&
    patch.startListUseRailSides !== current.startListUseRailSides &&
    meetingHasStartedRace(db, meetingId)
  ) {
    throw new MeetingUpdateError(
      "start_list_sides_locked",
      409,
      "Rail and blue band setting cannot change after a race has started",
    );
  }

  assertRacesFitDays(db, current, next);

  const now = utcNowIso();
  const result = db
    .prepare(
      `UPDATE Meeting SET
         name = ?, start_date = ?, end_date = ?, venue = ?, track_length_m = ?,
         level = ?, province = ?, start_list_use_rail_sides = ?,
         version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
    )
    .run(
      next.name,
      next.startDate,
      next.endDate,
      next.venue,
      next.trackLengthM,
      next.level,
      next.province,
      next.startListUseRailSides ? 1 : 0,
      now,
      meetingId,
      expectedVersion,
    );

  if (result.changes === 0) {
    return null;
  }

  return getMeetingById(db, meetingId) ?? null;
}

/** Set published_at and lock programme distances (SPEC.md 3.3, 6.2). */
export function publishMeeting(
  db: SqliteDatabase,
  meetingId: string,
  expectedVersion: number,
): MeetingRow | null {
  const current = getMeetingById(db, meetingId);
  if (!current) {
    throw new PublishMeetingError("not_found", 404, "Meeting not found");
  }
  if (current.version !== expectedVersion) {
    return null;
  }
  if (current.publishedAt) {
    throw new PublishMeetingError("already_published", 409, "Meeting is already published");
  }

  const now = utcNowIso();
  const result = db
    .prepare(
      `UPDATE Meeting SET published_at = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
    )
    .run(now, now, meetingId, expectedVersion);

  if (result.changes === 0) {
    return null;
  }

  return getMeetingById(db, meetingId) ?? null;
}

/**
 * Create a basic meeting (SPEC.md 3.2 / 5.1 first setup).
 * HTTP admin UI arrives with #6 / #9; this is the server function.
 */
export function createMeeting(
  db: SqliteDatabase,
  input: CreateMeetingInput,
  options: CreateMeetingOptions = {},
): MeetingRow {
  const parsed = CreateMeetingInputSchema.parse(input);
  if (parsed.endDate < parsed.startDate) {
    throw new MeetingUpdateError("invalid_dates", 400, "End date must be on or after start date");
  }
  if (parsed.level === "provincial" && !parsed.province) {
    throw new MeetingUpdateError(
      "province_required",
      400,
      "Province is required for provincial meetings",
    );
  }

  const id = options.id ?? randomUUID();
  const now = utcNowIso();
  const province = parsed.province ?? null;

  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO Meeting (
        id, name, start_date, end_date, venue, track_length_m, level, province,
        published_at, closed_at, start_list_use_rail_sides, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 0, ?, ?)`,
    ).run(
      id,
      parsed.name,
      parsed.startDate,
      parsed.endDate,
      parsed.venue,
      parsed.trackLengthM,
      parsed.level,
      province,
      parsed.startListUseRailSides ? 1 : 0,
      now,
      now,
    );

    if (options.audit !== false) {
      writeAuditEntry(db, {
        meetingId: id,
        actor: options.actor ?? { role: "system_admin" },
        action: "meeting.create",
        entity: "meeting",
        entityId: id,
        after: {
          name: parsed.name,
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          venue: parsed.venue,
          trackLengthM: parsed.trackLengthM,
          level: parsed.level,
          province,
        },
      });
    }

    ensureLiveScreenOfficial(db, id, {
      actor: options.actor ?? { role: "system_admin" },
      audit: options.audit !== false,
    });
  });
  run();

  return {
    id,
    name: parsed.name,
    startDate: parsed.startDate,
    endDate: parsed.endDate,
    venue: parsed.venue,
    trackLengthM: parsed.trackLengthM,
    level: parsed.level,
    province,
    publishedAt: null,
    closedAt: null,
    startListUseRailSides: parsed.startListUseRailSides ?? false,
    version: 0,
  };
}

/**
 * Create an official with one or more role assignments (SPEC.md 3.2, 5.1).
 */
export function createOfficialWithRoles(
  db: SqliteDatabase,
  input: CreateOfficialInput,
  options: CreateOfficialOptions = {},
): OfficialRow {
  const parsed = CreateOfficialInputSchema.parse(input);
  const uniqueRoles = [...new Set(parsed.roles)];
  if (uniqueRoles.length === 0) {
    throw new HttpClientError("bad_request", 400, "At least one role is required");
  }

  const meeting = db.prepare(`SELECT id FROM Meeting WHERE id = ?`).get(parsed.meetingId) as
    { id: string } | undefined;
  if (!meeting) {
    throw new HttpClientError("not_found", 404, "Meeting not found");
  }

  const id = options.id ?? randomUUID();
  const now = utcNowIso();
  const personName = parsed.personName ?? null;

  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO Official (id, meeting_id, person_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(id, parsed.meetingId, personName, now, now);

    const insertAssignment = db.prepare(
      `INSERT INTO OfficialAssignment (id, official_id, role, note, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
    );
    for (const role of uniqueRoles) {
      insertAssignment.run(randomUUID(), id, role, now, now);
    }

    if (options.audit !== false) {
      writeAuditEntry(db, {
        meetingId: parsed.meetingId,
        actor: options.actor ?? { role: "system_admin" },
        action: "official.create",
        entity: "official",
        entityId: id,
        after: { personName, roles: uniqueRoles },
      });
    }
  });
  run();

  return {
    id,
    meetingId: parsed.meetingId,
    personName,
    roles: uniqueRoles,
  };
}

export type SetOfficialRolesOptions = {
  actor: AuditActor;
};

/** Replace an official's role assignments (DB authority for permissions). */
export function setOfficialRoles(
  db: SqliteDatabase,
  officialId: string,
  roles: readonly OfficialRole[],
  options: SetOfficialRolesOptions,
): OfficialRole[] {
  const uniqueRoles = [...new Set(roles)];
  const now = utcNowIso();
  const beforeRoles = loadOfficialRoles(db, officialId);
  const official = db.prepare(`SELECT meeting_id FROM Official WHERE id = ?`).get(officialId) as
    { meeting_id: string } | undefined;
  if (!official) {
    throw new HttpClientError("not_found", 404, "Official not found");
  }

  const run = db.transaction(() => {
    db.prepare(`DELETE FROM OfficialAssignment WHERE official_id = ?`).run(officialId);
    const insertAssignment = db.prepare(
      `INSERT INTO OfficialAssignment (id, official_id, role, note, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
    );
    for (const role of uniqueRoles) {
      insertAssignment.run(randomUUID(), officialId, role, now, now);
    }
    db.prepare(`UPDATE Official SET updated_at = ? WHERE id = ?`).run(now, officialId);

    writeAuditEntry(db, {
      meetingId: official.meeting_id,
      actor: options.actor,
      action: "official.roles_change",
      entity: "official",
      entityId: officialId,
      before: { roles: beforeRoles },
      after: { roles: uniqueRoles },
    });
  });
  run();

  return uniqueRoles;
}

export type UpdateOfficialPersonNameOptions = {
  actor: AuditActor;
};

/** Update display name; no-op when unchanged (no audit row). */
export function updateOfficialPersonName(
  db: SqliteDatabase,
  officialId: string,
  personName: string | null,
  options: UpdateOfficialPersonNameOptions,
): OfficialRow {
  const row = db
    .prepare(`SELECT id, meeting_id, person_name FROM Official WHERE id = ?`)
    .get(officialId) as { id: string; meeting_id: string; person_name: string | null } | undefined;
  if (!row) {
    throw new HttpClientError("not_found", 404, "Official not found");
  }
  if (row.person_name === personName) {
    return {
      id: row.id,
      meetingId: row.meeting_id,
      personName: row.person_name,
      roles: loadOfficialRoles(db, officialId),
    };
  }

  const now = utcNowIso();
  const run = db.transaction(() => {
    db.prepare(`UPDATE Official SET person_name = ?, updated_at = ? WHERE id = ?`).run(
      personName,
      now,
      officialId,
    );
    writeAuditEntry(db, {
      meetingId: row.meeting_id,
      actor: options.actor,
      action: "official.update",
      entity: "official",
      entityId: officialId,
      before: { personName: row.person_name },
      after: { personName },
    });
  });
  run();

  return {
    id: row.id,
    meetingId: row.meeting_id,
    personName,
    roles: loadOfficialRoles(db, officialId),
  };
}

export type SetOfficialRolesIfChangedOptions = SetOfficialRolesOptions;

/**
 * Replace role assignments when they differ from the database.
 * Returns the current roles without writing when unchanged.
 */
export function setOfficialRolesIfChanged(
  db: SqliteDatabase,
  officialId: string,
  roles: readonly OfficialRole[],
  options: SetOfficialRolesIfChangedOptions,
): OfficialRole[] {
  const uniqueRoles = [...new Set(roles)].sort();
  const beforeRoles = loadOfficialRoles(db, officialId).sort();
  if (
    uniqueRoles.length === beforeRoles.length &&
    uniqueRoles.every((role, index) => role === beforeRoles[index])
  ) {
    return loadOfficialRoles(db, officialId);
  }
  return setOfficialRoles(db, officialId, uniqueRoles, options);
}

export type EnsureLiveScreenOfficialOptions = {
  actor?: AuditActor;
  audit?: boolean;
};

/** Ensure one anonymous live-screen official exists for the meeting (SPEC.md 5.1). */
export function ensureLiveScreenOfficial(
  db: SqliteDatabase,
  meetingId: string,
  options: EnsureLiveScreenOfficialOptions = {},
): OfficialRow {
  const actor = options.actor ?? { role: "system_admin" };
  const audit = options.audit !== false;
  const existing = db
    .prepare(
      `SELECT o.id, o.meeting_id, o.person_name
       FROM Official o
       JOIN OfficialAssignment a ON a.official_id = o.id
       WHERE o.meeting_id = ?
         AND a.role = 'live_screen'
         AND o.person_name IS NULL
       LIMIT 1`,
    )
    .get(meetingId) as { id: string; meeting_id: string; person_name: string | null } | undefined;

  if (existing) {
    return {
      id: existing.id,
      meetingId: existing.meeting_id,
      personName: existing.person_name,
      roles: loadOfficialRoles(db, existing.id),
    };
  }

  return createOfficialWithRoles(
    db,
    {
      meetingId,
      personName: null,
      roles: ["live_screen"],
    },
    { actor, audit },
  );
}

export function isLiveScreenOfficial(db: SqliteDatabase, officialId: string): boolean {
  const roles = loadOfficialRoles(db, officialId);
  return roles.length === 1 && roles[0] === "live_screen";
}

export type PatchOfficialInput = {
  personName?: string | null;
  roles?: readonly OfficialRole[];
};

export type PatchOfficialResult = {
  official: OfficialRow;
  changed: boolean;
};

export function backfillLiveScreenOfficials(db: SqliteDatabase): void {
  const meetings = db.prepare(`SELECT id FROM Meeting`).all() as Array<{ id: string }>;
  const actor: AuditActor = { role: "system_admin" };
  for (const meeting of meetings) {
    ensureLiveScreenOfficial(db, meeting.id, { actor, audit: true });
  }
}

/**
 * Update name and/or roles. No audit when unchanged (no-op).
 */
export function patchOfficial(
  db: SqliteDatabase,
  officialId: string,
  patch: PatchOfficialInput,
  options: { actor: AuditActor; audit?: boolean },
): PatchOfficialResult {
  const current = db
    .prepare(`SELECT id, meeting_id, person_name FROM Official WHERE id = ?`)
    .get(officialId) as { id: string; meeting_id: string; person_name: string | null } | undefined;
  if (!current) {
    throw new HttpClientError("not_found", 404, "Official not found");
  }

  const beforeRoles = loadOfficialRoles(db, officialId);
  const beforeName = current.person_name;
  if (isLiveScreenOfficial(db, officialId)) {
    const wouldChangeName = patch.personName !== undefined && patch.personName !== beforeName;
    const wouldChangeRoles =
      patch.roles !== undefined &&
      (() => {
        const next = [...new Set(patch.roles)].sort();
        const before = [...beforeRoles].sort();
        return next.length !== before.length || next.some((role, index) => role !== before[index]);
      })();
    if (wouldChangeName || wouldChangeRoles) {
      throw new HttpClientError(
        "live_screen_immutable",
        409,
        "The combined live-screen official cannot be edited",
      );
    }
  }
  let personName = beforeName;
  let roles = beforeRoles;

  if (patch.personName !== undefined) {
    personName = patch.personName;
  }
  if (patch.roles !== undefined) {
    roles = [...new Set(patch.roles)];
    if (roles.length === 0) {
      throw new HttpClientError("bad_request", 400, "Official has no assigned roles");
    }
  }

  const rolesSorted = [...roles].sort();
  const beforeSorted = [...beforeRoles].sort();
  const rolesChanged =
    rolesSorted.length !== beforeSorted.length ||
    rolesSorted.some((role, index) => role !== beforeSorted[index]);
  const nameChanged = personName !== beforeName;

  if (!rolesChanged && !nameChanged) {
    return {
      official: {
        id: current.id,
        meetingId: current.meeting_id,
        personName: beforeName,
        roles: beforeRoles,
      },
      changed: false,
    };
  }

  const now = utcNowIso();
  const actor = options.actor;
  const audit = options.audit !== false;

  const run = db.transaction(() => {
    if (nameChanged) {
      db.prepare(`UPDATE Official SET person_name = ?, updated_at = ? WHERE id = ?`).run(
        personName,
        now,
        officialId,
      );
    }
    if (rolesChanged) {
      db.prepare(`DELETE FROM OfficialAssignment WHERE official_id = ?`).run(officialId);
      const insertAssignment = db.prepare(
        `INSERT INTO OfficialAssignment (id, official_id, role, note, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?)`,
      );
      for (const role of rolesSorted) {
        insertAssignment.run(randomUUID(), officialId, role, now, now);
      }
      db.prepare(`UPDATE Official SET updated_at = ? WHERE id = ?`).run(now, officialId);
    }
    if (audit) {
      writeAuditEntry(db, {
        meetingId: current.meeting_id,
        actor,
        action: "official.update",
        entity: "official",
        entityId: officialId,
        before: { personName: beforeName, roles: beforeRoles },
        after: { personName, roles: rolesSorted },
      });
    }
  });
  run();

  return {
    official: {
      id: current.id,
      meetingId: current.meeting_id,
      personName,
      roles: rolesSorted,
    },
    changed: true,
  };
}

export function listOfficialIdsForMeeting(db: SqliteDatabase, meetingId: string): string[] {
  const rows = db
    .prepare(`SELECT id FROM Official WHERE meeting_id = ? ORDER BY created_at ASC`)
    .all(meetingId) as { id: string }[];
  return rows.map((row) => row.id);
}
