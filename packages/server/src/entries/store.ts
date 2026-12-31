import { randomUUID } from "node:crypto";
import {
  isU23CategoryId,
  type CategoryResponse,
  type CreateEntryInput,
  type EntryDiscipline,
  type EntryOfficialResponse,
  type EntryPublicResponse,
  type RiderOfficialResponse,
  type RiderPublicResponse,
  type UpdateEntryInput,
  type UpdateRiderInput,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { EntryWriteError, isSqliteUniqueConstraint } from "./errors.js";
import { storedRiderIdentityDiffers } from "./rider-identity.js";

type CategoryRow = {
  id: string;
  name: string;
  gender: "M" | "W" | "X";
  ageBand: string | null;
  parentCategoryId: string | null;
  isSubClassification: number;
  recordCategory: string | null;
};

type RiderRow = {
  id: string;
  firstName: string;
  lastName: string;
  gender: "M" | "W" | "X";
  csaId: string | null;
  version: number;
};

type EntryJoinRow = {
  id: string;
  meetingId: string;
  riderId: string;
  raceNumber: string;
  categoryId: string;
  provinceOrClub: string;
  events: string;
  version: number;
  firstName: string;
  lastName: string;
  gender: "M" | "W" | "X";
  csaId: string | null;
  riderVersion: number;
};

const CATEGORY_SELECT = `SELECT id, name, gender, age_band AS ageBand,
         parent_category_id AS parentCategoryId,
         is_sub_classification AS isSubClassification,
         record_category AS recordCategory
  FROM Category`;

const RIDER_SELECT = `SELECT id, first_name AS firstName, last_name AS lastName, gender,
         csa_id AS csaId, version
  FROM Rider`;

const ENTRY_JOIN_SELECT = `SELECT e.id, e.meeting_id AS meetingId, e.rider_id AS riderId,
         e.race_number AS raceNumber, e.category_id AS categoryId,
         e.province_or_club AS provinceOrClub, e.events, e.version,
         r.first_name AS firstName, r.last_name AS lastName, r.gender,
         r.csa_id AS csaId, r.version AS riderVersion
  FROM Entry e
  JOIN Rider r ON r.id = e.rider_id`;

function parseEvents(raw: string): EntryDiscipline[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Entry.events is not a JSON list");
  }
  return parsed as EntryDiscipline[];
}

function toCategoryResponse(row: CategoryRow): CategoryResponse {
  return {
    id: row.id,
    name: row.name,
    gender: row.gender,
    ageBand: row.ageBand,
    parentCategoryId: row.parentCategoryId,
    isSubClassification: row.isSubClassification === 1,
    recordCategory: row.recordCategory,
  };
}

export function toEntryResponse(
  row: EntryJoinRow,
  includeCsaId: boolean,
): EntryOfficialResponse | EntryPublicResponse {
  const base: EntryPublicResponse = {
    id: row.id,
    meetingId: row.meetingId,
    riderId: row.riderId,
    raceNumber: row.raceNumber,
    categoryId: row.categoryId,
    provinceOrClub: row.provinceOrClub,
    events: parseEvents(row.events),
    firstName: row.firstName,
    lastName: row.lastName,
    gender: row.gender,
    version: row.version,
    riderVersion: row.riderVersion,
  };
  if (!includeCsaId) {
    return base;
  }
  return { ...base, csaId: row.csaId };
}

export function toRiderResponse(
  row: RiderRow,
  includeCsaId: boolean,
): RiderOfficialResponse | RiderPublicResponse {
  const base: RiderPublicResponse = {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    gender: row.gender,
    version: row.version,
  };
  if (!includeCsaId) {
    return base;
  }
  return { ...base, csaId: row.csaId };
}

export function listCategories(
  db: SqliteDatabase,
  options: { meetingLevel?: "national" | "provincial" } = {},
): CategoryResponse[] {
  const rows = db.prepare(`${CATEGORY_SELECT} ORDER BY name`).all() as CategoryRow[];
  const categories = rows.map(toCategoryResponse);
  if (options.meetingLevel === "provincial") {
    return categories.filter((category) => !category.isSubClassification);
  }
  return categories;
}

export function getCategoryById(
  db: SqliteDatabase,
  categoryId: string,
): CategoryResponse | undefined {
  const row = db.prepare(`${CATEGORY_SELECT} WHERE id = ?`).get(categoryId) as
    CategoryRow | undefined;
  return row ? toCategoryResponse(row) : undefined;
}

export function getRiderById(db: SqliteDatabase, riderId: string): RiderRow | undefined {
  return db.prepare(`${RIDER_SELECT} WHERE id = ?`).get(riderId) as RiderRow | undefined;
}

export function getRiderByCsaId(db: SqliteDatabase, csaId: string): RiderRow | undefined {
  return db.prepare(`${RIDER_SELECT} WHERE csa_id = ?`).get(csaId) as RiderRow | undefined;
}

