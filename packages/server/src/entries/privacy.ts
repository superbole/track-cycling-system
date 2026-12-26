import type { Role } from "@tcs/shared";

/**
 * CSA ID is private official-use data (SPEC.md 8.2).
 * Live-screen sessions see public fields only.
 */
export function canViewCsaId(roles: readonly Role[]): boolean {
  if (roles.includes("system_admin")) {
    return true;
  }
  return roles.some((role) => role !== "live_screen");
}
