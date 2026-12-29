import {
  canPerform,
  entryCategoryOrGenderLockedAny,
  entryProgrammeLockedAny,
  SYSTEM_ADMIN_ROLE,
  type EntryDiscipline,
  type EntryWriteRace,
  type OfficialRole,
  type RaceResponse,
  type Role,
} from "@tcs/shared";

/** CSA ID is hidden from live-screen-only sessions (SPEC.md 8.2). */
export function canViewCsaId(roles: readonly Role[]): boolean {
  if (roles.includes(SYSTEM_ADMIN_ROLE)) {
    return true;
  }
  return roles.some((role) => role !== "live_screen");
}

export function effectiveOfficialRoles(
  auth:
    { kind: "official"; roles: Role[] } | { kind: "system_admin"; demoRole: OfficialRole | null },
): Role[] {
  if (auth.kind === "official") {
    return auth.roles;
  }
  return auth.demoRole ? [auth.demoRole] : ["system_admin"];
}

export function racesToEntryWriteContext(races: readonly RaceResponse[]): EntryWriteRace[] {
  return races.map((race) => ({
    status: race.status,
    discipline: race.discipline,
    categories: race.categories,
    startListClosedAt: race.startListClosedAt,
  }));
}

/** Category or gender locked for current or draft programme snapshot (SPEC.md 5.6). */
export function entryCategoryOrGenderLocked(
  races: readonly RaceResponse[],
  categoryId: string,
  events: readonly EntryDiscipline[],
  draftCategoryId?: string,
  draftEvents?: readonly EntryDiscipline[],
): boolean {
  const writeRaces = racesToEntryWriteContext(races);
  const snapshots = [
    { categoryId, events },
    {
      categoryId: draftCategoryId ?? categoryId,
      events: draftEvents ?? events,
    },
  ];
  return entryCategoryOrGenderLockedAny(writeRaces, snapshots);
}

/** Programme add/scratch locked for current or draft snapshot. */
export function entryProgrammeStructuralLocked(
  races: readonly RaceResponse[],
  categoryId: string,
  events: readonly EntryDiscipline[],
  draftCategoryId?: string,
  draftEvents?: readonly EntryDiscipline[],
): boolean {
  const writeRaces = racesToEntryWriteContext(races);
  return entryProgrammeLockedAny(writeRaces, [
    { categoryId, events },
    {
      categoryId: draftCategoryId ?? categoryId,
      events: draftEvents ?? events,
    },
  ]);
}

/** SPEC.md 5.6: category and gender edits when programme or racing locks them. */
export function canChangeEntryCategory(roles: readonly Role[], locked: boolean): boolean {
  if (locked) {
    return canPerform(roles, "change_category_after_racing");
  }
  return canPerform(roles, "change_category_before_racing");
}

export function canChangeEntryProgramme(roles: readonly Role[], programmeLocked: boolean): boolean {
  if (programmeLocked) {
    return canPerform(roles, "add_scratch_after_close");
  }
  return (
    canPerform(roles, "add_scratch_before_close") || canPerform(roles, "add_scratch_after_close")
  );
}

/** SPEC.md 5.6: day-entry add/correct uses add_scratch_* (before/after close). */
export function canAddOrEditEntries(roles: readonly Role[]): boolean {
  return (
    canPerform(roles, "add_scratch_before_close") || canPerform(roles, "add_scratch_after_close")
  );
}

export function canImportEntriesCsv(roles: readonly Role[]): boolean {
  return canPerform(roles, "import_entries_or_records");
}
