export type RaceWriteErrorCode =
  | "not_found"
  | "unknown_category"
  | "event_no_taken"
  | "meeting_published"
  | "distances_locked"
  | "race_locked"
  | "cancel_reason_required"
  | "cancel_not_allowed"
  | "status_not_allowed"
  | "programme_locked"
  | "start_list_closed"
  | "start_list_race_underway"
  | "start_list_drop_forbidden"
  | "entry_not_eligible"
  | "start_list_row_missing"
  | "status_before_start_only"
  | "status_after_close";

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
