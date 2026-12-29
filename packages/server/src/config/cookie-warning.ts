import type { AppConfig } from "../config.js";

const INSECURE_COOKIE_WARNING =
  "WARNING: Session cookies are not marked Secure while TCS_PUBLIC_URL points to a " +
  "public or internet-facing host. Session tokens could be exposed on untrusted networks. " +
  "Use HTTPS for TCS_PUBLIC_URL or set TCS_COOKIE_SECURE=true.";

function parseHostname(publicUrl: string): string | undefined {
  try {
    return new URL(publicUrl).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function unwrapIpv6Hostname(hostname: string): string {
  const trimmed = hostname.toLowerCase();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function isIpv4(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

function ipv4ToInt(host: string): number | undefined {
  if (!isIpv4(host)) {
    return undefined;
  }
  const parts = host.split(".").map((part) => Number(part));
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return undefined;
  }
  return ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
}

/** True for localhost names and RFC1918 / link-local IPv4 (SPEC.md 5.2 venue LAN). */
export function isPrivateOrLocalhostHost(hostname: string): boolean {
  const host = unwrapIpv6Hostname(hostname);
  if (host === "localhost" || host.endsWith(".localhost")) {
    return true;
  }
  if (
    host === "::1" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd")
  ) {
    return true;
  }
  const ipv4 = ipv4ToInt(host);
  if (ipv4 === undefined) {
    return false;
  }
  if (host.startsWith("127.")) {
    return true;
  }
  const a = (ipv4 >>> 24) & 0xff;
  const b = (ipv4 >>> 16) & 0xff;
  if (a === 10) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  return false;
}

/**
 * Log when local mode uses non-Secure cookies against a public URL (#92).
 * Returns the warning text when emitted (for tests).
 */
export function warnInsecureCookiesOnPublicHost(
  config: Pick<AppConfig, "mode" | "cookieSecure" | "publicUrl">,
  warn: (message: string) => void = (message) => {
    console.warn(message);
  },
): string | undefined {
  if (config.mode !== "local" || config.cookieSecure || !config.publicUrl) {
    return undefined;
  }
  const hostname = parseHostname(config.publicUrl);
  if (!hostname || isPrivateOrLocalhostHost(hostname)) {
    return undefined;
  }
  warn(INSECURE_COOKIE_WARNING);
  return INSECURE_COOKIE_WARNING;
}
