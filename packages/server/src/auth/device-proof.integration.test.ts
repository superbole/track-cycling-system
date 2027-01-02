import { createHash, randomBytes, webcrypto } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  ApiErrorResponseSchema,
  DEVICE_PROOF_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  MintSlotCodesResponseSchema,
  deviceProofMessage,
  formatDeviceProof,
  type DevicePublicKey,
} from "@tcs/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { listAuditEntries } from "../audit/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  extractTokenFromLoginUrl,
  issueQrToken,
  loadQrSigningKey,
  signSessionCookieValue,
} from "./index.js";

const SECRET = "device-proof-test-secret";
const PUBLIC_URL = "https://tcs.example.local";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

type Device = { publicKey: DevicePublicKey; sign: (message: string) => Promise<string> };
type Write = {
  method: "POST" | "PUT" | "DELETE";
  url: string;
  body?: string | Buffer;
  type?: string;
  key?: string;
  ifMatch?: string;
};

/** The same WebCrypto calls the browser makes. */
async function newDevice(): Promise<Device> {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    publicKey: { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! },
    sign: async (message) =>
      Buffer.from(
        await webcrypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          pair.privateKey,
          new TextEncoder().encode(message),
        ),
      ).toString("base64url"),
  };
}

const proofFor = async (
  device: Device,
  request: Omit<Write, "method"> & { method: Write["method"] | "GET" },
  nonce = randomBytes(16).toString("base64url"),
) =>
  formatDeviceProof(
    nonce,
    await device.sign(
      deviceProofMessage({
        method: request.method,
        path: request.url,
        idempotencyKey: request.key ?? "",
        bodySha256: createHash("sha256")
          .update(request.body ?? "")
          .digest("hex"),
        nonce,
      }),
    ),
  );

