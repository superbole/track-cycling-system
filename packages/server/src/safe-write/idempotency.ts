import { IDEMPOTENCY_KEY_TTL_MS } from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";

export type IdempotencyRecord = {
  sessionId: string;
  key: string;
  requestHash: string;
  responseStatus: number;
  responseBody: string;
  createdAt: string;
};

type IdempotencyRow = {
  session_id: string;
  key: string;
  request_hash: string;
  response_status: number;
  response_body: string;
  created_at: string;
};

function mapRow(row: IdempotencyRow): IdempotencyRecord {
  return {
    sessionId: row.session_id,
    key: row.key,
    requestHash: row.request_hash,
    responseStatus: row.response_status,
    responseBody: row.response_body,
    createdAt: row.created_at,
  };
}

/** Look up a stored idempotency response for this session (SPEC.md 3.2). */
export function findIdempotencyRecord(
  db: SqliteDatabase,
  sessionId: string,
  key: string,
): IdempotencyRecord | undefined {
  const row = db
    .prepare(
      `SELECT session_id, key, request_hash, response_status, response_body, created_at
       FROM IdempotencyKey
       WHERE session_id = ? AND key = ?`,
    )
    .get(sessionId, key) as IdempotencyRow | undefined;
  return row ? mapRow(row) : undefined;
}

/**
 * Store a successful write response. Call inside the same transaction as the
 * mutation and audit row (SPEC.md 6.1).
 */
export function insertIdempotencyRecord(
  db: SqliteDatabase,
  input: {
    sessionId: string;
    key: string;
    requestHash: string;
    responseStatus: number;
    responseBody: unknown;
    createdAt?: string;
  },
): void {
  db.prepare(
    `INSERT INTO IdempotencyKey (
      session_id, key, request_hash, response_status, response_body, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    input.sessionId,
    input.key,
    input.requestHash,
    input.responseStatus,
    JSON.stringify(input.responseBody),
    input.createdAt ?? utcNowIso(),
  );
}

/**
 * Delete IdempotencyKey rows older than 24 hours (SPEC.md 3.2).
 * Returns the number of rows removed.
 */
export function purgeExpiredIdempotencyKeys(
  db: SqliteDatabase,
  options: { now?: Date; maxAgeMs?: number } = {},
): number {
  const now = options.now ?? new Date();
  const maxAgeMs = options.maxAgeMs ?? IDEMPOTENCY_KEY_TTL_MS;
  const cutoff = utcNowIso(new Date(now.getTime() - maxAgeMs));
  const result = db.prepare(`DELETE FROM IdempotencyKey WHERE created_at < ?`).run(cutoff);
  return result.changes;
}

/** Parse a stored response_body JSON string; returns the raw string on failure. */
export function parseStoredResponseBody(responseBody: string): unknown {
  try {
    return JSON.parse(responseBody) as unknown;
  } catch {
    return responseBody;
  }
}
