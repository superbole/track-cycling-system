export type RecordWriteErrorCode =
  | "records_invalid"
  | "records_locked"
  | "records_lock_empty"
  | "records_province_mismatch"
  | "records_province_required"
  | "records_file_too_large"
  | "records_file_type"
  | "records_mapping_invalid"
  | "version_conflict";

export class RecordWriteError extends Error {
  readonly code: RecordWriteErrorCode;
  readonly status: number;

  constructor(code: RecordWriteErrorCode, status: number, message: string) {
    super(message);
    this.name = "RecordWriteError";
    this.code = code;
    this.status = status;
  }
}
