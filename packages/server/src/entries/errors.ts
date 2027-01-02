export type EntryWriteErrorCode =
  | "not_found"
  | "unknown_category"
  | "category_gender_mismatch"
  | "category_change_forbidden"
  | "entry_write_forbidden"
  | "u23_national_only"
  | "race_number_taken"
  | "csa_id_taken"
  | "rider_already_entered"
  | "rider_identity_conflict"
  | "national_id_rejected"
  | "csv_invalid"
  | "race_locked";

export class EntryWriteError extends Error {
  readonly code: EntryWriteErrorCode;
  readonly status: number;

  constructor(code: EntryWriteErrorCode, status: number, message: string) {
    super(message);
    this.name = "EntryWriteError";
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
