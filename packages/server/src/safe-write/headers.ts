import type { FastifyRequest } from "fastify";
import { IDEMPOTENCY_KEY_HEADER, IF_MATCH_HEADER } from "@tcs/shared";

function headerValue(
  headers: FastifyRequest["headers"],
  name: string,
): string | undefined {
  const raw = headers[name];
  if (Array.isArray(raw)) {
    return raw[0];
  }
  return raw;
}

/** Read the Idempotency-Key header (trimmed). Empty string → undefined. */
export function readIdempotencyKey(request: FastifyRequest): string | undefined {
  const value = headerValue(request.headers, IDEMPOTENCY_KEY_HEADER)?.trim();
  return value && value.length > 0 ? value : undefined;
}

/**
 * Read the expected resource version from If-Match, or undefined if absent/invalid.
 * Accepts a bare integer or a quoted integer (ETag-style).
 */
export function readIfMatchVersion(request: FastifyRequest): number | undefined {
  const raw = headerValue(request.headers, IF_MATCH_HEADER)?.trim();
  if (!raw) {
    return undefined;
  }
  const unquoted =
    (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
      ? raw.slice(1, -1)
      : raw;
  if (!/^\d+$/.test(unquoted)) {
    return undefined;
  }
  return Number(unquoted);
}

/**
 * Resolve the expected version: If-Match wins when present and valid;
 * otherwise `body.version` when it is a non-negative integer (SPEC.md 6.1).
 */
export function resolveExpectedVersion(
  request: FastifyRequest,
  bodyVersion: unknown,
): number | undefined {
  const fromHeader = readIfMatchVersion(request);
  if (fromHeader !== undefined) {
    return fromHeader;
  }
  if (typeof bodyVersion === "number" && Number.isInteger(bodyVersion) && bodyVersion >= 0) {
    return bodyVersion;
  }
  return undefined;
}