describe("device proof on writes (#208, SPEC.md 5.2)", () => {
  let root: string;
  let db: SqliteDatabase;
  let app: FastifyInstance;
  let meetingId: string;
  let secretaryCookie: string;
  let device: Device;
  let cookie: string;

  const send = (write: Write, sessionCookie: string, proof?: string) =>
    app.inject({
      method: write.method,
      url: write.url,
      headers: {
        cookie: sessionCookie,
        ...(write.key ? { [IDEMPOTENCY_KEY_HEADER]: write.key } : {}),
        ...(write.ifMatch ? { [IF_MATCH_HEADER]: write.ifMatch } : {}),
        ...(write.body === undefined ? {} : { "content-type": write.type ?? "application/json" }),
        ...(proof === undefined ? {} : { [DEVICE_PROOF_HEADER]: proof }),
      },
      ...(write.body === undefined ? {} : { payload: write.body }),
    });
  const mintWrite = (key: string, slots = 1): Write => ({
    method: "POST",
    url: `/api/v1/meetings/${meetingId}/slot-codes`,
    body: JSON.stringify({ role: "judge", slots, labels: ["Jüdge 1"] }),
    key,
  });
  const expectRefused = (res: Awaited<ReturnType<typeof send>>) => {
    expect(res.statusCode).toBe(403);
    expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("device_proof_failed");
  };
  const expectReplayRefused = (res: Awaited<ReturnType<typeof send>>) => {
    expect(res.statusCode).toBe(403);
    expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("device_proof_replayed");
    expect(res.body).not.toContain("#t=");
  };
  const tokenCount = () =>
    (db.prepare(`SELECT COUNT(*) AS n FROM QrToken`).get() as { n: number }).n;

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "tcs-device-proof-"));
    const env = { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: SECRET };
    const paths = resolveDataPaths(env);
    ({ db } = await initDatabase({ paths, env }));
    const keys = loadQrSigningKey(paths);
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    meetingId = createMeeting(db, {
      name: "Device Proof Meeting",
      startDate: day(60),
      endDate: day(61),
      venue: "Synthetic Velodrome",
      trackLengthM: 250,
      level: "national",
    }).id;
    app = await buildApp({
      db,
      resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret: SECRET }),
      sessionSecret: SECRET,
      qrPublicKey: keys.publicKey,
      qrPrivateKey: keys.privateKey,
      cookieSecure: false,
      publicUrl: PUBLIC_URL,
    });

    // A named-person login has no device key, so its writes need no proof.
    const secretary = createOfficialWithRoles(db, {
      meetingId,
      personName: "Synthetic Official",
      roles: ["race_secretary"],
    });
    const token = await issueQrToken(db, keys.privateKey, {
      officialId: secretary.id,
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    const session = createOfficialSession(db, { tokenId: token.id, expiresAt: token.expiresAt });
    secretaryCookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(session.id, SECRET)}`;

    const minted = await send(
      { ...mintWrite("setup"), body: JSON.stringify({ role: "pc", slots: 1 }) },
      secretaryCookie,
    );
    expect(minted.statusCode).toBe(201);
    device = await newDevice();
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/qr",
      payload: {
        token: extractTokenFromLoginUrl(
          MintSlotCodesResponseSchema.parse(minted.json()).codes[0]!.loginUrl,
        ),
        devicePublicKey: device.publicKey,
      },
    });
    expect(login.statusCode).toBe(200);
    cookie = String(login.headers["set-cookie"]).split(";")[0]!;
  });

  afterEach(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("accepts signed JSON, image and empty-body writes from the device", async () => {
    const mint = mintWrite("signed");
    expect((await send(mint, cookie, await proofFor(device, mint))).statusCode).toBe(201);

    const logo: Write = {
      method: "PUT",
      url: `/api/v1/meetings/${meetingId}/branding/logo`,
      body: PNG,
      type: "image/png",
      key: "logo",
      ifMatch: "0",
    };
    const version = (
      await app.inject({
        url: `/api/v1/meetings/${meetingId}/branding`,
        headers: { cookie },
      })
    ).json<{ version: number }>().version;
    logo.ifMatch = String(version);
    const uploaded = await send(logo, cookie, await proofFor(device, logo));
    expect(uploaded.statusCode, uploaded.body).toBe(200);

    const remove: Write = {
      method: "DELETE",
      url: logo.url,
      key: "logo-off",
      ifMatch: String(uploaded.json<{ version: number }>().version),
    };
    const removed = await send(remove, cookie, await proofFor(device, remove));
    expect(removed.statusCode, removed.body).toBe(200);
  });

  it("refuses a copied cookie without the key, and audits it once", async () => {
    const before = tokenCount();
    expectRefused(await send(mintWrite("stolen-1"), cookie));
    expectRefused(await send(mintWrite("stolen-2"), cookie, ""));
    expectRefused(await send(mintWrite("stolen-3"), cookie, "not-a-signature"));
    const other = await newDevice();
    expectRefused(
      await send(mintWrite("stolen-4"), cookie, await proofFor(other, mintWrite("stolen-4"))),
    );
    expect(tokenCount()).toBe(before);
    const rows = listAuditEntries(db, { meetingId }).entries.filter(
      (entry) => entry.action === "auth.device_proof_failed",
    );
    expect(rows).toHaveLength(1);

    // The real device is not locked out by it.
    const mint = mintWrite("still-works");
    expect((await send(mint, cookie, await proofFor(device, mint))).statusCode).toBe(201);
  });

  it("refuses a signature moved to another body, path, method or idempotency key", async () => {
    const signed = mintWrite("original");
    const proof = await proofFor(device, signed);
    const before = tokenCount();
    expectRefused(await send(mintWrite("original", 2), cookie, proof));
    expectRefused(await send({ ...signed, key: "another" }, cookie, proof));
    expectRefused(await send({ ...signed, url: `${signed.url}?x=1` }, cookie, proof));
    expectRefused(
      await send(
        { ...signed, method: "PUT", url: `/api/v1/meetings/${meetingId}/branding` },
        cookie,
        proof,
      ),
    );
    expect(tokenCount()).toBe(before);
  });

  it("returns the stored reply when the device signs the same write again", async () => {
    const mint = mintWrite("repeat");
    const first = await send(mint, cookie, await proofFor(device, mint));
    const count = tokenCount();
    const again = await send(mint, cookie, await proofFor(device, mint));
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
    expect(tokenCount()).toBe(count);
  });

  it("refuses a captured write, before and after its stored reply expires (#543)", async () => {
    const mint = mintWrite("captured");
    const proof = await proofFor(device, mint);
    expect((await send(mint, cookie, proof)).statusCode).toBe(201);
    const count = tokenCount();
    expectReplayRefused(await send(mint, cookie, proof));
    db.prepare(`DELETE FROM IdempotencyKey`).run();
    expectReplayRefused(await send(mint, cookie, proof));
    expect(tokenCount()).toBe(count);
    const replays = listAuditEntries(db, { meetingId }).entries.filter(
      (entry) => entry.action === "auth.device_proof_replayed",
    );
    expect(replays).toHaveLength(1);
  });

  it("refuses a captured list of login links (#543)", async () => {
    expect((await send(mintWrite("links-2"), secretaryCookie)).statusCode).toBe(201);
    const url = `/api/v1/meetings/${meetingId}/slot-codes`;
    const proof = await proofFor(device, { method: "GET", url });
    const headers = { cookie, [DEVICE_PROOF_HEADER]: proof };
    expect((await app.inject({ url, headers })).body).toContain("#t=");
    expectReplayRefused(await app.inject({ url, headers }));
  });

  it("refuses a changed or badly formed nonce, and a failed try does not use one up", async () => {
    const mint = mintWrite("nonce");
    const nonce = randomBytes(16).toString("base64url");
    const proof = await proofFor(device, mint, nonce);
    const signature = proof.split(".")[1]!;
    for (const bad of [
      signature,
      formatDeviceProof(randomBytes(16).toString("base64url"), signature),
      await proofFor(device, mint, "short"),
      `${proof}.x`,
    ]) {
      expectRefused(await send(mint, cookie, bad));
    }
    expectRefused(await send(mintWrite("other-key"), cookie, proof));
    expect((await send(mint, cookie, proof)).statusCode).toBe(201);
  });

  it("fails closed when a single-use login has no stored key", async () => {
    db.prepare(`UPDATE QrToken SET device_public_key = NULL WHERE single_use = 1`).run();
    const mint = mintWrite("no-key");
    expectRefused(await send(mint, cookie, await proofFor(device, mint)));
  });

  it("does not show unclaimed login links to a copied cookie", async () => {
    expect((await send(mintWrite("links"), secretaryCookie)).statusCode).toBe(201);
    const url = `/api/v1/meetings/${meetingId}/slot-codes`;
    // The second address reaches the same route.
    for (const address of [url, url.replace("slot-codes", "slot%2Dcodes"), `${url}?x=1`]) {
      for (const method of ["GET", "HEAD"] as const) {
        const copied = await app.inject({ method, url: address, headers: { cookie } });
        expect(copied.statusCode, `${method} ${address}`).toBe(403);
        expect(copied.body).not.toContain("#t=");
      }
    }
    const proof = await proofFor(device, { method: "GET", url });
    const own = await app.inject({ url, headers: { cookie, [DEVICE_PROOF_HEADER]: proof } });
    expect(own.statusCode).toBe(200);
    expect(own.body).toContain("#t=");
  });

  it("accepts a signed POST without a body", async () => {
    const empty: Write = {
      method: "POST",
      url: `/api/v1/meetings/${meetingId}/slot-codes`,
      key: "empty",
    };
    // Past the proof check, so the missing body is what it complains about.
    const res = await send(empty, cookie, await proofFor(device, empty));
    expect(res.statusCode, res.body).toBe(400);
    expectRefused(await send(empty, cookie));
  });

  it("does not ask for a proof to read, log out, or on a named-person login", async () => {
    const read = await app.inject({ url: "/api/v1/auth/me", headers: { cookie } });
    expect(read.statusCode).toBe(200);
    expect((await send(mintWrite("named"), secretaryCookie)).statusCode).toBe(201);
    const logout = await send({ method: "POST", url: "/api/v1/auth/logout" }, cookie);
    expect(logout.statusCode).toBe(204);
  });

  it("still refuses a body over the limit on a signed write", async () => {
    const big: Write = { ...mintWrite("big"), body: JSON.stringify({ x: "a".repeat(1_100_000) }) };
    expect((await send(big, cookie, await proofFor(device, big))).statusCode).toBe(413);
  });
});
