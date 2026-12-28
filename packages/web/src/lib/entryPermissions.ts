import { canPerform, SYSTEM_ADMIN_ROLE, type OfficialRole, type Role } from "@tcs/shared";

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

/** SPEC.md 5.6: category edits before vs after racing starts. */
export function canChangeEntryCategory(roles: readonly Role[], racingStarted: boolean): boolean {
  if (racingStarted) {
    return canPerform(roles, "change_category_after_racing");
  }
  return canPerform(roles, "change_category_before_racing");
}

export function canAddOrEditEntries(roles: readonly Role[]): boolean {
  return (
    canPerform(roles, "add_scratch_before_close") ||
    canPerform(roles, "add_scratch_after_close")
  );
}

export function canImportEntriesCsv(roles: readonly Role[]): boolean {
  return canPerform(roles, "import_entries_or_records");
}
