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
   * Defaults on for HTTPS public URLs and cloud mode; off for local HTTP
   * so inject/dev against plain HTTP still round-trips the cookie.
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

function readBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === "") {
    return fallback;
  }
  return raw === "true" || raw === "1";
}

function readOptional(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === "") {
    return undefined;
  }
  return raw;
}

function defaultCookieSecure(
  mode: "cloud" | "local",
  publicUrl: string | undefined,
): boolean {
  if (publicUrl?.startsWith("https://")) {
    return true;
  }
  if (publicUrl?.startsWith("http://")) {
    return false;
  }
  return mode === "cloud";
}

/** Load runtime config from SPEC.md 2.3 environment variables. */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  defaults: { webDistPath?: string; dataDir?: string } = {},
): AppConfig {
  const dataDir = path.resolve(env.TCS_DATA_DIR?.trim() || defaults.dataDir || DEFAULT_DATA_DIR);
  const mode = readMode(env.TCS_MODE);
  const publicUrl = readOptional(env.TCS_PUBLIC_URL);

  return {
    mode,
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? "0.0.0.0",
    dataDir,
    demoMode: readBoolean(env.TCS_DEMO_MODE, false),
    adminPassword: readOptional(env.TCS_ADMIN_PASSWORD),
    publicUrl,
    backupDir: readOptional(env.TCS_BACKUP_DIR),
    trustProxy: readOptional(env.TCS_TRUST_PROXY),
    sessionSecret: readOptional(env.TCS_SESSION_SECRET),
    cookieSecure: readBoolean(env.TCS_COOKIE_SECURE, defaultCookieSecure(mode, publicUrl)),
    webDistPath: env.TCS_WEB_DIST ?? defaults.webDistPath,
  };
}

/** Ensure the data directory exists so the named volume is usable. */
export function ensureDataDir(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true });
}
