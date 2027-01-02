import { webcrypto } from "node:crypto";
import { deviceProofMessage, parseDeviceProof } from "@tcs/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Just enough IndexedDB for one store; `data` outlives a module reload like the real one. */
function fakeIndexedDb(data: Map<string, unknown>) {
  const later = (run: () => void) => setTimeout(run, 0);
  return {
    open() {
      const request: Record<string, unknown> = {};
      request.result = {
        createObjectStore: () => undefined,
        close: () => undefined,
        transaction() {
          const tx: Record<string, unknown> = {};
          tx.objectStore = () => ({
            get(key: string) {
              const get: Record<string, unknown> = {};
              later(() => {
                get.result = data.get(key);
                (get.onsuccess as () => void)();
                later(() => (tx.oncomplete as () => void)());
              });
              return get;
            },
            put: (value: unknown, key: string) => data.set(key, value),
          });
          return tx;
        },
      };
      later(() => (request.onsuccess as () => void)());
      return request;
    },
  };
}

let stored: Map<string, unknown>;
const fetchMock = vi.fn<typeof fetch>();

/** Fresh modules, as after a page reload. */
async function load() {
  vi.resetModules();
  return { ...(await import("./deviceKey")), ...(await import("./deviceFetch")) };
}

const sentProof = () => new Headers(fetchMock.mock.lastCall?.[1]?.headers).get("x-device-proof");

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("indexedDB", fakeIndexedDb(stored));
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () => new Response("{}"));
});
afterEach(() => vi.unstubAllGlobals());

describe("device key and signed writes (#208)", () => {
  it("keeps one key per browser, also after a reload and a second scan", async () => {
    const first = await (await load()).getDevicePublicKey();
    expect(first).toMatchObject({ kty: "EC", crv: "P-256" });
    const reloaded = await load();
    expect(await reloaded.getDevicePublicKey()).toEqual(first);
    expect(await reloaded.getDevicePublicKey()).toEqual(first);
    const pair = stored.get("device-key") as CryptoKeyPair;
    expect(pair.privateKey.extractable).toBe(false);
  });

  it("signs the method, path, idempotency key and body of a write", async () => {
    const { getDevicePublicKey, deviceFetch } = await load();
    const jwk = (await getDevicePublicKey())!;
    const body = JSON.stringify({ label: "Jüdge 1" });
    await deviceFetch("/api/v1/things?a=b%20c", {
      method: "POST",
      body,
      headers: { "Idempotency-Key": "k1", Accept: "application/json" },
    });
    const digest = await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const publicKey = await webcrypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const { nonce, signature } = parseDeviceProof(sentProof()!)!;
    const valid = await webcrypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      Buffer.from(signature, "base64url"),
      new TextEncoder().encode(
        deviceProofMessage({
          method: "POST",
          path: "/api/v1/things?a=b%20c",
          idempotencyKey: "k1",
          bodySha256: Buffer.from(digest).toString("hex"),
          nonce,
        }),
      ),
    );
    expect(valid).toBe(true);
    expect(new Headers(fetchMock.mock.lastCall![1]!.headers).get("accept")).toBe(
      "application/json",
    );
  });

  it("signs again once when the server already had the request (#543)", async () => {
    const { getDevicePublicKey, deviceFetch } = await load();
    await getDevicePublicKey();
    const refusal = (code: string) => async () =>
      Response.json({ error: { code, message: "x" } }, { status: 403 });
    const proofs = () =>
      fetchMock.mock.calls.map((call) => new Headers(call[1]?.headers).get("x-device-proof"));
    const write = { method: "POST", body: "{}", headers: { "Idempotency-Key": "k1" } };

    fetchMock.mockImplementationOnce(refusal("device_proof_replayed"));
    expect((await deviceFetch("/api/v1/things", write)).status).toBe(200);
    expect(new Set(proofs()).size).toBe(2);

    // Never in a loop, and never for a write that could then run twice.
    fetchMock.mockClear().mockImplementation(refusal("device_proof_replayed"));
    expect((await deviceFetch("/api/v1/things", write)).status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockClear();
    await deviceFetch("/api/v1/things", { method: "POST" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Another refusal is passed on, with its body still readable.
    fetchMock.mockClear().mockImplementation(refusal("forbidden"));
    const refused = await deviceFetch("/api/v1/things", write);
    expect(await refused.json()).toMatchObject({ error: { code: "forbidden" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends reads, and writes from a browser without a key, unsigned", async () => {
    const { getDevicePublicKey, deviceFetch } = await load();
    await deviceFetch("/api/v1/things", { method: "POST", body: "{}" });
    expect(sentProof()).toBeNull();
    await getDevicePublicKey();
    await deviceFetch("/api/v1/things");
    expect(sentProof()).toBeNull();
    await deviceFetch("/api/v1/meetings/m1/slot-codes");
    expect(sentProof()).not.toBeNull();
    fetchMock.mockClear();
    await deviceFetch("/api/v1/things", { method: "DELETE" });
    expect(sentProof()).not.toBeNull();
  });

  it("returns no key when the browser lacks IndexedDB", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const { getDevicePublicKey, deviceFetch } = await load();
    expect(await getDevicePublicKey()).toBeNull();
    await deviceFetch("/api/v1/things", { method: "POST" });
    expect(sentProof()).toBeNull();
  });
});
