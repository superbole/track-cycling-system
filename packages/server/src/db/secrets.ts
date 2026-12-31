import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import type { DataPaths } from "./paths.js";

const SESSION_SECRET_BYTES = 32;

/**
 * Session secret from `TCS_SESSION_SECRET`, otherwise generated and stored in
 * the data directory (SPEC.md 2.3). The env value is written to the file so
 * backups include it.
 */
export function ensureSessionSecret(
  paths: DataPaths,
  env: NodeJS.ProcessEnv = process.env,
): string {
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });

  const fromEnv = env.TCS_SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length > 0) {
    writeFileSync(paths.sessionSecretPath, fromEnv, { mode: 0o600 });
    return fromEnv;
  }

  if (!existsSync(paths.sessionSecretPath)) {
    const secret = randomBytes(SESSION_SECRET_BYTES).toString("hex");
    writeFileSync(paths.sessionSecretPath, secret, { mode: 0o600 });
    return secret;
  }

  return readFileSync(paths.sessionSecretPath, "utf8");
}

/** Replace the stored session secret with a fresh random one (restore --new-key). */
export function replaceSessionSecret(paths: DataPaths): void {
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  writeFileSync(paths.sessionSecretPath, randomBytes(SESSION_SECRET_BYTES).toString("hex"), {
    mode: 0o600,
  });
}

export function readOptionalSecretFile(filePath: string): Buffer | undefined {
  if (!existsSync(filePath)) {
    return undefined;
  }
  return readFileSync(filePath);
}

export function writeSecretFile(filePath: string, contents: Buffer | string): void {
  mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  writeFileSync(filePath, contents, { mode: 0o600 });
}
