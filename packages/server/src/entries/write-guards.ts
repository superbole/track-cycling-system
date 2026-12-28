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
import { getCategoryById, type EntryJoinRow } from "./store.js";
import { EntryWriteError } from "./errors.js";

export type { EntryWriteSnapshot };

export type EntryWriteAuditPermissions = {
  auditAction: PermissionAction;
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
  return { auditAction: assertAddScratchPermission(roles, races, snapshot, options) };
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

export function isStructuralEntryPatch(patch: UpdateEntryInput): boolean {
  return patch.categoryId !== undefined || patch.events !== undefined;
}

export function isCorrectionOnlyEntryPatch(patch: UpdateEntryInput): boolean {
  return !isStructuralEntryPatch(patch);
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

function correctionPatchAuditAction(roles: readonly Role[]): PermissionAction {
  if (canPerform(roles, "add_scratch_before_close")) {
    return "add_scratch_before_close";
  }
  if (canPerform(roles, "change_category_before_racing")) {
    return "change_category_before_racing";
  }
  if (canPerform(roles, "add_scratch_after_close")) {
    return "add_scratch_after_close";
  }
  if (canPerform(roles, "change_category_after_racing")) {
    return "change_category_after_racing";
  }
  throw new EntryWriteError(
    "entry_write_forbidden",
    403,
    "You do not have permission to edit this entry",
  );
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

  let auditAction: PermissionAction;

  if (isCorrectionOnlyEntryPatch(patch)) {
    auditAction = correctionPatchAuditAction(roles);
  } else {
    if (categoryChanging) {
      auditAction = assertCategoryChangeAllowed(
        roles,
        races,
        currentSnap,
        nextCategoryId,
        nextEvents,
      );
    }
    if (isStructuralEntryPatch(patch)) {
      const structuralAction = assertStructuralPatchAllowed(roles, races, currentSnap, patch);
      if (!categoryChanging) {
        auditAction = structuralAction;
      }
    } else if (!categoryChanging) {
      auditAction = correctionPatchAuditAction(roles);
    }
  }

  return { auditAction };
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