export function riderEnteredInMeeting(
  db: SqliteDatabase,
  meetingId: string,
  riderId: string,
): boolean {
  const row = db
    .prepare(`SELECT 1 AS ok FROM Entry WHERE meeting_id = ? AND rider_id = ?`)
    .get(meetingId, riderId) as { ok: number } | undefined;
  return Boolean(row);
}

export function listRidersForMeeting(db: SqliteDatabase, meetingId: string): RiderRow[] {
  return db
    .prepare(
      `${RIDER_SELECT} WHERE id IN (SELECT rider_id FROM Entry WHERE meeting_id = ?)
       ORDER BY last_name, first_name`,
    )
    .all(meetingId) as RiderRow[];
}

export function getEntryJoin(
  db: SqliteDatabase,
  meetingId: string,
  entryId: string,
): EntryJoinRow | undefined {
  return db
    .prepare(`${ENTRY_JOIN_SELECT} WHERE e.meeting_id = ? AND e.id = ?`)
    .get(meetingId, entryId) as EntryJoinRow | undefined;
}

export function getEntryJoinForRider(
  db: SqliteDatabase,
  meetingId: string,
  riderId: string,
): EntryJoinRow | undefined {
  return db
    .prepare(`${ENTRY_JOIN_SELECT} WHERE e.meeting_id = ? AND e.rider_id = ?`)
    .get(meetingId, riderId) as EntryJoinRow | undefined;
}

export function listEntriesForMeeting(db: SqliteDatabase, meetingId: string): EntryJoinRow[] {
  return db
    .prepare(`${ENTRY_JOIN_SELECT} WHERE e.meeting_id = ? ORDER BY e.race_number`)
    .all(meetingId) as EntryJoinRow[];
}

function assertCategoryForMeeting(
  db: SqliteDatabase,
  meetingLevel: "national" | "provincial",
  categoryId: string,
  gender: "M" | "W" | "X",
): CategoryResponse {
  const category = getCategoryById(db, categoryId);
  if (!category) {
    throw new EntryWriteError("unknown_category", 400, "Unknown category");
  }
  if (category.gender !== gender) {
    throw new EntryWriteError(
      "category_gender_mismatch",
      400,
      "Category gender does not match rider gender",
    );
  }
  if (
    meetingLevel === "provincial" &&
    (category.isSubClassification || isU23CategoryId(categoryId))
  ) {
    throw new EntryWriteError(
      "u23_national_only",
      400,
      "U23 is a national-level-only sub-classification",
    );
  }
  return category;
}

function raceNumberTaken(
  db: SqliteDatabase,
  meetingId: string,
  raceNumber: string,
  exceptEntryId?: string,
): boolean {
  const row = exceptEntryId
    ? (db
        .prepare(
          `SELECT 1 AS ok FROM Entry WHERE meeting_id = ? AND CAST(race_number AS INTEGER) = CAST(? AS INTEGER) AND id != ?`,
        )
        .get(meetingId, raceNumber, exceptEntryId) as { ok: number } | undefined)
    : (db
        .prepare(
          `SELECT 1 AS ok FROM Entry WHERE meeting_id = ? AND CAST(race_number AS INTEGER) = CAST(? AS INTEGER)`,
        )
        .get(meetingId, raceNumber) as { ok: number } | undefined);
  return Boolean(row);
}

function resolveRiderForCreate(db: SqliteDatabase, input: CreateEntryInput, now: string): RiderRow {
  const csaId = input.csaId ?? null;
  if (csaId) {
    const existing = getRiderByCsaId(db, csaId);
    if (existing) {
      if (
        storedRiderIdentityDiffers(existing, {
          firstName: input.firstName,
          lastName: input.lastName,
          gender: input.gender,
        })
      ) {
        throw new EntryWriteError(
          "rider_identity_conflict",
          409,
          "CSA ID is already stored for a different rider identity",
        );
      }
      return existing;
    }
  }

  const id = randomUUID();
  try {
    db.prepare(
      `INSERT INTO Rider (id, first_name, last_name, gender, csa_id, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(id, input.firstName, input.lastName, input.gender, csaId, now, now);
  } catch (error) {
    if (isSqliteUniqueConstraint(error)) {
      throw new EntryWriteError("csa_id_taken", 409, "CSA ID is already stored");
    }
    throw error;
  }
  return getRiderById(db, id)!;
}

export function createEntry(
  db: SqliteDatabase,
  meeting: { id: string; level: "national" | "provincial" },
  input: CreateEntryInput,
): EntryJoinRow {
  assertCategoryForMeeting(db, meeting.level, input.categoryId, input.gender);
  if (raceNumberTaken(db, meeting.id, input.raceNumber)) {
    throw new EntryWriteError(
      "race_number_taken",
      409,
      "Race number is already used in this meeting",
    );
  }

  const now = utcNowIso();
  const rider = resolveRiderForCreate(db, input, now);
  if (riderEnteredInMeeting(db, meeting.id, rider.id)) {
    throw new EntryWriteError(
      "rider_already_entered",
      409,
      "Rider is already entered in this meeting",
    );
  }

  const id = randomUUID();
  const provinceOrClub = input.provinceOrClub ?? "";
  try {
    db.prepare(
      `INSERT INTO Entry (
         id, meeting_id, rider_id, race_number, category_id, province_or_club, events,
         version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      meeting.id,
      rider.id,
      input.raceNumber,
      input.categoryId,
      provinceOrClub,
      JSON.stringify(input.events),
      now,
      now,
    );
  } catch (error) {
    if (isSqliteUniqueConstraint(error)) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("rider_id")) {
        throw new EntryWriteError(
          "rider_already_entered",
          409,
          "Rider is already entered in this meeting",
        );
      }
      throw new EntryWriteError(
        "race_number_taken",
        409,
        "Race number is already used in this meeting",
      );
    }
    throw error;
  }

  return getEntryJoin(db, meeting.id, id)!;
}

