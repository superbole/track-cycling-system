import { canPerform, type Role } from "@tcs/shared";

export function canBuildProgramme(roles: readonly Role[]): boolean {
  return canPerform(roles, "build_programme_before_publication");
}

export function canChangeRaceStatus(roles: readonly Role[]): boolean {
  return (
    canPerform(roles, "move_race_scheduled_start_list") ||
    canPerform(roles, "move_race_to_racing_or_provisional") ||
    canPerform(roles, "cancel_race")
  );
}
