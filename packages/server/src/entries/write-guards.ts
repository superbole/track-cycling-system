import {
  canPerform,
  entryRacingStarted,
  entryStartListClosed,
  type EntryDiscipline,
  type Role,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { listRacesForMeeting, toRaceResponse } from "../races/store.js";
import { getCategoryById, type EntryJoinRow } from "./store.js";
import { EntryWriteError } from "./errors.js";

export type EntryWriteSnapshot = {
  categoryId: string;
  events: EntryDiscipline[];
};

export function loadMeetingWriteRaces(db: SqliteDatabase, meetingId: string) {
  return listRacesForMeeting(db, meetingId).map(toRaceResponse);
}

export function addScratchPermissionForContext(
  roles: readonly Role[],
  races: ReturnType<typeof loadMeetingWriteRaces>,
  context: EntryWriteSnapshot,
): "add_scratch_before_close" | "add_scratch_after_close" {
  const closed = entryStartListClosed(races, context.categoryId, context.events);
  const action = closed ? "add_scratch_after_close" : "add_scratch_before_close";
  if (!canPerform(roles, action)) {
    throw new EntryWriteError(
      "entry_write_forbidden",
      403,
      closed
        ? "After the start list closes, only the PC may add or change entries for this rider"
        : "You do not have permission to add or change entries for this rider",
    );
  }
  return action;
}

export function assertAddScratchPermission(
  roles: readonly Role[],
  races: ReturnType<typeof loadMeetingWriteRaces>,
  context: EntryWriteSnapshot,
): "add_scratch_before_close" | "add_scratch_after_close" {
  return addScratchPermissionForContext(roles, races, context);
}

export function assertCategoryChangePermission(
  roles: readonly Role[],
  races: ReturnType<typeof loadMeetingWriteRaces>,
  current: EntryWriteSnapshot,
  nextCategoryId: string,
): void {
  const racingStarted =
    entryRacingStarted(races, current.categoryId, current.events) ||
    entryRacingStarted(races, nextCategoryId, current.events);
  const action = racingStarted ? "change_category_after_racing" : "change_category_before_racing";
  if (!canPerform(roles, action)) {
    throw new EntryWriteError(
      "category_change_forbidden",
      403,
      racingStarted
        ? "After racing starts, only the PC may change category for this rider"
        : "You do not have permission to change category for this rider",
    );
  }
}

function entryCategoryLockedByRacing(
  races: ReturnType<typeof loadMeetingWriteRaces>,
  context: EntryWriteSnapshot,
): boolean {
  return entryRacingStarted(races, context.categoryId, context.events);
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

export function assertEntryPatchAllowed(
  db: SqliteDatabase,
  roles: readonly Role[],
  meetingId: string,
  current: EntryJoinRow,
  patch: {
    categoryId?: string | undefined;
    events?: EntryDiscipline[] | undefined;
    gender?: "M" | "W" | "X" | undefined;
  },
): "add_scratch_before_close" | "add_scratch_after_close" {
  const races = loadMeetingWriteRaces(db, meetingId);
  const nextCategoryId = patch.categoryId ?? current.categoryId;
  const nextEvents = patch.events ?? (JSON.parse(current.events) as EntryDiscipline[]);
  const context: EntryWriteSnapshot = { categoryId: nextCategoryId, events: nextEvents };

  const addScratchAction = assertAddScratchPermission(roles, races, context);

  const categoryChanging =
    patch.categoryId !== undefined && patch.categoryId !== current.categoryId;
  const snapshot = entryJoinSnapshot(current);
  if (categoryChanging) {
    assertCategoryChangePermission(roles, races, snapshot, nextCategoryId);
  }

  const categoryLocked =
    entryCategoryLockedByRacing(races, snapshot) &&
    !canPerform(roles, "change_category_after_racing");
  const genderChanging = patch.gender !== undefined && patch.gender !== current.gender;
  if (categoryLocked && genderChanging) {
    throw new EntryWriteError(
      "category_change_forbidden",
      403,
      "Gender cannot be changed while category is locked after racing starts",
    );
  }

  if (genderChanging || categoryChanging) {
    const gender = patch.gender ?? current.gender;
    assertGenderConsistentWithCategory(db, nextCategoryId, gender);
  }

  return addScratchAction;
}

export function entryJoinSnapshot(row: EntryJoinRow): EntryWriteSnapshot {
  return {
    categoryId: row.categoryId,
    events: JSON.parse(row.events) as EntryDiscipline[],
  };
}
