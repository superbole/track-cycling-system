import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";

const ADMIN_PASSWORD_KEYLEN = 32;
const ADMIN_PASSWORD_SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, ADMIN_PASSWORD_KEYLEN, ADMIN_PASSWORD_SCRYPT, (error, derived) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(derived);
    });
  });
}

export type AdminPasswordVerifier = (provided: string) => Promise<boolean>;

/**
 * Hash the configured System Admin password once, then compare each attempt
 * with one async scrypt of the provided password (SPEC.md 5.4).
 * Derived keys are always 32 bytes so timingSafeEqual never throws on length.
 */
export function createAdminPasswordVerifier(expected: string): AdminPasswordVerifier {
  const salt = randomBytes(16);
  const expectedHash = scryptSync(expected, salt, ADMIN_PASSWORD_KEYLEN, ADMIN_PASSWORD_SCRYPT);

  return async (provided: string): Promise<boolean> => {
    const providedHash = await scryptAsync(provided, salt);
    return timingSafeEqual(providedHash, expectedHash);
  };
}

/** Test helper: one-shot constant-time compare using the same verifier. */
export async function adminPasswordsEqual(provided: string, expected: string): Promise<boolean> {
  return createAdminPasswordVerifier(expected)(provided);
}
