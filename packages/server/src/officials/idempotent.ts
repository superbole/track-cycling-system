import type { FastifyReply } from "fastify";
import type { WriteAuditEntryInput } from "../audit/write.js";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { hashWriteRequest } from "../safe-write/hash.js";
import {
  findIdempotencyRecord,
  insertIdempotencyRecord,
  parseStoredResponseBody,
} from "../safe-write/idempotency.js";
import { sendApiError } from "../http/index.js";
import { sendSafeWriteOutcome } from "../safe-write/index.js";

export function replayIdempotentIfPresent(
  db: SqliteDatabase,
  sessionId: string,
  key: string | undefined,
  method: string,
  path: string,
  body: unknown,
  reply: FastifyReply,
): boolean {
  if (!key) {
    return false;
  }
  const cached = findIdempotencyRecord(db, sessionId, key);
  if (!cached) {
    return false;
  }
  const requestHash = hashWriteRequest(method, path, body);
  if (cached.requestHash !== requestHash) {
    void sendApiError(
      reply,
      422,
      "idempotency_key_reuse",
      "Idempotency-Key was already used with a different request",
    );
    return true;
  }
  void sendSafeWriteOutcome(reply, {
    kind: "replay",
    status: cached.responseStatus,
    body: parseStoredResponseBody(cached.responseBody),
  });
  return true;
}

export function storeIdempotentSuccess<TResponse>(options: {
  db: SqliteDatabase;
  sessionId: string;
  key: string | undefined;
  method: string;
  path: string;
  body: unknown;
  status: number;
  response: TResponse;
  audit?: WriteAuditEntryInput;
}): TResponse {
  const run = options.db.transaction(() => {
    if (options.audit) {
      writeAuditEntry(options.db, options.audit);
    }
    if (options.key) {
      insertIdempotencyRecord(options.db, {
        sessionId: options.sessionId,
        key: options.key,
        requestHash: hashWriteRequest(options.method, options.path, options.body),
        responseStatus: options.status,
        responseBody: options.response,
      });
    }
    return options.response;
  });
  return run();
}
