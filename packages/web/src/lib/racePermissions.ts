import { canPerform, isRacingRollbackToSchedule, type RaceStatus, type Role } from "@tcs/shared";

export function canBuildProgramme(roles: readonly Role[]): boolean {
  return canPerform(roles, "build_programme_before_publication");
}

export function canShortenPublishedRace(roles: readonly Role[]): boolean {
  return canPerform(roles, "change_distances_after_publication");
}

export function canChangeRaceStatus(roles: readonly Role[]): boolean {
  return (
    canPerform(roles, "move_race_scheduled_start_list") ||
    canPerform(roles, "move_race_to_racing_or_provisional") ||
    canPerform(roles, "cancel_race")
  );
}

/** Whether the signed-in roles may choose this target status from the current one. */
export function canSelectRaceStatusTarget(
  roles: readonly Role[],
  current: RaceStatus,
  target: RaceStatus,
): boolean {
  if (target === "official" || target === "corrected") {
    return false;
  }
  if (isRacingRollbackToSchedule(current, target)) {
    return roles.includes("pc");
  }
  return true;
}
