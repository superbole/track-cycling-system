import {
  DEVICE_PROOF_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  deviceProofMessage,
  methodNeedsDeviceProof,
} from "@tcs/shared";
import { deviceKeysSupported, signWithDeviceKey } from "./deviceKey";

async function bodyBytes(body: BodyInit | null | undefined): Promise<BufferSource> {
  if (body === undefined || body === null) {
    return new Uint8Array();
  }
  if (typeof body === "string") {
    return new TextEncoder().encode(body);
  }
  if (body instanceof Blob) {
    return body.arrayBuffer();
  }
  // Fails closed: the request goes unsigned and the server refuses it. Add a type when needed.
  throw new Error("Unsupported body for a signed request");
}

async function createProof(path: string, init: RequestInit): Promise<string | null> {
  const url = new URL(path, window.location.origin);
  const digest = await crypto.subtle.digest("SHA-256", await bodyBytes(init.body));
  return signWithDeviceKey(
    deviceProofMessage({
      method: init.method ?? "GET",
      path: url.pathname + url.search,
      idempotencyKey: new Headers(init.headers).get(IDEMPOTENCY_KEY_HEADER) ?? "",
      bodySha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""),
    }),
  );
}

/** Reads that return login links, which the server wants signed too. */
const SIGNED_READ = /^\/api\/v1\/meetings\/[^/]+\/slot-codes$/;

/**
 * `fetch` for the API. Writes are signed with this browser's device key when it has one, which
 * the server requires for single-use codes (SPEC.md 5.2). Use it for every write.
 */
export async function deviceFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const needed = methodNeedsDeviceProof(init.method ?? "GET") || SIGNED_READ.test(path);
  if (!needed || !deviceKeysSupported()) {
    return fetch(path, init);
  }
  // Without a proof the server decides: it refuses only logins that need one.
  const proof = await createProof(path, init).catch(() => null);
  if (!proof) {
    return fetch(path, init);
  }
  const headers = new Headers(init.headers);
  headers.set(DEVICE_PROOF_HEADER, proof);
  return fetch(path, { ...init, headers });
}
