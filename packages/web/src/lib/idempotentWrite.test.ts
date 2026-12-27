import { describe, expect, it, vi } from "vitest";
import { clearIdempotentWriteBinding, resolveIdempotencyKey } from "./idempotentWrite";

describe("resolveIdempotencyKey", () => {
  it("reuses the key when the payload hash matches", () => {
    const first = resolveIdempotencyKey(null, "payload-a");
    const second = resolveIdempotencyKey(first, "payload-a");
    expect(second.key).toBe(first.key);
  });

  it("rotates the key when the payload hash changes", () => {
    vi.stubGlobal("crypto", {
      randomUUID: vi
        .fn()
        .mockReturnValueOnce("11111111-1111-4111-8111-111111111111")
        .mockReturnValueOnce("22222222-2222-4222-8222-222222222222"),
    });
    const first = resolveIdempotencyKey(null, "payload-a");
    const second = resolveIdempotencyKey(first, "payload-b");
    expect(second.key).not.toBe(first.key);
    expect(second.payloadHash).toBe("payload-b");
    vi.unstubAllGlobals();
  });

  it("clears binding after success", () => {
    expect(clearIdempotentWriteBinding()).toBeNull();
  });
});
