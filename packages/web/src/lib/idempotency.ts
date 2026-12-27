/** Client idempotency key for safe writes (SPEC.md 6.1). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
