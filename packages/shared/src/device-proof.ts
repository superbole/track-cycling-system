/** Header that carries the device's signature (SPEC.md 5.2). */
export const DEVICE_PROOF_HEADER = "x-device-proof" as const;

/** A proof that was already used. The same device may sign the request again and resend it. */
export const DEVICE_PROOF_REPLAYED = "device_proof_replayed" as const;

/** At least 128 random bits as base64url. */
const PROOF_NONCE = /^[A-Za-z0-9_-]{22,64}$/;

/** The header value: the number used once, a dot, and the signature. */
export function formatDeviceProof(nonce: string, signature: string): string {
  return `${nonce}.${signature}`;
}

export function parseDeviceProof(header: string): { nonce: string; signature: string } | null {
  const [nonce, signature, ...rest] = header.split(".");
  if (!nonce || !signature || rest.length > 0 || !PROOF_NONCE.test(nonce)) {
    return null;
  }
  return { nonce, signature };
}

/** Every write needs a proof. The server also marks the few reads that return login links. */
export function methodNeedsDeviceProof(method: string): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

/**
 * The exact text a device signs for one request. The server accepts each nonce once, so a captured
 * request cannot be sent again, and no clock has to agree (SPEC.md 5.2).
 */
export function deviceProofMessage(input: {
  method: string;
  /** Path and query as sent, without the host. */
  path: string;
  /** Empty when the request has no idempotency key. */
  idempotencyKey: string;
  /** SHA-256 of the body bytes as lower-case hex; of zero bytes when there is no body. */
  bodySha256: string;
  /** Random, new for every request sent, also for a retry. */
  nonce: string;
}): string {
  return [
    "tcs-device-proof-v2",
    input.method.toUpperCase(),
    input.path,
    input.idempotencyKey,
    input.bodySha256,
    input.nonce,
  ].join("\n");
}
