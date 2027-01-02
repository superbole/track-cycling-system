export type RaceWriteErrorCode =
  | "not_found"
  | "unknown_category"
  | "event_no_taken"
  | "day_outside_meeting"
  | "meeting_published"
  | "distances_locked"
  | "race_locked"
  | "cancel_reason_required"
  | "cancel_not_allowed"
  | "status_not_allowed"
  | "forbidden"
  | "programme_locked"
  | "programme_conflict"
  | "reorder_invalid"
  | "start_list_closed"
  | "start_list_race_underway"
  | "start_list_drop_forbidden"
  | "entry_not_eligible"
  | "entry_not_on_race"
  | "start_list_row_missing"
  | "status_before_start_only"
  | "ridden_distance_out_of_bounds"
  | "shorten_reason_required"
  | "shorten_not_allowed"
  | "shorten_race_started"
  | "shorten_not_shorter"
  | "shorten_below_sprint_interval"
  | "programme_import_invalid"
  | "programme_import_unsupported"
  | "programme_import_file_too_large"
  | "wrong_discipline"
  | "finish_order_invalid"
  | "winner_time_invalid"
  | "winner_time_required"
  | "results_incomplete"
  | "race_not_started"
  | "record_sign_off_not_allowed"
  | "no_record_flags";

export class RaceWriteError extends Error {
  readonly code: RaceWriteErrorCode;
  readonly status: number;

  constructor(code: RaceWriteErrorCode, status: number, message: string) {
    super(message);
    this.name = "RaceWriteError";
    this.code = code;
    this.status = status;
  }
}

export function isSqliteUniqueConstraint(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code.startsWith("SQLITE_CONSTRAINT")
  );
}
