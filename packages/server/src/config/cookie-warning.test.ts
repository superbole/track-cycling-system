import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config.js";
import { isPrivateOrLocalhostHost, warnInsecureCookiesOnPublicHost } from "./cookie-warning.js";

describe("isPrivateOrLocalhostHost", () => {
  it("treats localhost and RFC1918 addresses as private", () => {
    expect(isPrivateOrLocalhostHost("localhost")).toBe(true);
    expect(isPrivateOrLocalhostHost("127.0.0.1")).toBe(true);
    expect(isPrivateOrLocalhostHost("192.168.1.10")).toBe(true);
    expect(isPrivateOrLocalhostHost("10.0.0.5")).toBe(true);
    expect(isPrivateOrLocalhostHost("172.16.0.2")).toBe(true);
    expect(isPrivateOrLocalhostHost("[::1]")).toBe(true);
    expect(isPrivateOrLocalhostHost("::1")).toBe(true);
  });

  it("treats public hostnames and IPs as non-private", () => {
    expect(isPrivateOrLocalhostHost("tcs.example.com")).toBe(false);
    expect(isPrivateOrLocalhostHost("198.51.100.2")).toBe(false);
  });
});

describe("warnInsecureCookiesOnPublicHost", () => {
  it("does not warn for localhost or private LAN URLs in local mode", () => {
    const warn = vi.fn();
    expect(
      warnInsecureCookiesOnPublicHost(
        loadConfig({ TCS_MODE: "local", TCS_PUBLIC_URL: "http://localhost:8080" }),
        warn,
      ),
    ).toBeUndefined();
    expect(
      warnInsecureCookiesOnPublicHost(
        loadConfig({ TCS_MODE: "local", TCS_PUBLIC_URL: "http://192.168.5.20:8080" }),
        warn,
      ),
    ).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns when local mode uses non-Secure cookies with a public URL", () => {
    const warn = vi.fn();
    const message = warnInsecureCookiesOnPublicHost(
      loadConfig({ TCS_MODE: "local", TCS_PUBLIC_URL: "http://tcs.example.com" }),
      warn,
    );
    expect(message).toMatch(/not marked Secure/i);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("warns for a public IP URL", () => {
    const warn = vi.fn();
    warnInsecureCookiesOnPublicHost(
      loadConfig({ TCS_MODE: "local", TCS_PUBLIC_URL: "http://203.0.113.10" }),
      warn,
    );
    expect(warn).toHaveBeenCalledOnce();
  });
});
