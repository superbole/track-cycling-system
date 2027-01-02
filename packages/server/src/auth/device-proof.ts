import { createHash, createPublicKey, verify, type Hash, type JsonWebKey } from "node:crypto";
import { Transform, pipeline } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  DEVICE_PROOF_HEADER,
  DEVICE_PROOF_REPLAYED,
  DevicePublicKeySchema,
  IDEMPOTENCY_KEY_HEADER,
  deviceProofMessage,
  methodNeedsDeviceProof,
  parseDeviceProof,
} from "@tcs/shared";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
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
  constructor(
    readonly code: "device_proof_failed" | typeof DEVICE_PROOF_REPLAYED = "device_proof_failed",
  ) {
    super(
      "This device could not prove that the login belongs to it. Reload the page and try again. If it still fails, ask the Race Secretary to re-issue your code.",
    );
  }
}

/** Requests whose proof was accepted: the check can run more than once for one request. */
const proven = new WeakSet<FastifyRequest>();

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

/** The proof's nonce when this device signed this request, otherwise null. */
function verifiedNonce(request: FastifyRequest, storedKey: string): string | null {
  const proof = parseDeviceProof(headerText(request.headers[DEVICE_PROOF_HEADER]));
  const hash = bodyHashes.get(request);
  if (!proof || !hash) {
    return null;
  }
  try {
    const jwk = DevicePublicKeySchema.parse(JSON.parse(storedKey));
    const message = deviceProofMessage({
      method: request.method,
      path: request.raw.url ?? request.url,
      idempotencyKey: headerText(request.headers[IDEMPOTENCY_KEY_HEADER]),
      // A copy, so the check can run more than once for a request.
      bodySha256: hash.copy().digest("hex"),
      nonce: proof.nonce,
    });
    const valid = verify(
      "sha256",
      Buffer.from(message),
      {
        key: createPublicKey({ key: jwk as JsonWebKey, format: "jwk" }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(proof.signature, "base64url"),
    );
    return valid ? proof.nonce : null;
  } catch {
    return null;
  }
}

/** Marks a nonce as used. False when it was used before. */
function spendNonce(db: SqliteDatabase, nonce: string): boolean {
  return (
    db
      .prepare(`INSERT OR IGNORE INTO DeviceProofNonce (nonce, created_at) VALUES (?, ?)`)
      .run(nonce, utcNowIso()).changes === 1
  );
}

/** One audit row per session and kind, so a stolen cookie cannot flood the log. */
function auditFailedProof(
  db: SqliteDatabase,
  auth: Extract<RequestAuth, { kind: "official" }>,
  action: "auth.device_proof_failed" | "auth.device_proof_replayed",
): void {
  const seen = db
    .prepare(`SELECT 1 FROM AuditLog WHERE entity = 'session' AND entity_id = ? AND action = ?`)
    .get(auth.sessionId, action);
  if (seen) {
    return;
  }
  writeAuditEntry(db, {
    meetingId: auth.meetingId,
    actor: { tokenId: auth.tokenId, role: "official" },
    action,
    entity: "session",
    entityId: auth.sessionId,
  });
}

/**
 * Every write, and every read that returns login links, on a login bound to a device must be signed with that device's key, so a
 * copied session cookie cannot change anything or claim another login (SPEC.md 5.1, 5.2). Each
 * proof works once, so a captured request cannot be sent again either. Logins without a device key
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
  if (auth.kind !== "official" || !needed || proven.has(request)) {
    return;
  }
  const row = db
    .prepare(`SELECT single_use, device_public_key FROM QrToken WHERE id = ?`)
    .get(auth.tokenId) as { single_use: number; device_public_key: string | null } | undefined;
  if (row && row.single_use !== 1 && row.device_public_key === null) {
    return;
  }
  const nonce = row?.device_public_key ? verifiedNonce(request, row.device_public_key) : null;
  if (nonce === null) {
    auditFailedProof(db, auth, "auth.device_proof_failed");
    throw new DeviceProofError();
  }
  if (!spendNonce(db, nonce)) {
    auditFailedProof(db, auth, "auth.device_proof_replayed");
    throw new DeviceProofError(DEVICE_PROOF_REPLAYED);
  }
  proven.add(request);
}
