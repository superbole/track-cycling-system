import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ApiErrorResponseSchema } from "@tcs/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { loadQrSigningKey } from "../auth/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";

describe("unexpected errors on API routes (SPEC.md 6.1)", () => {
  let root: string;
  let db: SqliteDatabase;
  let keys: ReturnType<typeof loadQrSigningKey>;

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "tcs-error-handler-"));
    const env = { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "error-test-secret" };
    const paths = resolveDataPaths(env);
    ({ db } = await initDatabase({ paths, env }));
    keys = loadQrSigningKey(paths);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  // Routes from the start, middle and end of the app's start-up, with logins set up as in use.
  it.each([
    ["GET", "/api/v1/auth/me"],
    ["GET", "/api/v1/meetings/1/slot-codes"],
    ["GET", "/api/v1/meetings/1/races"],
    ["GET", "/api/v1/meetings/1/records"],
    ["POST", "/api/v1/meetings/1/slot-codes"],
  ] as const)("%s %s uses the shared error shape and hides the cause", async (method, url) => {
    const app = await buildApp({
      db,
      sessionSecret: "error-test-secret",
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      resolveAuth: () => {
        throw new Error("internal detail");
      },
    });
    try {
      const failed = await app.inject({ method, url });
      expect(failed.statusCode).toBe(500);
      expect(failed.body).not.toContain("internal detail");
      expect(ApiErrorResponseSchema.parse(failed.json()).error.code).toBe("internal_error");
      if (method === "POST") {
        const malformed = await app.inject({
          method,
          url,
          headers: { "content-type": "application/json" },
          payload: "{bad",
        });
        expect(malformed.statusCode).toBe(400);
        expect(ApiErrorResponseSchema.parse(malformed.json()).error.code).toBe("bad_request");
      }
    } finally {
      await app.close();
    }
  });
});
