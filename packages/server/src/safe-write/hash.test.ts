import { describe, expect, it } from "vitest";
import { canonicalizeForHash, hashWriteRequest } from "./hash.js";

describe("hashWriteRequest", () => {
  it("hashes method, path and body; ignores query string and key order", () => {
    const a = hashWriteRequest("PATCH", "/api/v1/meetings/x?x=1", { b: 1, a: 2 });
    const b = hashWriteRequest("patch", "/api/v1/meetings/x", { a: 2, b: 1 });
    expect(a).toBe(b);
  });

  it("changes when method, path or body changes", () => {
    const base = hashWriteRequest("PATCH", "/api/v1/meetings/x", { name: "A" });
    expect(hashWriteRequest("PUT", "/api/v1/meetings/x", { name: "A" })).not.toBe(base);
    expect(hashWriteRequest("PATCH", "/api/v1/meetings/y", { name: "A" })).not.toBe(base);
    expect(hashWriteRequest("PATCH", "/api/v1/meetings/x", { name: "B" })).not.toBe(base);
  });

  it("canonicalizes nested objects", () => {
    expect(canonicalizeForHash({ z: { b: 1, a: 2 }, y: [3, { d: 4, c: 5 }] })).toEqual({
      y: [3, { c: 5, d: 4 }],
      z: { a: 2, b: 1 },
    });
  });
});
