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

/**
 * Whether the signed-in roles may choose this target status from the current one. Mirrors the
 * server (SPEC.md 4.7, 5.6): `official` comes only from sign-off and `corrected` only from
 * reopen, so neither is ever offered.
 */
export function canSelectRaceStatusTarget(
  roles: readonly Role[],
  current: RaceStatus,
  target: RaceStatus,
  published: boolean,
): boolean {
  if (target === current || target === "official" || target === "corrected") {
    return false;
  }
  if (current === "official" || current === "cancelled") {
    return false;
  }
  const isPc = roles.includes("pc");
  if (current === "corrected") {
    return isPc && target === "provisional";
  }
  if (target === "cancelled") {
    const beforeStart = current === "scheduled" || current === "start_list";
    return (
      isPc ||
      (roles.includes("race_secretary") && beforeStart) ||
      (roles.includes("race_director") && !published)
    );
  }
  if (target === "racing" || target === "provisional") {
    return canPerform(roles, "move_race_to_racing_or_provisional");
  }
  if (isRacingRollbackToSchedule(current, target)) {
    return isPc;
  }
  return canPerform(roles, "move_race_scheduled_start_list");
}
