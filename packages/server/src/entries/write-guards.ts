import {
  canPerform,
  entryCategoryOrGenderLockedAny,
  entryProgrammeLockedAny,
  type EntryDiscipline,
  type EntryWriteSnapshot,
  type PermissionAction,
  type Role,
  type UpdateEntryInput,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { listRacesForMeeting, toRaceResponse } from "../races/store.js";
import { assertCorrectionReason } from "../results/correction-reason.js";
import { racesAffectedByEntryChange, type EntryResultChange } from "../results/rescore.js";
import { getCategoryById, type EntryJoinRow } from "./store.js";
import { EntryWriteError } from "./errors.js";

export type { EntryWriteSnapshot };

export type EntryWriteAuditPermissions = {
  /** RBAC permission used for the audit actor row. */
  auditAction: PermissionAction;
  /** Human-readable audit log action (e.g. entry.correct). */
  logAction: string;
  correctedFields?: readonly string[];
  /** When true, the write may succeed but must not append an audit row. */
  skipAudit?: boolean;
};

/** Detail fields that do not add or remove the rider from a programme race (SPEC.md 5.6). */
export const ENTRY_CORRECTION_FIELD_KEYS = [
  "raceNumber",
  "provinceOrClub",
  "firstName",
  "lastName",
  "csaId",
] as const satisfies readonly (keyof UpdateEntryInput)[];

export function loadMeetingWriteRaces(db: SqliteDatabase, meetingId: string) {
  return listRacesForMeeting(db, meetingId).map(toRaceResponse);
}

function eventsEqual(a: readonly EntryDiscipline[], b: readonly EntryDiscipline[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

function assertStructuralWriteRole(
  roles: readonly Role[],
  afterClose: boolean,
  options: { forImport: boolean },
): PermissionAction {
  if (afterClose) {
    if (!canPerform(roles, "add_scratch_after_close")) {
      throw new EntryWriteError(
        "entry_write_forbidden",
        403,
        "After the start list closes, only the PC may add or remove riders for this category and events",
      );
    }
    return "add_scratch_after_close";
  }
  if (canPerform(roles, "add_scratch_before_close")) {
    return "add_scratch_before_close";
  }
  if (options.forImport && canPerform(roles, "import_entries_or_records")) {
    return "import_entries_or_records";
  }
  throw new EntryWriteError(
    "entry_write_forbidden",
    403,
    "You do not have permission to add or remove entries for this rider",
  );
}

export function assertAddScratchPermission(
  roles: readonly Role[],
  races: ReturnType<typeof loadMeetingWriteRaces>,
  snapshot: EntryWriteSnapshot,
  options: { forImport?: boolean } = {},
): PermissionAction {
  const afterClose = entryProgrammeLockedAny(races, [snapshot]);
  return assertStructuralWriteRole(roles, afterClose, { forImport: options.forImport === true });
}

export function assertCreateEntryStructuralAllowed(
  db: SqliteDatabase,
  roles: readonly Role[],
  meetingId: string,
  snapshot: EntryWriteSnapshot,
  options: { forImport: boolean },
): EntryWriteAuditPermissions {
  const races = loadMeetingWriteRaces(db, meetingId);
  return {
    auditAction: assertAddScratchPermission(roles, races, snapshot, options),
    logAction: "entry.create",
  };
}

function nextEntrySnapshot(
  current: EntryWriteSnapshot,
  patch: Pick<UpdateEntryInput, "categoryId" | "events">,
): EntryWriteSnapshot {
  return {
    categoryId: patch.categoryId ?? current.categoryId,
    events: patch.events ?? [...current.events],
  };
}

/**
 * Structural when category or events actually change. Re-sending identical values is not structural.
 */
export function isStructuralEntryPatch(
  patch: UpdateEntryInput,
  current?: EntryWriteSnapshot,
): boolean {
  if (patch.categoryId !== undefined) {
    if (!current || patch.categoryId !== current.categoryId) {
      return true;
    }
  }
  if (patch.events !== undefined) {
    if (!current || !eventsEqual(patch.events, current.events)) {
      return true;
    }
  }
  return false;
}

export function isCorrectionOnlyEntryPatch(
  patch: UpdateEntryInput,
  current?: EntryWriteSnapshot,
): boolean {
  return !isStructuralEntryPatch(patch, current);
}

function assertStructuralPatchAllowed(
  roles: readonly Role[],
  races: ReturnType<typeof loadMeetingWriteRaces>,
  current: EntryWriteSnapshot,
  patch: Pick<UpdateEntryInput, "categoryId" | "events">,
): PermissionAction {
  const next = nextEntrySnapshot(current, patch);
  const afterClose = entryProgrammeLockedAny(races, [current, next]);
  return assertStructuralWriteRole(roles, afterClose, { forImport: false });
}

function assertCategoryChangeAllowed(
  roles: readonly Role[],
  races: ReturnType<typeof loadMeetingWriteRaces>,
  current: EntryWriteSnapshot,
  nextCategoryId: string,
  nextEvents: readonly EntryDiscipline[],
): PermissionAction {
  const snapshots: EntryWriteSnapshot[] = [
    current,
    { categoryId: nextCategoryId, events: nextEvents },
  ];
  const locked = entryCategoryOrGenderLockedAny(races, snapshots);
  const action: PermissionAction = locked
    ? "change_category_after_racing"
    : "change_category_before_racing";
  if (!canPerform(roles, action)) {
    throw new EntryWriteError(
      "category_change_forbidden",
      403,
      locked
        ? "After the start list closes or racing starts, only the PC may change category for this rider"
        : "You do not have permission to change category for this rider",
    );
  }
  return action;
}

function correctionFieldsInPatch(patch: UpdateEntryInput): string[] {
  return ENTRY_CORRECTION_FIELD_KEYS.filter((key) => patch[key] !== undefined).map(String);
}

function correctionPatchAudit(
  roles: readonly Role[],
  patch: UpdateEntryInput,
): EntryWriteAuditPermissions {
  const correctedFields = correctionFieldsInPatch(patch);
  let auditAction: PermissionAction;
  if (canPerform(roles, "add_scratch_before_close")) {
    auditAction = "add_scratch_before_close";
  } else if (canPerform(roles, "change_category_before_racing")) {
    auditAction = "change_category_before_racing";
  } else if (canPerform(roles, "add_scratch_after_close")) {
    auditAction = "add_scratch_after_close";
  } else if (canPerform(roles, "change_category_after_racing")) {
    auditAction = "change_category_after_racing";
  } else {
    throw new EntryWriteError(
      "entry_write_forbidden",
      403,
      "You do not have permission to edit this entry",
    );
  }
  return {
    auditAction,
    logAction: "entry.correct",
    correctedFields,
    skipAudit: correctedFields.length === 0,
  };
}

export function assertGenderConsistentWithCategory(
  db: SqliteDatabase,
  categoryId: string,
  gender: "M" | "W" | "X",
): void {
  const category = getCategoryById(db, categoryId);
  if (category && category.gender !== gender) {
    throw new EntryWriteError(
      "category_gender_mismatch",
      400,
      "Gender does not match the entry category",
    );
  }
}

export function entryJoinSnapshot(row: EntryJoinRow): EntryWriteSnapshot {
  return {
    categoryId: row.categoryId,
    events: JSON.parse(row.events) as EntryDiscipline[],
  };
}

export function assertEntryPatchAllowed(
  db: SqliteDatabase,
  roles: readonly Role[],
  meetingId: string,
  current: EntryJoinRow,
  patch: UpdateEntryInput,
): EntryWriteAuditPermissions {
  const races = loadMeetingWriteRaces(db, meetingId);
  const currentSnap = entryJoinSnapshot(current);
  const nextEvents = patch.events ?? currentSnap.events;
  const nextCategoryId = patch.categoryId ?? currentSnap.categoryId;
  const nextSnap: EntryWriteSnapshot = {
    categoryId: nextCategoryId,
    events: nextEvents,
  };

  const categoryChanging =
    patch.categoryId !== undefined && patch.categoryId !== current.categoryId;
  const genderChanging = patch.gender !== undefined && patch.gender !== current.gender;

  const categoryOrGenderLocked = entryCategoryOrGenderLockedAny(races, [currentSnap, nextSnap]);

  if (
    genderChanging &&
    categoryOrGenderLocked &&
    !canPerform(roles, "change_category_after_racing")
  ) {
    throw new EntryWriteError(
      "category_change_forbidden",
      403,
      "Gender cannot be changed while category is locked after the start list closes or racing starts",
    );
  }

  if (genderChanging || categoryChanging) {
    const gender = patch.gender ?? current.gender;
    assertGenderConsistentWithCategory(db, nextCategoryId, gender);
  }

  if (isCorrectionOnlyEntryPatch(patch, currentSnap)) {
    return correctionPatchAudit(roles, patch);
  }

  if (categoryChanging) {
    const auditAction = assertCategoryChangeAllowed(
      roles,
      races,
      currentSnap,
      nextCategoryId,
      nextEvents,
    );
    // Structural programme change may still apply when events change without categoryId.
    if (isStructuralEntryPatch(patch, currentSnap)) {
      // Side-effect check only; category change permission is the audit action above.
      assertStructuralPatchAllowed(roles, races, currentSnap, patch);
    }
    return { auditAction, logAction: "entry.change_category" };
  }

  if (isStructuralEntryPatch(patch, currentSnap)) {
    const auditAction = assertStructuralPatchAllowed(roles, races, currentSnap, patch);
    return { auditAction, logAction: "entry.update" };
  }

  return correctionPatchAudit(roles, patch);
}

/**
 * SPEC.md 4.7 rule 4: an official result is locked for every role, so an entry change that would
 * alter it waits until the PC reopens the race. Call inside the write's transaction.
 */
export function assertNoOfficialRaceAffected(
  db: SqliteDatabase,
  entryId: string,
  change: EntryResultChange,
): void {
  const official = racesAffectedByEntryChange(db, entryId, change).filter(
    (race) => race.status === "official",
  );
  if (official.length === 0) return;
  const field = change.category ? "category" : "province or club";
  const numbers = official.map((race) => race.eventNo).join(", ");
  throw new EntryWriteError(
    "race_locked",
    409,
    official.length === 1
      ? `Race ${numbers} is official and this rider is in it. The PC must reopen it before the ${field} can change.`
      : `Races ${numbers} are official and this rider is in them. The PC must reopen them before the ${field} can change.`,
  );
}

/**
 * An entry change that rescores a reopened race needs a reason, like every other change to one
 * (SPEC.md 6.5 C, #504). Call inside the write's transaction.
 */
export function assertEntryCorrectionReason(
  db: SqliteDatabase,
  entryId: string,
  change: EntryResultChange,
  reason: string | undefined,
): void {
  for (const race of racesAffectedByEntryChange(db, entryId, change)) {
    assertCorrectionReason(db, race.id, reason);
  }
}

export function assertRiderPatchAllowed(
  db: SqliteDatabase,
  roles: readonly Role[],
  meetingId: string,
  entryRow: EntryJoinRow,
  patch: Pick<UpdateEntryInput, "firstName" | "lastName" | "gender" | "csaId">,
): EntryWriteAuditPermissions {
  return assertEntryPatchAllowed(db, roles, meetingId, entryRow, patch);
}
