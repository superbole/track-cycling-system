import type { OfficialRole } from "@tcs/shared";
import type { QrTokenRecord } from "../auth/tokens.js";
import type { FastifyReply } from "fastify";
import type { WriteAuditEntryInput } from "../audit/write.js";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError } from "../http/index.js";
import { hashWriteRequest } from "../safe-write/hash.js";
import {
  findIdempotencyRecord,
  insertIdempotencyRecord,
  parseStoredResponseBody,
} from "../safe-write/idempotency.js";
import { applyCredentialNoStore } from "../security-headers.js";
import { sendSafeWriteOutcome } from "../safe-write/index.js";

/** Stored in IdempotencyKey instead of loginUrl / qrSvg (SPEC.md 5.1 — credentials not at rest). */
export const ISSUED_TOKEN_IDEMPOTENCY_KIND = "tcs.issued_token_stub.v1" as const;

export type IssuedTokenIdempotencyStub = {
  __kind: typeof ISSUED_TOKEN_IDEMPOTENCY_KIND;
  id: string;
  officialId: string;
  meetingId: string;
  issuedAt: string;
  expiresAt: string;
  roles: OfficialRole[];
  name: string | null;
};

export type IssuedTokenHttpResponse = {
  id: string;
  officialId: string;
  meetingId: string;
  issuedAt: string;
  expiresAt: string;
  roles: OfficialRole[];
  name: string | null;
  loginUrl: string;
  qrSvg: string;
};

export function issuedTokenStubFromQrRecord(record: QrTokenRecord): IssuedTokenIdempotencyStub {
  return {
    __kind: ISSUED_TOKEN_IDEMPOTENCY_KIND,
    id: record.id,
    officialId: record.officialId,
    meetingId: record.meetingId,
    issuedAt: record.issuedAt,
    expiresAt: record.expiresAt,
    roles: record.roles,
    name: record.name,
  };
}

export function toIssuedTokenIdempotencyStub(
  body: IssuedTokenHttpResponse,
): IssuedTokenIdempotencyStub {
  return {
    __kind: ISSUED_TOKEN_IDEMPOTENCY_KIND,
    id: body.id,
    officialId: body.officialId,
    meetingId: body.meetingId,
    issuedAt: body.issuedAt,
    expiresAt: body.expiresAt,
    roles: body.roles,
    name: body.name,
  };
}

export function isIssuedTokenIdempotencyStub(body: unknown): body is IssuedTokenIdempotencyStub {
  return (
    typeof body === "object" &&
    body !== null &&
    (body as IssuedTokenIdempotencyStub).__kind === ISSUED_TOKEN_IDEMPOTENCY_KIND
  );
}

export function stripRevokeResponseForIdempotency<
  T extends { reissued: IssuedTokenHttpResponse | null },
>(body: T): Omit<T, "reissued"> & { reissued: IssuedTokenIdempotencyStub | null } {
  return {
    ...body,
    reissued: body.reissued ? toIssuedTokenIdempotencyStub(body.reissued) : null,
  };
}

export function revokeResponseNeedsRehydrate(body: unknown): body is {
  reissued: IssuedTokenIdempotencyStub | null;
  tokenId: string;
  revokedAt: string;
} {
  return (
    typeof body === "object" &&
    body !== null &&
    "tokenId" in body &&
    "revokedAt" in body &&
    (!("reissued" in body) ||
      body.reissued === null ||
      isIssuedTokenIdempotencyStub((body as { reissued: unknown }).reissued))
  );
}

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

/** Replay idempotent writes; rehydrate token stubs without returning stored credentials. */
export async function replayIdempotentIfPresentAsync(
  db: SqliteDatabase,
  sessionId: string,
  key: string | undefined,
  method: string,
  path: string,
  body: unknown,
  reply: FastifyReply,
  options: {
    rehydrateIssuedToken?: (stub: IssuedTokenIdempotencyStub) => Promise<unknown | null>;
    rehydrateRevoke?: (stored: unknown) => Promise<unknown | null>;
  } = {},
): Promise<boolean> {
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

  const parsed = parseStoredResponseBody(cached.responseBody);

  if (options.rehydrateIssuedToken && isIssuedTokenIdempotencyStub(parsed)) {
    const rehydrated = await options.rehydrateIssuedToken(parsed);
    if (!rehydrated) {
      void sendApiError(
        reply,
        409,
        "token_inactive",
        "The issued token is no longer active; use a new Idempotency-Key to mint another",
      );
      return true;
    }
    applyCredentialNoStore(reply);
    void sendSafeWriteOutcome(reply, {
      kind: "replay",
      status: cached.responseStatus,
      body: rehydrated,
    });
    return true;
  }

  if (options.rehydrateRevoke && revokeResponseNeedsRehydrate(parsed)) {
    const rehydrated = await options.rehydrateRevoke(parsed);
    if (!rehydrated) {
      void sendApiError(
        reply,
        409,
        "token_inactive",
        "The re-issued token is no longer active; use a new Idempotency-Key to try again",
      );
      return true;
    }
    applyCredentialNoStore(reply);
    void sendSafeWriteOutcome(reply, {
      kind: "replay",
      status: cached.responseStatus,
      body: rehydrated,
    });
    return true;
  }

  void sendSafeWriteOutcome(reply, {
    kind: "replay",
    status: cached.responseStatus,
    body: parsed,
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