function applyRiderPatch(
  db: SqliteDatabase,
  rider: RiderRow,
  patch: Pick<UpdateRiderInput, "firstName" | "lastName" | "gender" | "csaId">,
): RiderRow | null {
  const next = {
    firstName: patch.firstName ?? rider.firstName,
    lastName: patch.lastName ?? rider.lastName,
    gender: patch.gender ?? rider.gender,
    csaId: patch.csaId !== undefined ? patch.csaId : rider.csaId,
  };

  if (next.csaId) {
    const existing = getRiderByCsaId(db, next.csaId);
    if (existing && existing.id !== rider.id) {
      throw new EntryWriteError("csa_id_taken", 409, "CSA ID is already stored");
    }
  }

  const now = utcNowIso();
  try {
    const result = db
      .prepare(
        `UPDATE Rider SET first_name = ?, last_name = ?, gender = ?, csa_id = ?,
           version = version + 1, updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .run(next.firstName, next.lastName, next.gender, next.csaId, now, rider.id, rider.version);
    if (result.changes === 0) {
      return null;
    }
  } catch (error) {
    if (error instanceof EntryWriteError) {
      throw error;
    }
    if (isSqliteUniqueConstraint(error)) {
      throw new EntryWriteError("csa_id_taken", 409, "CSA ID is already stored");
    }
    throw error;
  }

  return getRiderById(db, rider.id) ?? null;
}

export function applyRiderUpdate(
  db: SqliteDatabase,
  riderId: string,
  expectedVersion: number,
  patch: UpdateRiderInput,
): RiderRow | null {
  const current = getRiderById(db, riderId);
  if (!current) {
    return null;
  }
  if (current.version !== expectedVersion) {
    return null;
  }
  return applyRiderPatch(db, current, patch);
}

export function applyEntryUpdate(
  db: SqliteDatabase,
  meeting: { id: string; level: "national" | "provincial" },
  current: EntryJoinRow,
  expectedVersion: number,
  patch: UpdateEntryInput,
): EntryJoinRow | null {
  if (current.version !== expectedVersion) {
    return null;
  }
  const entryId = current.id;

  const nextGender = patch.gender ?? current.gender;
  const nextCategoryId = patch.categoryId ?? current.categoryId;
  assertCategoryForMeeting(db, meeting.level, nextCategoryId, nextGender);

  const nextRaceNumber = patch.raceNumber ?? current.raceNumber;
  if (raceNumberTaken(db, meeting.id, nextRaceNumber, entryId)) {
    throw new EntryWriteError(
      "race_number_taken",
      409,
      "Race number is already used in this meeting",
    );
  }

  const rider = getRiderById(db, current.riderId);
  if (!rider) {
    return null;
  }

  const riderPatchNeeded =
    patch.firstName !== undefined ||
    patch.lastName !== undefined ||
    patch.gender !== undefined ||
    patch.csaId !== undefined;
  if (riderPatchNeeded) {
    const expectedRiderVersion = patch.riderVersion ?? current.riderVersion;
    if (rider.version !== expectedRiderVersion) {
      return null;
    }
    const updatedRider = applyRiderPatch(db, { ...rider, version: expectedRiderVersion }, patch);
    if (!updatedRider) {
      return null;
    }
  }

  const now = utcNowIso();
  try {
    const result = db
      .prepare(
        `UPDATE Entry SET race_number = ?, category_id = ?, province_or_club = ?, events = ?,
           version = version + 1, updated_at = ?
         WHERE id = ? AND meeting_id = ? AND version = ?`,
      )
      .run(
        nextRaceNumber,
        nextCategoryId,
        patch.provinceOrClub ?? current.provinceOrClub,
        JSON.stringify(patch.events ?? parseEvents(current.events)),
        now,
        entryId,
        meeting.id,
        expectedVersion,
      );
    if (result.changes === 0) {
      return null;
    }
  } catch (error) {
    if (isSqliteUniqueConstraint(error)) {
      throw new EntryWriteError(
        "race_number_taken",
        409,
        "Race number is already used in this meeting",
      );
    }
    throw error;
  }

  return getEntryJoin(db, meeting.id, entryId) ?? null;
}

export type { EntryJoinRow, RiderRow };
