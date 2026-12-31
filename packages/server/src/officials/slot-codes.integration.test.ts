import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { webcrypto } from "node:crypto";
import {
  AuthMeResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  MintSlotCodesResponseSchema,
  PrintableQrSheetResponseSchema,
  RevokeTokenResponseSchema,
  type DevicePublicKey,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { listAuditEntries } from "../audit/index.js";
import { buildApp } from "../app.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  issueQrToken,
  loadQrSigningKey,
  extractTokenFromLoginUrl,
  loginWithQrToken,
  signSessionCookieValue,
} from "../auth/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";

const PUBLIC_URL = "https://tcs.example.local";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function openTestDb() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-officials-http-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "officials-test-secret" },
  });
  return { db, sessionSecret: "officials-test-secret", paths };
}

function cookieHeader(sessionId: string, secret: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, secret)}`;
}

function meetingDatesFromNow(): { startDate: string; endDate: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

async function seedMeeting(db: SqliteDatabase) {
  return createMeeting(db, {
    name: "Officials Test Meeting",
    ...meetingDatesFromNow(),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
}

async function officialSessionCookie(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  meetingId: string,
  roles: Array<"race_secretary" | "race_director" | "judge" | "pc">,
) {
  const keys = loadQrSigningKey(paths);
  const official = createOfficialWithRoles(db, {
    meetingId,
    personName: "Synthetic Official",
    roles,
  });
  const token = await issueQrToken(db, keys.privateKey, {
    officialId: official.id,
    publicUrl: PUBLIC_URL,
    actor: { role: "system_admin" },
  });
  const session = createOfficialSession(db, { tokenId: token.id, expiresAt: token.expiresAt });
  return { cookie: cookieHeader(session.id, sessionSecret), official };
}

async function deviceKey(): Promise<DevicePublicKey> {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  return { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! };
}

async function setup() {
  const { db, sessionSecret, paths } = await openTestDb();
  const keys = loadQrSigningKey(paths);
  const meeting = await seedMeeting(db);
  const { cookie: rsCookie } = await officialSessionCookie(db, paths, sessionSecret, meeting.id, [
    "race_secretary",
  ]);
  const app = await buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
    sessionSecret,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: PUBLIC_URL,
  });
  const mint = async (
    payload: Record<string, unknown>,
    key = `mint-${Math.random().toString(36).slice(2)}`,
    cookie = rsCookie,
  ) =>
    app.inject({
      method: "POST",
      url: `/api/v1/meetings/${meeting.id}/slot-codes`,
      headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key },
      payload,
    });
  const scan = async (loginUrl: string, devicePublicKey?: DevicePublicKey) =>
    app.inject({
      method: "POST",
      url: "/api/v1/auth/qr",
      payload: {
        token: extractTokenFromLoginUrl(loginUrl),
        ...(devicePublicKey ? { devicePublicKey } : {}),
      },
    });
  return { db, app, meeting, rsCookie, mint, scan, sessionSecret, keys };
}

function sessionCookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const header = Array.isArray(raw) ? raw[0] : String(raw);
  return header!.split(";")[0]!;
}

describe("single-use role slot codes (#208, SPEC.md 5.1)", () => {
  it("mints one code per slot with no personal data and writes audit rows", async () => {
    const { db, app, meeting, mint } = await setup();
    try {
      const res = await mint({ role: "judge", slots: 3, labels: ["Judge 1", "J2"] });
      expect(res.statusCode).toBe(201);
      expect(res.headers["cache-control"]).toContain("no-store");
      const body = MintSlotCodesResponseSchema.parse(res.json());
      expect(body.codes).toHaveLength(3);
      expect(body.codes.map((c) => c.label)).toEqual(["Judge 1", "J2", null]);
      expect(new Set(body.codes.map((c) => c.id)).size).toBe(3);
      for (const code of body.codes) {
        expect(code.roles).toEqual(["judge"]);
        expect(code.name).toBeNull();
        const official = db
          .prepare(`SELECT person_name FROM Official WHERE id = ?`)
          .get(code.officialId) as { person_name: string | null };
        expect(official.person_name).toBeNull();
        const row = db
          .prepare(`SELECT single_use, claimed_at, device_public_key FROM QrToken WHERE id = ?`)
          .get(code.id) as Record<string, unknown>;
        expect(row).toEqual({ single_use: 1, claimed_at: null, device_public_key: null });
      }
      const issued = listAuditEntries(db, { meetingId: meeting.id }).entries.filter(
        (e) => e.action === "token.issue" && e.entity === "qr_token",
      );
      expect(issued.length).toBeGreaterThanOrEqual(3);
    } finally {
      await app.close();
    }
  });

  it("replays an idempotent mint without minting again", async () => {
    const { db, app, mint } = await setup();
    try {
      const first = MintSlotCodesResponseSchema.parse(
        (await mint({ role: "pc", slots: 1 }, "k1")).json(),
      );
      const again = await mint({ role: "pc", slots: 1 }, "k1");
      expect(again.statusCode).toBe(201);
      expect(MintSlotCodesResponseSchema.parse(again.json()).codes[0]!.id).toBe(first.codes[0]!.id);
      const count = db.prepare(`SELECT COUNT(*) AS n FROM QrToken WHERE single_use = 1`).get() as {
        n: number;
      };
      expect(count.n).toBe(1);
      const reuse = await mint({ role: "pc", slots: 2 }, "k1");
      expect(reuse.statusCode).toBe(422);
    } finally {
      await app.close();
    }
  });

  it("rejects wrong-role minting and the live screen role", async () => {
    const { app, meeting, mint, scan } = await setup();
    try {
      expect((await mint({ role: "live_screen", slots: 1 })).statusCode).toBe(400);
      expect((await mint({ role: "judge", slots: 0 })).statusCode).toBe(400);
      expect((await mint({ role: "judge", slots: 21 })).statusCode).toBe(400);
      expect((await mint({ role: "judge", slots: 1, labels: ["a", "b"] })).statusCode).toBe(400);

      const minted = MintSlotCodesResponseSchema.parse(
        (await mint({ role: "judge", slots: 1 })).json(),
      );
      const login = await scan(minted.codes[0]!.loginUrl, await deviceKey());
      expect(login.statusCode).toBe(200);
      const judgeCookie = sessionCookieFrom(login);
      const me = AuthMeResponseSchema.parse(login.json());
      expect(me.kind === "official" && me.roles).toEqual(["judge"]);

      // A claimed judge session cannot mint or list officials.
      expect((await mint({ role: "pc", slots: 1 }, "judge-try", judgeCookie)).statusCode).toBe(403);
      const list = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/officials`,
        headers: { cookie: judgeCookie },
      });
      expect(list.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it("claims on first scan, then rejects a re-scan from the same or any other device", async () => {
    const { db, app, meeting, mint, scan } = await setup();
    try {
      const minted = MintSlotCodesResponseSchema.parse(
        (await mint({ role: "judge", slots: 1 })).json(),
      );
      const url = minted.codes[0]!.loginUrl;
      const deviceA = await deviceKey();
      const deviceB = await deviceKey();

      // No device key: refused, and the code stays unclaimed.
      const noKey = await scan(url);
      expect(noKey.statusCode).toBe(400);
      expect(noKey.json().error.code).toBe("device_key_required");

      const first = await scan(url, deviceA);
      expect(first.statusCode).toBe(200);
      const row = db
        .prepare(`SELECT claimed_at, device_public_key FROM QrToken WHERE id = ?`)
        .get(minted.codes[0]!.id) as { claimed_at: string; device_public_key: string };
      expect(row.claimed_at).toBeTruthy();
      expect(JSON.parse(row.device_public_key)).toEqual(deviceA);

      for (const key of [deviceA, deviceB, undefined]) {
        const again = await scan(url, key);
        expect(again.statusCode).toBe(403);
        expect(again.json().error.code).toBe("token_already_claimed");
      }
      // The binding was not overwritten.
      const after = db
        .prepare(`SELECT device_public_key FROM QrToken WHERE id = ?`)
        .get(minted.codes[0]!.id) as { device_public_key: string };
      expect(JSON.parse(after.device_public_key)).toEqual(deviceA);

      const actions = listAuditEntries(db, { meetingId: meeting.id }).entries.map((e) => e.action);
      expect(actions).toContain("auth.claim");
      expect(actions.filter((a) => a === "auth.login_failed").length).toBeGreaterThanOrEqual(4);
    } finally {
      await app.close();
    }
  });

  it("only one of two concurrent first scans wins", async () => {
    const { app, mint, scan } = await setup();
    try {
      const minted = MintSlotCodesResponseSchema.parse(
        (await mint({ role: "judge", slots: 1 })).json(),
      );
      const url = minted.codes[0]!.loginUrl;
      const results = await Promise.all([
        scan(url, await deviceKey()),
        scan(url, await deviceKey()),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 403]);
    } finally {
      await app.close();
    }
  });

  it("rejects an expired slot code (clock pinned relative to now)", async () => {
    const { db, app, mint, keys } = await setup();
    try {
      const minted = MintSlotCodesResponseSchema.parse(
        (await mint({ role: "judge", slots: 1 })).json(),
      );
      const token = extractTokenFromLoginUrl(minted.codes[0]!.loginUrl)!;
      const expires = new Date(minted.codes[0]!.expiresAt);
      const later = new Date(expires.getTime() + 60_000);
      const result = await loginWithQrToken(
        db,
        keys.publicKey,
        { token, devicePublicKey: await deviceKey() },
        later,
      );
      expect(result.ok).toBe(false);
      expect(!result.ok && result.code).toBe("token_expired");
      const row = db
        .prepare(`SELECT claimed_at FROM QrToken WHERE id = ?`)
        .get(minted.codes[0]!.id) as { claimed_at: string | null };
      expect(row.claimed_at).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("re-issue kills the old code, its device binding and its session", async () => {
    const { db, app, rsCookie, mint, scan, meeting } = await setup();
    try {
      const minted = MintSlotCodesResponseSchema.parse(
        (await mint({ role: "judge", slots: 1, labels: ["Judge 1"] })).json(),
      );
      const old = minted.codes[0]!;
      const login = await scan(old.loginUrl, await deviceKey());
      expect(login.statusCode).toBe(200);
      const judgeCookie = sessionCookieFrom(login);
      const meOk = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: judgeCookie },
      });
      expect(meOk.statusCode).toBe(200);

      const reissue = await app.inject({
        method: "POST",
        url: `/api/v1/tokens/${old.id}/revoke`,
        headers: { cookie: rsCookie, [IDEMPOTENCY_KEY_HEADER]: "reissue-1" },
        payload: { reissue: true, reason: "phone lost" },
      });
      expect(reissue.statusCode).toBe(200);
      const parsed = RevokeTokenResponseSchema.parse(reissue.json());
      const fresh = parsed.reissued!;
      expect(fresh.id).not.toBe(old.id);

      // Old session is dead, old code is revoked.
      const meGone = await app.inject({
        method: "GET",
        url: "/api/v1/auth/me",
        headers: { cookie: judgeCookie },
      });
      expect(meGone.statusCode).toBe(401);
      const oldScan = await scan(old.loginUrl, await deviceKey());
      expect(oldScan.statusCode).toBe(401);
      expect(oldScan.json().error.code).toBe("token_revoked");

      // The replacement is a fresh single-use code with the same label and no binding.
      const row = db
        .prepare(
          `SELECT single_use, label, claimed_at, device_public_key FROM QrToken WHERE id = ?`,
        )
        .get(fresh.id) as Record<string, unknown>;
      expect(row).toEqual({
        single_use: 1,
        label: "Judge 1",
        claimed_at: null,
        device_public_key: null,
      });
      const newDevice = await scan(fresh.loginUrl, await deviceKey());
      expect(newDevice.statusCode).toBe(200);
      expect((await scan(fresh.loginUrl, await deviceKey())).statusCode).toBe(403);

      const actions = listAuditEntries(db, { meetingId: meeting.id }).entries.map((e) => e.action);
      expect(actions).toContain("token.revoke");
    } finally {
      await app.close();
    }
  });

  it("keeps single-use codes off the printable QR sheet", async () => {
    const { app, meeting, rsCookie, mint } = await setup();
    try {
      const minted = MintSlotCodesResponseSchema.parse(
        (await mint({ role: "judge", slots: 2 })).json(),
      );
      const sheet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/officials/printable-qr-sheet`,
        headers: { cookie: rsCookie },
      });
      expect(sheet.statusCode).toBe(200);
      const parsed = PrintableQrSheetResponseSchema.parse(sheet.json());
      const ids = new Set(minted.codes.map((c) => c.officialId));
      for (const item of parsed.items.filter((i) => ids.has(i.officialId))) {
        expect(item.token).toBeNull();
      }
    } finally {
      await app.close();
    }
  });
});
