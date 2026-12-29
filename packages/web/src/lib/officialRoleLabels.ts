import {
  OFFICIAL_ROLES,
  SYSTEM_ADMIN_ROLE,
  type AuthMeResponse,
  type OfficialRole,
  type Role,
} from "@tcs/shared";
import { effectiveOfficialRoles } from "./entryPermissions.js";

/** SPEC.md 5.3 / 5.6 role display names (single vocabulary for eyebrows, Officials UI, demo). */
export const OFFICIAL_ROLE_LABELS: Record<OfficialRole, string> = {
  race_secretary: "Race Secretary",
  judge: "Judge",
  judge_referee: "Judge Referee",
  pc: "President of Commissaires",
  race_director: "Race Director",
  live_screen: "Live Screen",
};

export const SESSION_ROLE_LABELS: Record<OfficialRole | typeof SYSTEM_ADMIN_ROLE, string> = {
  system_admin: "System Admin",
  ...OFFICIAL_ROLE_LABELS,
};

export function roleDisplayLabel(role: Role): string {
  if (role in SESSION_ROLE_LABELS) {
    return SESSION_ROLE_LABELS[role as OfficialRole | typeof SYSTEM_ADMIN_ROLE];
  }
  return role;
}

/** Eyebrow label for one or more signed-in official roles (demo mode included). */
export function officialRolesEyebrow(roles: readonly Role[]): string {
  const withoutLive = roles.filter((role) => role !== "live_screen");
  if (withoutLive.length === 0) {
    return "Official";
  }
  const ordered = OFFICIAL_ROLES.filter(
    (role) => role !== "live_screen" && withoutLive.some((item) => item === role),
  );
  const orderedSet = new Set<Role>(ordered);
  const rest = withoutLive.filter((role) => !orderedSet.has(role));
  return [...ordered, ...rest].map((role) => roleDisplayLabel(role)).join(" · ");
}

export function officialEyebrowFromAuth(auth: AuthMeResponse): string {
  return officialRolesEyebrow(effectiveOfficialRoles(auth));
}
