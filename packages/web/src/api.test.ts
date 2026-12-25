import { APP_VERSION } from "@tcs/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adminLogin, fetchAuthMe, fetchHealth, isApiError, logout } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("api client schema parsing", () => {
  it("parses a health response with the shared schema", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          status: "ok",
          version: APP_VERSION,
          uptime: 4.2,
        }),
      }),
    );

    await expect(fetchHealth()).resolves.toEqual({
      status: "ok",
      version: APP_VERSION,
      uptime: 4.2,
    });
  });

  it("rejects a malformed health payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: "down", version: APP_VERSION, uptime: 1 }),
      }),
    );

    await expect(fetchHealth()).rejects.toThrow();
  });

  it("parses structured API errors from the shared envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({
          error: { code: "unauthorized", message: "Authentication required" },
        }),
      }),
    );

    try {
      await fetchAuthMe();
      expect.unreachable("expected fetchAuthMe to throw");
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      if (isApiError(error)) {
        expect(error).toMatchObject({
          status: 401,
          code: "unauthorized",
          message: "Authentication required",
        });
      }
    }
  });

  it("falls back when an error body is not the shared envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => ({ oops: true }),
      }),
    );

    try {
      await adminLogin("secret");
      expect.unreachable("expected adminLogin to throw");
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      if (isApiError(error)) {
        expect(error.status).toBe(502);
        expect(error.code).toBe("request_failed");
        expect(error.message).toBe("Request failed (502)");
      }
    }
  });

  it("treats logout 204 as success with no JSON body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
      }),
    );

    await expect(logout()).resolves.toBeUndefined();
  });
});
