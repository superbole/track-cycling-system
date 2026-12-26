import { createHash } from "node:crypto";

/**
 * Recursively sort object keys so equivalent JSON bodies hash the same
 * regardless of key insertion order (SPEC.md 3.2 request_hash).
 */
export function canonicalizeForHash(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = canonicalizeForHash(record[key]);
  }
  return sorted;
}

/**
 * Hash method + path + body for IdempotencyKey.request_hash (SPEC.md 3.2).
 * Path is the pathname only (no query string). Body may be undefined/null.
 */
export function hashWriteRequest(method: string, path: string, body: unknown): string {
  const pathname = path.split("?")[0] ?? path;
  const payload = `${method.toUpperCase()}\n${pathname}\n${JSON.stringify(
    canonicalizeForHash(body ?? null),
  )}`;
  return createHash("sha256").update(payload).digest("hex");
}
