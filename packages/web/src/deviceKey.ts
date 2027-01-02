import type { DevicePublicKey } from "@tcs/shared";

const DB_NAME = "tcs-device";
const STORE = "keys";
const KEY_ID = "device-key";
const ECDSA = { name: "ECDSA", namedCurve: "P-256" } as const;

/** The key pair once found, so each write does not open IndexedDB again. */
let cached: CryptoKeyPair | null = null;

export function deviceKeysSupported(): boolean {
  return typeof crypto !== "undefined" && !!crypto.subtle && typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * The stored key pair, or `candidate` after storing it when there is none yet. One transaction,
 * so two tabs cannot each keep a different key.
 */
async function readKeyPair(candidate?: CryptoKeyPair): Promise<CryptoKeyPair | null> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, candidate ? "readwrite" : "readonly");
      const store = tx.objectStore(STORE);
      const found = store.get(KEY_ID);
      let pair: CryptoKeyPair | null = null;
      found.onsuccess = () => {
        pair = (found.result as CryptoKeyPair | undefined) ?? candidate ?? null;
        if (!found.result && candidate) {
          store.put(candidate, KEY_ID);
        }
      };
      tx.oncomplete = () => resolve(pair);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** This browser's key pair, or null when it has none. */
async function getKeyPair(): Promise<CryptoKeyPair | null> {
  cached ??= await readKeyPair();
  return cached;
}

/**
 * The public half of this browser's key, to register with a code when it is scanned
 * (SPEC.md 5.1). The key pair is ECDSA P-256 with a non-extractable private key kept in
 * IndexedDB. It is made once and kept: a new key on every scan would lock out the login this
 * browser already has. Null when the browser has no WebCrypto or IndexedDB.
 */
export async function getDevicePublicKey(): Promise<DevicePublicKey | null> {
  if (!deviceKeysSupported()) {
    return null;
  }
  try {
    const pair =
      (await getKeyPair()) ??
      (await readKeyPair(await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"])));
    if (!pair) {
      return null;
    }
    cached = pair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) {
      return null;
    }
    return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
  } catch {
    return null;
  }
}

/** Sign text with this browser's key, as base64url. Null when it has no key. */
export async function signWithDeviceKey(message: string): Promise<string | null> {
  const pair = await getKeyPair();
  if (!pair) {
    return null;
  }
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    pair.privateKey,
    new TextEncoder().encode(message),
  );
  return btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
