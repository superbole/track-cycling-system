import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_DATA_DIR, ensureDataDir, loadConfig } from "./config.js";

describe("loadConfig", () => {
  const scratchDirs: string[] = [];

  afterEach(() => {
    for (const dir of scratchDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("applies SPEC.md 2.3 defaults", () => {
    const config = loadConfig({});

    expect(config.mode).toBe("local");
    expect(config.port).toBe(8080);
    expect(config.host).toBe("0.0.0.0");
    expect(config.dataDir).toBe(path.resolve(DEFAULT_DATA_DIR));
    expect(config.demoMode).toBe(false);
    expect(config.adminPassword).toBeUndefined();
    expect(config.publicUrl).toBeUndefined();
    expect(config.backupDir).toBeUndefined();
    expect(config.trustProxy).toBeUndefined();
    expect(config.sessionSecret).toBeUndefined();
    expect(config.cookieSecure).toBe(false);
  });

  it("reads environment overrides", () => {
    const config = loadConfig({
      TCS_MODE: "cloud",
      PORT: "9000",
      HOST: "127.0.0.1",
      TCS_DATA_DIR: "/custom-data",
      TCS_DEMO_MODE: "true",
      TCS_ADMIN_PASSWORD: "not-a-real-secret",
      TCS_PUBLIC_URL: "https://tcs.example.local",
      TCS_BACKUP_DIR: "/mnt/usb",
      TCS_TRUST_PROXY: "10.0.0.1",
      TCS_SESSION_SECRET: "session-placeholder",
      TCS_WEB_DIST: "/app/web",
    });

    expect(config).toMatchObject({
      mode: "cloud",
      port: 9000,
      host: "127.0.0.1",
      dataDir: path.resolve("/custom-data"),
      demoMode: true,
      adminPassword: "not-a-real-secret",
      publicUrl: "https://tcs.example.local",
      backupDir: "/mnt/usb",
      trustProxy: "10.0.0.1",
      sessionSecret: "session-placeholder",
      cookieSecure: true,
      webDistPath: "/app/web",
    });
  });

  it("enables demo mode only for the exact string true", () => {
    expect(loadConfig({ TCS_DEMO_MODE: "true" }).demoMode).toBe(true);
    expect(loadConfig({}).demoMode).toBe(false);
    expect(loadConfig({ TCS_DEMO_MODE: "" }).demoMode).toBe(false);
    expect(loadConfig({ TCS_DEMO_MODE: "false" }).demoMode).toBe(false);
    expect(loadConfig({ TCS_DEMO_MODE: "1" }).demoMode).toBe(false);
    expect(loadConfig({ TCS_DEMO_MODE: "TRUE" }).demoMode).toBe(false);
    expect(loadConfig({ TCS_DEMO_MODE: " yes " }).demoMode).toBe(false);
  });

  it("defaults cookieSecure from mode and public URL", () => {
    expect(loadConfig({ TCS_MODE: "cloud" }).cookieSecure).toBe(true);
    // Cloud mode stays Secure even when the public URL is plain HTTP.
    expect(
      loadConfig({ TCS_MODE: "cloud", TCS_PUBLIC_URL: "http://tcs.example.local" }).cookieSecure,
    ).toBe(true);
    expect(
      loadConfig({ TCS_MODE: "local", TCS_PUBLIC_URL: "http://192.168.1.10:8080" }).cookieSecure,
    ).toBe(false);
    expect(
      loadConfig({
        TCS_MODE: "local",
        TCS_PUBLIC_URL: "http://192.168.1.10:8080",
        TCS_COOKIE_SECURE: "true",
      }).cookieSecure,
    ).toBe(true);
    expect(
      loadConfig({
        TCS_MODE: "local",
        TCS_PUBLIC_URL: "https://tcs.example.local",
        TCS_COOKIE_SECURE: "FALSE",
      }).cookieSecure,
    ).toBe(false);
  });

  it("rejects unknown TCS_COOKIE_SECURE values", () => {
    expect(() => loadConfig({ TCS_COOKIE_SECURE: "yes" })).toThrow(/Invalid TCS_COOKIE_SECURE/);
    expect(() => loadConfig({ TCS_COOKIE_SECURE: "TRUE " })).not.toThrow();
    expect(loadConfig({ TCS_MODE: "local", TCS_COOKIE_SECURE: "TRUE" }).cookieSecure).toBe(true);
    expect(loadConfig({ TCS_MODE: "local", TCS_COOKIE_SECURE: "0" }).cookieSecure).toBe(false);
  });

  it("refuses cookieSecure=false in cloud mode", () => {
    expect(() => loadConfig({ TCS_MODE: "cloud", TCS_COOKIE_SECURE: "false" })).toThrow(
      /TCS_COOKIE_SECURE=false is not allowed when TCS_MODE=cloud/,
    );
    expect(() => loadConfig({ TCS_MODE: "cloud", TCS_COOKIE_SECURE: "0" })).toThrow(
      /TCS_COOKIE_SECURE=false is not allowed when TCS_MODE=cloud/,
    );
  });

  it("rejects unknown TCS_MODE values", () => {
    expect(() => loadConfig({ TCS_MODE: "staging" })).toThrow(/Invalid TCS_MODE/);
  });

  it("creates the data directory when missing", () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "tcs-data-"));
    scratchDirs.push(dataDir);
    const nested = path.join(dataDir, "nested");

    ensureDataDir(nested);

    expect(statSync(nested).isDirectory()).toBe(true);
  });
});
