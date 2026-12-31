import type { DevicePublicKey } from "@tcs/shared";

const DB_NAME = "tcs-device";
const STORE = "keys";
const KEY_ID = "device-key";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storeKeyPair(pair: CryptoKeyPair): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(pair, KEY_ID);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

/**
 * Create the device key pair at scan time (SPEC.md 5.1): ECDSA P-256 with a
 * non-extractable private key kept in IndexedDB. Returns the public half to
 * register with the claim, or null when the browser has no WebCrypto/IndexedDB.
 */
export async function createDevicePublicKey(): Promise<DevicePublicKey | null> {
  if (typeof crypto === "undefined" || !crypto.subtle || typeof indexedDB === "undefined") {
    return null;
  }
  try {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    await storeKeyPair(pair);
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) {
      return null;
    }
    return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
  } catch {
    return null;
  }
}
