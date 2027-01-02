import {
  DEVICE_PROOF_HEADER,
  DEVICE_PROOF_REPLAYED,
  IDEMPOTENCY_KEY_HEADER,
  deviceProofMessage,
  formatDeviceProof,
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

/** 128 random bits as base64url. */
function newNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

async function createProof(path: string, init: RequestInit): Promise<string | null> {
  const url = new URL(path, window.location.origin);
  const digest = await crypto.subtle.digest("SHA-256", await bodyBytes(init.body));
  const nonce = newNonce();
  const signature = await signWithDeviceKey(
    deviceProofMessage({
      method: init.method ?? "GET",
      path: url.pathname + url.search,
      idempotencyKey: new Headers(init.headers).get(IDEMPOTENCY_KEY_HEADER) ?? "",
      bodySha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""),
      nonce,
    }),
  );
  return signature && formatDeviceProof(nonce, signature);
}

/**
 * True when the server already had this exact request. Browsers resend a request on their own when
 * a connection drops, so the first copy may have been handled while its reply was lost.
 */
async function wasReplayed(response: Response): Promise<boolean> {
  if (response.status !== 403) {
    return false;
  }
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { error?: { code?: string } } | null;
  return body?.error?.code === DEVICE_PROOF_REPLAYED;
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
  const send = async () => {
    // Without a proof the server decides: it refuses only logins that need one.
    const proof = await createProof(path, init).catch(() => null);
    if (!proof) {
      return fetch(path, init);
    }
    const headers = new Headers(init.headers);
    headers.set(DEVICE_PROOF_HEADER, proof);
    return fetch(path, { ...init, headers });
  };
  const response = await send();
  // Ask once more with a new signature. Safe for a read, and for a write with an idempotency key,
  // which returns the stored reply if the first copy was saved.
  const repeatable =
    !methodNeedsDeviceProof(init.method ?? "GET") ||
    new Headers(init.headers).has(IDEMPOTENCY_KEY_HEADER);
  return repeatable && (await wasReplayed(response)) ? send() : response;
}
