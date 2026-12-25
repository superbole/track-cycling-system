import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import type { DataPaths } from "./paths.js";

const SESSION_SECRET_BYTES = 32;

/** Ensure the session secret file exists under the data directory (SPEC.md 2.3). */
export function ensureSessionSecret(paths: DataPaths): string {
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });

  if (!existsSync(paths.sessionSecretPath)) {
    const secret = randomBytes(SESSION_SECRET_BYTES).toString("hex");
    writeFileSync(paths.sessionSecretPath, secret, { mode: 0o600 });
    return secret;
  }

  return readFileSync(paths.sessionSecretPath, "utf8");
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
