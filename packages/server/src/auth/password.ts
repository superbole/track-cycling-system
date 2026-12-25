import { scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Fixed application salt for in-memory admin password comparison.
 * The env password is never stored; both sides are hashed with scrypt
 * so length differences neither throw nor leak (SPEC.md 5.4).
 */
const ADMIN_PASSWORD_SALT = Buffer.from("tcs-admin-password-compare-v1", "utf8");
const ADMIN_PASSWORD_KEYLEN = 32;
const ADMIN_PASSWORD_SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

function hashAdminPassword(password: string): Buffer {
  return scryptSync(password, ADMIN_PASSWORD_SALT, ADMIN_PASSWORD_KEYLEN, ADMIN_PASSWORD_SCRYPT);
}

/**
 * Constant-time System Admin password compare (SPEC.md 5.4).
 * Uses scrypt so CodeQL / password-hash guidance is satisfied, then
 * timingSafeEqual on equal-length derived keys.
 */
export function adminPasswordsEqual(provided: string, expected: string): boolean {
  const providedHash = hashAdminPassword(provided);
  const expectedHash = hashAdminPassword(expected);
  return timingSafeEqual(providedHash, expectedHash);
}
