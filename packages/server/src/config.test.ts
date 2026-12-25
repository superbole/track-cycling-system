import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureDataDir, loadConfig } from "./config.js";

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
    expect(config.dataDir).toBe(path.resolve("data"));
    expect(config.demoMode).toBe(false);
    expect(config.adminPassword).toBeUndefined();
    expect(config.publicUrl).toBeUndefined();
    expect(config.backupDir).toBeUndefined();
    expect(config.trustProxy).toBeUndefined();
    expect(config.sessionSecret).toBeUndefined();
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
      webDistPath: "/app/web",
    });
  });

  it("treats unknown TCS_MODE values as local", () => {
    expect(loadConfig({ TCS_MODE: "staging" }).mode).toBe("local");
  });

  it("creates the data directory when missing", () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "tcs-data-"));
    scratchDirs.push(dataDir);
    const nested = path.join(dataDir, "nested");

    ensureDataDir(nested);

    expect(statSync(nested).isDirectory()).toBe(true);
  });
});
