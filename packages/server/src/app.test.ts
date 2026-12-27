import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { logMissingAuthConfiguration } from "./app-auth-warnings.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "./db/index.js";
import { createResolveAuth, loadQrSigningKey } from "./auth/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function openTestDb(): Promise<{
  db: SqliteDatabase;
  sessionSecret: string;
  paths: ReturnType<typeof resolveDataPaths>;
}> {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-app-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "app-test-secret" },
  });
  return { db, sessionSecret: "app-test-secret", paths };
}

describe("buildApp cookie defaults", () => {
  it("defaults cookieSecure to true when omitted", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const keys = loadQrSigningKey(paths);
    const app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
      sessionSecret,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      adminPassword: "app-test-admin-password",
    });
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/admin/login",
        payload: { password: "app-test-admin-password" },
      });
      expect(login.statusCode).toBe(200);
      const setCookie = login.headers["set-cookie"];
      const header = Array.isArray(setCookie) ? setCookie.join(";") : String(setCookie ?? "");
      expect(header.toLowerCase()).toContain("secure");
    } finally {
      await app.close();
      db.close();
    }
  });
});

describe("logMissingAuthConfiguration", () => {
  it("warns when a database is supplied without session auth keys", async () => {
    const { db } = await openTestDb();
    const warnings: string[] = [];
    try {
      const message = logMissingAuthConfiguration({
        db,
        log: (line) => warnings.push(line),
      });
      expect(message).toContain("sessionSecret");
      expect(message).toContain("qrPublicKey");
      expect(warnings).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("logs a warning during buildApp when auth keys are missing", async () => {
    const { db } = await openTestDb();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const app = await buildApp({ db });
      await app.close();
      expect(
        warn.mock.calls.some((call) =>
          String(call[0]).includes("auth configuration is incomplete"),
        ),
      ).toBe(true);
    } finally {
      warn.mockRestore();
      db.close();
    }
  });
});
