import { versionConflictResponse } from "@tcs/shared";
import type { WriteAuditEntryInput } from "../audit/write.js";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { hashWriteRequest } from "./hash.js";
import {
  findIdempotencyRecord,
  insertIdempotencyRecord,
  parseStoredResponseBody,
} from "./idempotency.js";

export type SafeWriteErrorCode =
  | "idempotency_key_required"
  | "version_required"
  | "idempotency_key_reuse"
  | "version_conflict"
  | "not_found";

export type SafeWriteOutcome<TResponse> =
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "error"; status: number; code: SafeWriteErrorCode; message: string }
  | {
      kind: "conflict";
      status: 409;
      body: ReturnType<typeof versionConflictResponse>;
    }
  | { kind: "success"; status: number; body: TResponse };

export type VersionedResource = {
  version: number;
};

/**
 * Run a versioned write with idempotency (SPEC.md 6.1).
 *
 * Caller must already have checked RBAC. Order inside this helper:
 * 1. Idempotency key (replay or 422) before version
 * 2. Version check → 409 with current copy when stale
 * 3. One transaction: mutate + audit + idempotency row
 *
 * Only successful responses are stored for replay. Failed 409s are not stored,
 * so a later retry with an updated If-Match can succeed under the same key.
 */
export function executeVersionedWrite<TResource extends VersionedResource, TResponse>(options: {
  db: SqliteDatabase;
  sessionId: string;
  idempotencyKey: string | undefined;
  method: string;
  path: string;
  /** Raw request body used for the request hash (include version field if sent). */
  body: unknown;
  expectedVersion: number | undefined;
  loadCurrent: () => TResource | null | undefined;
  /**
   * Apply the mutation. Must enforce `WHERE version = expected` (or equivalent)
   * and return null when the row was concurrently updated (→ 409).
   * Called inside the SQLite transaction.
   */
  apply: (current: TResource) => TResponse | null;
  /** Build the audit row from before/after; written in the same transaction. */
  buildAudit: (current: TResource, after: TResponse) => WriteAuditEntryInput;
  /**
   * Optional: map the loaded resource to the `current` field on 409.
   * Defaults to the raw resource.
   */
  toConflictCurrent?: (current: TResource) => unknown;
  successStatus?: number;
  conflictMessage?: string;
}): SafeWriteOutcome<TResponse> {
  const key = options.idempotencyKey;
  if (!key) {
    return {
      kind: "error",
      status: 400,
      code: "idempotency_key_required",
      message: "Idempotency-Key header is required",
    };
  }

  const requestHash = hashWriteRequest(options.method, options.path, options.body);
  const existing = findIdempotencyRecord(options.db, options.sessionId, key);
  if (existing) {
    if (existing.requestHash !== requestHash) {
      return {
        kind: "error",
        status: 422,
        code: "idempotency_key_reuse",
        message: "Idempotency-Key was already used with a different request",
      };
    }
    return {
      kind: "replay",
      status: existing.responseStatus,
      body: parseStoredResponseBody(existing.responseBody),
    };
  }

  if (options.expectedVersion === undefined) {
    return {
      kind: "error",
      status: 400,
      code: "version_required",
      message: "If-Match header or body.version is required",
    };
  }

  const current = options.loadCurrent();
  if (!current) {
    return {
      kind: "error",
      status: 404,
      code: "not_found",
      message: "Resource not found",
    };
  }

  const toCurrent = options.toConflictCurrent ?? ((resource: TResource) => resource);
  const conflictMessage =
    options.conflictMessage ?? "This was changed by another official; reload and check";

  if (current.version !== options.expectedVersion) {
    return {
      kind: "conflict",
      status: 409,
      body: versionConflictResponse(conflictMessage, toCurrent(current)),
    };
  }

  const successStatus = options.successStatus ?? 200;

  try {
    const run = options.db.transaction(() => {
      const after = options.apply(current);
      if (after === null) {
        const latest = options.loadCurrent();
        if (!latest) {
          throw Object.assign(new Error("Resource not found"), { safeWriteCode: "not_found" });
        }
        throw Object.assign(new Error(conflictMessage), {
          safeWriteCode: "version_conflict",
          current: toCurrent(latest),
        });
      }

      writeAuditEntry(options.db, options.buildAudit(current, after));
      insertIdempotencyRecord(options.db, {
        sessionId: options.sessionId,
        key,
        requestHash,
        responseStatus: successStatus,
        responseBody: after,
      });
      return after;
    });

    const body = run();
    return { kind: "success", status: successStatus, body };
  } catch (error) {
    if (typeof error === "object" && error !== null && "safeWriteCode" in error) {
      const coded = error as { safeWriteCode: string; current?: unknown };
      if (coded.safeWriteCode === "version_conflict") {
        return {
          kind: "conflict",
          status: 409,
          body: versionConflictResponse(conflictMessage, coded.current),
        };
      }
      if (coded.safeWriteCode === "not_found") {
        return {
          kind: "error",
          status: 404,
          code: "not_found",
          message: "Resource not found",
        };
      }
    }
    throw error;
  }
}

/**
 * Idempotent write with no version check (e.g. lap events — SPEC.md 6.1).
 * RBAC must already have passed. Only successful responses are stored.
 */
export function executeIdempotentWrite<TResponse>(options: {
  db: SqliteDatabase;
  sessionId: string;
  idempotencyKey: string | undefined;
  method: string;
  path: string;
  body: unknown;
  apply: () => TResponse;
  buildAudit: (after: TResponse) => WriteAuditEntryInput;
  successStatus?: number;
}): SafeWriteOutcome<TResponse> {
  const key = options.idempotencyKey;
  if (!key) {
    return {
      kind: "error",
      status: 400,
      code: "idempotency_key_required",
      message: "Idempotency-Key header is required",
    };
  }

  const requestHash = hashWriteRequest(options.method, options.path, options.body);
  const existing = findIdempotencyRecord(options.db, options.sessionId, key);
  if (existing) {
    if (existing.requestHash !== requestHash) {
      return {
        kind: "error",
        status: 422,
        code: "idempotency_key_reuse",
        message: "Idempotency-Key was already used with a different request",
      };
    }
    return {
      kind: "replay",
      status: existing.responseStatus,
      body: parseStoredResponseBody(existing.responseBody),
    };
  }

  const successStatus = options.successStatus ?? 200;
  const run = options.db.transaction(() => {
    const after = options.apply();
    writeAuditEntry(options.db, options.buildAudit(after));
    insertIdempotencyRecord(options.db, {
      sessionId: options.sessionId,
      key,
      requestHash,
      responseStatus: successStatus,
      responseBody: after,
    });
    return after;
  });

  return { kind: "success", status: successStatus, body: run() };
}
