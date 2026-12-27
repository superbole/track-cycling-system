import { canPerform, permissionForRiderStatus, type Role, type RiderStatusCode } from "@tcs/shared";

export function isRaceBeforeStart(raceStatus: string): boolean {
  return raceStatus === "scheduled" || raceStatus === "start_list";
}

/** No DNS/WD (or other status changes) once the result is locked or the race is cancelled. */
export function isRaceStatusLockedForStatusChanges(raceStatus: string): boolean {
  return raceStatus === "official" || raceStatus === "corrected" || raceStatus === "cancelled";
}

export function isStartListPutBlockedByRacePhase(raceStatus: string): boolean {
  return raceStatus === "racing" || raceStatus === "provisional";
}

export function canManageStartList(roles: readonly Role[]): boolean {
  return canPerform(roles, "manage_start_list");
}

/** Reorder, seed, and start-side edits (same as PUT). */
export function canEditStartListRows(
  roles: readonly Role[],
  startListClosedAt: string | null,
  raceStatus: string,
): boolean {
  if (!canManageStartList(roles)) {
    return false;
  }
  if (isStartListPutBlockedByRacePhase(raceStatus) && !roles.includes("pc")) {
    return false;
  }
  if (startListClosedAt != null && !roles.includes("pc")) {
    return false;
  }
  return true;
}

export function canCloseOrOpenStartList(roles: readonly Role[], raceStatus: string): boolean {
  if (!canManageStartList(roles)) {
    return false;
  }
  if (isStartListPutBlockedByRacePhase(raceStatus) && !roles.includes("pc")) {
    return false;
  }
  return true;
}

export function canSetRiderStatus(
  roles: readonly Role[],
  status: RiderStatusCode | null,
  raceStatus: string,
): boolean {
  if (status === null) {
    return false;
  }
  if (isRaceStatusLockedForStatusChanges(raceStatus)) {
    return false;
  }
  const action = permissionForRiderStatus(status);
  if (!action || !canPerform(roles, action)) {
    return false;
  }
  const beforeStart = isRaceBeforeStart(raceStatus);
  if (status === "DNS") {
    if (roles.includes("pc")) {
      return true;
    }
    if (!canPerform(roles, "set_dns")) {
      return false;
    }
    return beforeStart;
  }
  if ((status === "WD" || status === "DNQ") && !beforeStart) {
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

/** Set or clear a status (clear uses the same timing rules as the status being removed). */
export function canChangeRiderStatus(
  roles: readonly Role[],
  from: RiderStatusCode | null,
  to: RiderStatusCode | null,
  raceStatus: string,
): boolean {
  if (to !== null && from !== null && from !== to) {
    return canSetRiderStatus(roles, from, raceStatus) && canSetRiderStatus(roles, to, raceStatus);
  }
  if (to !== null) {
    return canSetRiderStatus(roles, to, raceStatus);
  }
  if (from === null) {
    return false;
  }
  return canSetRiderStatus(roles, from, raceStatus);
}

export type SwipeAction = "dns" | "wd";

export function swipeActionsForRoles(
  roles: readonly Role[],
  raceStatus: string,
): { right?: SwipeAction; left?: SwipeAction } {
  const out: { right?: SwipeAction; left?: SwipeAction } = {};
  if (isRaceStatusLockedForStatusChanges(raceStatus)) {
    return out;
  }
  if (canChangeRiderStatus(roles, null, "DNS", raceStatus)) {
    out.right = "dns";
  }
  if (canChangeRiderStatus(roles, null, "WD", raceStatus)) {
    out.left = "wd";
  }
  return out;
}

export function isScratchLineStatus(status: RiderStatusCode | null): boolean {
  return status === "DNS" || status === "WD";
}

export function isReadOnlyLineStatus(status: RiderStatusCode | null): boolean {
  return (
    status === "DNQ" || status === "DNF" || status === "DSQ" || status === "WBC" || status === "REL"
  );
}
