import { canPerform, permissionForRiderStatus, type Role, type RiderStatusCode } from "@tcs/shared";

export function canManageStartList(roles: readonly Role[]): boolean {
  return canPerform(roles, "manage_start_list");
}

export function canEditStartListRows(
  roles: readonly Role[],
  startListClosedAt: string | null,
): boolean {
  if (!canManageStartList(roles)) {
    return false;
  }
  if (startListClosedAt == null) {
    return true;
  }
  return roles.includes("pc");
}

export function canSetRiderStatus(
  roles: readonly Role[],
  status: RiderStatusCode | null,
  raceStatus: string,
): boolean {
  if (status === null) {
    return false;
  }
  const action = permissionForRiderStatus(status);
  if (!action || !canPerform(roles, action)) {
    return false;
  }
  const beforeStart = raceStatus === "scheduled" || raceStatus === "start_list";
  if ((status === "DNS" || status === "WD" || status === "DNQ") && !beforeStart) {
    return roles.includes("pc");
  }
  if (
    (status === "DNF" || status === "DSQ" || status === "WBC" || status === "REL") &&
    beforeStart
  ) {
    return roles.includes("pc");
  }
  return true;
}
