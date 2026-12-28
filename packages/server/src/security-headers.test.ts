import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import {
  CONTENT_SECURITY_POLICY,
  CREDENTIAL_CACHE_CONTROL,
  SECURITY_HEADERS,
} from "./security-headers.js";
import type { FastifyInstance } from "fastify";

function expectSecurityHeaders(headers: Record<string, string | string[] | undefined>): void {
  expect(headers["content-security-policy"]).toBe(CONTENT_SECURITY_POLICY);
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"]).toContain("connect-src 'self'");
  expect(headers["content-security-policy"]).toContain("worker-src 'self'");
  expect(headers["x-content-type-options"]).toBe(SECURITY_HEADERS["X-Content-Type-Options"]);
  expect(headers["referrer-policy"]).toBe(SECURITY_HEADERS["Referrer-Policy"]);
}

describe("security headers (SPEC.md 8.1)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const webDistPath = mkdtempSync(path.join(tmpdir(), "tcs-security-headers-"));
    writeFileSync(
      path.join(webDistPath, "index.html"),
      "<!doctype html><html><body><h1>Track Cycling System</h1></body></html>\n",
    );
    app = await buildApp({ webDistPath });
  });

  afterAll(async () => {
    await app.close();
  });

  it("sends the required headers on an API response", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/health",
    });

    expect(response.statusCode).toBe(200);
    expectSecurityHeaders(response.headers);
  });

  it("sends the required headers on the PWA shell", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/",
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Track Cycling System");
    expectSecurityHeaders(response.headers);
  });

  it("does not set Cache-Control: no-store on health", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/health",
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBeUndefined();
    expect(CREDENTIAL_CACHE_CONTROL).toBe("no-store");
  });

  it("sends the required headers on a 404 response", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/missing",
    });

    expect(response.statusCode).toBe(404);
    expectSecurityHeaders(response.headers);
  });
});
