import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time password compare via fixed-length SHA-256 digests
 * (SPEC.md 5.4). Length differences neither throw nor leak via
 * timingSafeEqual, because both digests are always 32 bytes.
 */
export function adminPasswordsEqual(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}
