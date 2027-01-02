import { createHash, createPublicKey, verify, type Hash, type JsonWebKey } from "node:crypto";
import { Transform, pipeline } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  DEVICE_PROOF_HEADER,
  DevicePublicKeySchema,
  IDEMPOTENCY_KEY_HEADER,
  deviceProofMessage,
  methodNeedsDeviceProof,
} from "@tcs/shared";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import type { RequestAuth } from "./types.js";

declare module "fastify" {
  interface FastifyContextConfig {
    /** A read that returns login links: it needs the device proof, like a write. */
    deviceProof?: boolean;
  }
}

/** Thrown when a request comes from a browser that cannot prove it holds the login's device key. */
export class DeviceProofError extends Error {
  readonly statusCode = 403;
  readonly code = "device_proof_failed";
  constructor() {
    super(
      "This device could not prove that the login belongs to it. Reload the page and try again. If it still fails, ask the Race Secretary to re-issue your code.",
    );
  }
}

const bodyHashes = new WeakMap<FastifyRequest, Hash>();

/** Hash the body bytes of signed writes while they are read, before any parsing. */
export function registerDeviceProofBodyHash(app: FastifyInstance): void {
  app.addHook("preParsing", (request, _reply, payload, done) => {
    if (request.headers[DEVICE_PROOF_HEADER] === undefined) {
      done(null, payload);
      return;
    }
    const hash = createHash("sha256");
    bodyHashes.set(request, hash);
    const tee = new Transform({
      transform(chunk: Buffer, _encoding, next) {
        hash.update(chunk);
        next(null, chunk);
      },
    });
    // A broken upload destroys `tee`, which the body parser reports.
    pipeline(payload, tee, () => undefined);
    done(null, tee);
  });
}

function headerText(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

function proofIsValid(request: FastifyRequest, storedKey: string): boolean {
  const signature = headerText(request.headers[DEVICE_PROOF_HEADER]);
  const hash = bodyHashes.get(request);
  if (!signature || !hash) {
    return false;
  }
  try {
    const jwk = DevicePublicKeySchema.parse(JSON.parse(storedKey));
    const message = deviceProofMessage({
      method: request.method,
      path: request.raw.url ?? request.url,
      idempotencyKey: headerText(request.headers[IDEMPOTENCY_KEY_HEADER]),
      // A copy, so the check can run more than once for a request.
      bodySha256: hash.copy().digest("hex"),
    });
    return verify(
      "sha256",
      Buffer.from(message),
      {
        key: createPublicKey({ key: jwk as JsonWebKey, format: "jwk" }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(signature, "base64url"),
    );
  } catch {
    return false;
  }
}

/** One audit row per session, so a stolen cookie cannot flood the log. */
function auditFailedProof(
  db: SqliteDatabase,
  auth: Extract<RequestAuth, { kind: "official" }>,
): void {
  const seen = db
    .prepare(
      `SELECT 1 FROM AuditLog WHERE entity = 'session' AND entity_id = ? AND action = 'auth.device_proof_failed'`,
    )
    .get(auth.sessionId);
  if (seen) {
    return;
  }
  writeAuditEntry(db, {
    meetingId: auth.meetingId,
    actor: { tokenId: auth.tokenId, role: "official" },
    action: "auth.device_proof_failed",
    entity: "session",
    entityId: auth.sessionId,
  });
}

/**
 * Every write, and every read that returns login links, on a login bound to a device must be signed with that device's key, so a
 * copied session cookie cannot change anything or claim another login (SPEC.md 5.1, 5.2). Logins without a device key
 * (System Admin, named-person codes) are not affected.
 */
export function requireDeviceProof(
  db: SqliteDatabase,
  request: FastifyRequest,
  auth: RequestAuth,
): void {
  // From the matched route, not the address, which can be written in more than one way.
  const needed =
    methodNeedsDeviceProof(request.method) || request.routeOptions.config.deviceProof === true;
  if (auth.kind !== "official" || !needed) {
    return;
  }
  const row = db
    .prepare(`SELECT single_use, device_public_key FROM QrToken WHERE id = ?`)
    .get(auth.tokenId) as { single_use: number; device_public_key: string | null } | undefined;
  if (row && row.single_use !== 1 && row.device_public_key === null) {
    return;
  }
  if (!row?.device_public_key || !proofIsValid(request, row.device_public_key)) {
    auditFailedProof(db, auth);
    throw new DeviceProofError();
  }
}
