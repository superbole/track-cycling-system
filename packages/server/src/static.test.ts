import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { isPrivatePath } from "./http/private-paths.js";
import type { FastifyInstance } from "fastify";

const PRIVATE_FILES = [
  ".env",
  ".git/config",
  "backup.sql",
  "tcs.sqlite",
  "tcs.sqlite-wal",
  "backups/day.tar.gz",
  "server.LOG",
  "data.zip",
];

/** Send the path exactly as written; `inject` and `fetch` would resolve `..` before sending. */
function rawGet(port: number, rawPath: string): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path: rawPath, agent: false }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (body += chunk));
      response.on("end", () => resolve({ statusCode: response.statusCode ?? 0, body }));
    })
      .on("error", reject)
      .end();
  });
}

describe("PWA static serving", () => {
  let app: FastifyInstance;
  let webDistPath: string;

  beforeAll(async () => {
    webDistPath = mkdtempSync(path.join(tmpdir(), "tcs-web-"));
    writeFileSync(
      path.join(webDistPath, "index.html"),
      "<!doctype html><html><body><h1>Track Cycling System</h1></body></html>\n",
    );
    writeFileSync(path.join(webDistPath, "app.js"), "console.log('shell');\n");
    // Files that must never be served, even if they end up in the web folder.
    for (const dir of [".git", "backups"]) {
      mkdirSync(path.join(webDistPath, dir));
    }
    for (const name of PRIVATE_FILES) {
      writeFileSync(path.join(webDistPath, name), "private content");
    }
    app = await buildApp({ webDistPath });
  });

  afterAll(async () => {
    await app.close();
  });

  it("serves the built index.html at /", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/",
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Track Cycling System");
  });

  it("falls back to index.html for SPA routes", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/officials/live",
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Track Cycling System");
  });

  it("still serves the health API", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/health",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok" });
  });

  it("returns 404 for missing static assets", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/assets/missing.js",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: { code: "not_found", message: "Not found" },
    });
  });

  it("returns 404 for unknown API paths", async () => {
    for (const url of ["/api", "/api/v1/missing"]) {
      const response = await app.inject({
        method: "GET",
        url,
      });

      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        error: { code: "not_found", message: "Not found" },
      });
    }
  });

  it("answers 404 for hidden, database and backup files that exist (#86)", async () => {
    const urls = [
      ...PRIVATE_FILES.map((name) => `/${name}`),
      "/%2eenv",
      "/%2Egit/config",
      "/.git%2fconfig",
      "//.env",
      "/.env?x=1",
      "/backup%2Esql",
      "/%252eenv",
      "/%25252eenv",
      "/%2525252525252eenv",
      "/%252egit%252fconfig",
      "/backup%252Esql",
      "/tcs%25252Edb",
      "/%252eenv%25",
      "/officials/.env",
      "/.git/",
      "/.well-known/.env",
      "/tcs.db",
    ];
    for (const url of urls) {
      for (const method of ["GET", "HEAD"] as const) {
        const response = await app.inject({ method, url });
        expect(response.statusCode, `${method} ${url}`).toBe(404);
        expect(response.body).not.toContain("private content");
        expect(response.body).not.toContain("<html");
      }
    }
  });

  it("never serves a private file through /api/ and a parent directory (#573)", async () => {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = app.server.address() as AddressInfo;
    for (const rawPath of [
      "/api/../.env",
      "/api/%2e%2e/.env",
      "/api/..%2f.env",
      "/api/%252e%252e/.env",
      "/api/../tcs.sqlite",
      "/api/v1/../../tcs.sqlite",
      "/api/../backups/day.tar.gz",
    ]) {
      const response = await rawGet(port, rawPath);
      expect(response.statusCode, rawPath).toBe(404);
      expect(response.body, rawPath).not.toContain("private content");
      expect(response.body, rawPath).not.toContain("<html");
    }
    // The same way of asking still reaches the API and the app.
    expect((await rawGet(port, "/api/v1/health")).statusCode).toBe(200);
    expect((await rawGet(port, "/")).body).toContain("Track Cycling System");
  });

  it("refuses malformed encoding without a server error (#540)", async () => {
    const response = await app.inject("/%E0%A4%A");
    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain("<html");
  });

  it("still serves addresses with ordinary encoded characters (#540)", async () => {
    for (const url of ["/100%25", "/a%20b", "/J%C3%BCdge", "/50%2525", "/%E2%82%AC/x%25zz"]) {
      expect(isPrivatePath(url), url).toBe(false);
      expect((await app.inject(url)).statusCode, url).toBe(200);
    }
  });

  it("still serves app files and leaves /.well-known/ alone (#86)", async () => {
    expect((await app.inject("/app.js")).statusCode).toBe(200);
    for (const url of ["/", "/.well-known/security.txt", "/meetings/1/entries", "/assets/a.js"]) {
      expect(isPrivatePath(url), url).toBe(false);
    }
    expect(isPrivatePath("/a/.well-known/x")).toBe(true);
    expect(isPrivatePath("/%E0%A4%A")).toBe(true);
  });
});
