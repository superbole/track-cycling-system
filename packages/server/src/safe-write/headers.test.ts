import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";
import { readIdempotencyKey, readIfMatchVersion, resolveExpectedVersion } from "./headers.js";

function requestWithHeaders(headers: Record<string, string | string[]>): FastifyRequest {
  return { headers } as unknown as FastifyRequest;
}

describe("safe-write headers", () => {
  it("reads Idempotency-Key and If-Match (including quoted etag style)", () => {
    expect(
      readIdempotencyKey(requestWithHeaders({ "idempotency-key": "  abc  " })),
    ).toBe("abc");
    expect(readIdempotencyKey(requestWithHeaders({}))).toBeUndefined();

    expect(readIfMatchVersion(requestWithHeaders({ "if-match": "3" }))).toBe(3);
    expect(readIfMatchVersion(requestWithHeaders({ "if-match": '"7"' }))).toBe(7);
    expect(readIfMatchVersion(requestWithHeaders({ "if-match": "nope" }))).toBeUndefined();
  });

  it("prefers If-Match over body.version", () => {
    const request = requestWithHeaders({ "if-match": "4" });
    expect(resolveExpectedVersion(request, 9)).toBe(4);
    expect(resolveExpectedVersion(requestWithHeaders({}), 2)).toBe(2);
    expect(resolveExpectedVersion(requestWithHeaders({}), "2")).toBeUndefined();
  });
});
