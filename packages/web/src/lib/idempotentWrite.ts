import { newIdempotencyKey } from "./idempotency";

export type IdempotentWriteBinding = {
  key: string;
  payloadHash: string;
};

/** Reuse the same key only while the serialized payload is unchanged (SPEC.md 6.1). */
export function resolveIdempotencyKey(
  binding: IdempotentWriteBinding | null,
  payloadHash: string,
): IdempotentWriteBinding {
  if (binding && binding.payloadHash === payloadHash) {
    return binding;
  }
  return { key: newIdempotencyKey(), payloadHash };
}

export function clearIdempotentWriteBinding(): null {
  return null;
}
