import { mkdirSync } from "node:fs";
import path from "node:path";

/** Matches SPEC.md 2.3 and the container default. */
export const DEFAULT_DATA_DIR = "/data";

export type AppConfig = {
  mode: "cloud" | "local";
  port: number;
  host: string;
  dataDir: string;
  demoMode: boolean;
  adminPassword: string | undefined;
  publicUrl: string | undefined;
  backupDir: string | undefined;
  trustProxy: string | undefined;
  sessionSecret: string | undefined;
  /**
   * Secure flag for session cookies (SPEC.md 5.2 / 8.1).
   * Cloud mode always requires Secure. Local mode may opt out with
   * TCS_COOKIE_SECURE=false for isolated LAN / localhost HTTP only.
   */
  cookieSecure: boolean;
  webDistPath: string | undefined;
};

function readMode(raw: string | undefined): "cloud" | "local" {
  if (raw === undefined || raw === "") {
    return "local";
  }
  if (raw === "cloud" || raw === "local") {
    return raw;
  }
  throw new Error(`Invalid TCS_MODE "${raw}"; expected "cloud" or "local"`);
}

/**
 * Strict boolean for security-sensitive flags.
 * Accepts case-insensitive true/false/1/0; rejects anything else.
 */
export function readStrictBoolean(
  raw: string | undefined,
  fallback: boolean,
  name: string,
): boolean {
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  throw new Error(`Invalid ${name} "${raw}"; expected true/false or 1/0`);
}

/**
 * Demo mode is enabled only when TCS_DEMO_MODE is exactly "true"
 * (SPEC.md 5.5; fail closed on unset or any other value).
 */
export function readDemoMode(raw: string | undefined): boolean {
  return raw === "true";
}

function readOptional(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === "") {
    return undefined;
  }
  return raw;
}

/**
 * Default Secure cookie policy:
 * - cloud: always Secure
 * - local + https public URL: Secure
 * - local + http public URL (or no URL): not Secure (isolated LAN / localhost only; SPEC.md 5.2)
 */
function defaultCookieSecure(mode: "cloud" | "local", publicUrl: string | undefined): boolean {
  if (mode === "cloud") {
    return true;
  }
  if (publicUrl?.startsWith("https://")) {
    return true;
  }
  return false;
}

/** Load runtime config from SPEC.md 2.3 environment variables. */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  defaults: { webDistPath?: string; dataDir?: string } = {},
): AppConfig {
  const dataDir = path.resolve(env.TCS_DATA_DIR?.trim() || defaults.dataDir || DEFAULT_DATA_DIR);
  const mode = readMode(env.TCS_MODE);
  const publicUrl = readOptional(env.TCS_PUBLIC_URL);
  const cookieSecure = readStrictBoolean(
    env.TCS_COOKIE_SECURE,
    defaultCookieSecure(mode, publicUrl),
    "TCS_COOKIE_SECURE",
  );

  if (mode === "cloud" && !cookieSecure) {
    throw new Error("TCS_COOKIE_SECURE=false is not allowed when TCS_MODE=cloud");
  }

  return {
    mode,
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? "0.0.0.0",
    dataDir,
    demoMode: readDemoMode(env.TCS_DEMO_MODE),
    adminPassword: readOptional(env.TCS_ADMIN_PASSWORD),
    publicUrl,
    backupDir: readOptional(env.TCS_BACKUP_DIR),
    trustProxy: readOptional(env.TCS_TRUST_PROXY),
    sessionSecret: readOptional(env.TCS_SESSION_SECRET),
    cookieSecure,
    webDistPath: env.TCS_WEB_DIST ?? defaults.webDistPath,
  };
}

/** Ensure the data directory exists so the named volume is usable. */
export function ensureDataDir(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true });
}
