/** Header that carries the device's signature on a write (SPEC.md 5.2). */
export const DEVICE_PROOF_HEADER = "x-device-proof" as const;

/** Methods that change nothing and so need no device proof. */
export function methodNeedsDeviceProof(method: string): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

/**
 * The exact text a device signs for one write. The idempotency key is part of it, so a repeated
 * request can only return the stored reply, and no clock has to agree.
 */
export function deviceProofMessage(input: {
  method: string;
  /** Path and query as sent, without the host. */
  path: string;
  /** Empty when the request has no idempotency key. */
  idempotencyKey: string;
  /** SHA-256 of the body bytes as lower-case hex; of zero bytes when there is no body. */
  bodySha256: string;
}): string {
  return [
    "tcs-device-proof-v1",
    input.method.toUpperCase(),
    input.path,
    input.idempotencyKey,
    input.bodySha256,
  ].join("\n");
}
