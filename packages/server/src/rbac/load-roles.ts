import { isOfficialRole, type OfficialRole, type Role } from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import type { RequestAuth, ResolvedRoles } from "./types.js";

type AssignmentRow = { role: string };

/**
 * Read an official's current roles from OfficialAssignment.
 * Never use roles embedded in a QR token or session cookie (SPEC.md 5.2).
 */
export function loadOfficialRoles(db: SqliteDatabase, officialId: string): OfficialRole[] {
  const rows = db
    .prepare(
      `SELECT role FROM OfficialAssignment
       WHERE official_id = ?
       ORDER BY role ASC`,
    )
    .all(officialId) as AssignmentRow[];

  const roles: OfficialRole[] = [];
  for (const row of rows) {
    if (isOfficialRole(row.role) && !roles.includes(row.role)) {
      roles.push(row.role);
    }
  }
  return roles;
}

/**
 * Resolve the caller's effective roles for a permission check.
 * System Admin sessions get `system_admin` only; officials are loaded from SQLite.
 */
export type ResolveRolesOptions = {
  /** When false, ignore session demo_role overlay (SPEC.md 5.5). */
  demoMode?: boolean;
};

export function resolveRolesForAuth(
  db: SqliteDatabase,
  auth: RequestAuth,
  options: ResolveRolesOptions = {},
): ResolvedRoles {
  if (auth.kind === "system_admin") {
    const demoRole = options.demoMode === true ? (auth.demoRole ?? null) : null;
    if (demoRole) {
      return { roles: [demoRole], officialRoles: [demoRole] };
    }
    const roles: readonly Role[] = ["system_admin"];
    return { roles, officialRoles: [] };
  }

  const officialRoles = loadOfficialRoles(db, auth.officialId);
  return {
    roles: officialRoles,
    officialRoles,
  };
}
