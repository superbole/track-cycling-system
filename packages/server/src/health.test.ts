import { ApiErrorResponseSchema, HealthResponseSchema } from "@tcs/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import type { FastifyInstance } from "fastify";

describe("GET /api/v1/health", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ startedAtMs: Date.now() - 2500 });
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns a validated health payload", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/health",
    });

    expect(response.statusCode).toBe(200);

    const body = HealthResponseSchema.parse(response.json());
    expect(body.status).toBe("ok");
    expect(body.version.length).toBeGreaterThan(0);
    expect(body.uptime).toBeGreaterThanOrEqual(2);
  });

  it("returns JSON 404s when the web build is missing", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/missing",
    });

    expect(response.statusCode).toBe(404);
    expect(ApiErrorResponseSchema.parse(response.json())).toEqual({
      error: { code: "not_found", message: "Not found" },
    });
  });
});
