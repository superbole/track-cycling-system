import type { SqliteDatabase } from "../db/open.js";

/** A change to a reopened race came without the reason the audit log needs (SPEC.md 6.1). */
export class CorrectionReasonRequiredError extends Error {
  readonly code = "correction_reason_required";
  readonly status = 400;

  constructor() {
    super("This race was reopened. Give the reason for the correction.");
    this.name = "CorrectionReasonRequiredError";
  }
}

/**
 * Every result change to a `corrected` race needs a reason, whatever the role. Call inside
 * the write's transaction: the status is read there, and throwing rolls the write back.
 */
export function assertCorrectionReason(
  db: SqliteDatabase,
  raceId: string,
  reason: string | undefined,
): void {
  if (reason !== undefined) return;
  const race = db.prepare(`SELECT status FROM Race WHERE id = ?`).get(raceId) as
    { status: string } | undefined;
  if (race?.status === "corrected") {
    throw new CorrectionReasonRequiredError();
  }
}
