/** Permission key for PATCH /races/:id/status (SPEC.md section 6.2). */
export function statusPermissionFor(
  target: string,
): "move_race_scheduled_start_list" | "move_race_to_racing_or_provisional" | "cancel_race" {
  if (target === "cancelled") {
    return "cancel_race";
  }
  if (target === "racing" || target === "provisional") {
    return "move_race_to_racing_or_provisional";
  }
  return "move_race_scheduled_start_list";
}
