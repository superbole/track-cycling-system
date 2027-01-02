import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listAuditEntries } from "../audit/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import {
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  issueQrToken,
  loadQrSigningKey,
  loginWithQrToken,
  revokeQrToken,
  signQrToken,
  verifyQrTokenJws,
} from "./index.js";
import {
  applyMeetingUpdate,
  patchOfficial,
  publishMeeting,
  setOfficialRolesIfChanged,
} from "./meetings.js";
import { resolveAuthFromSessionId } from "./sessions.js";

const HOUR = 60 * 60 * 1000;
const UNKNOWN_ID = "99999999-9999-4999-8999-999999999999";
const actor = { role: "system_admin" } as const;
const publicUrl = "https://tcs.example.local";

let root: string;
let db: SqliteDatabase;
let keys: ReturnType<typeof loadQrSigningKey>;
let meetingId: string;
let officialId: string;

const day = (offset: number) => new Date(Date.now() + offset * 24 * HOUR).toISOString();

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "tcs-login-fail-"));
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  ({ db } = await initDatabase({ paths, env: { TCS_DATA_DIR: root, TCS_MODE: "local" } }));
  keys = loadQrSigningKey(paths);
  meetingId = createMeeting(db, {
    name: "Login failures",
    startDate: day(1).slice(0, 10),
    endDate: day(2).slice(0, 10),
    venue: "V",
    trackLengthM: 250,
    level: "national",
  }).id;
  officialId = createOfficialWithRoles(db, {
    meetingId,
    personName: "Synthetic Judge",
    roles: ["judge"],
  }).id;
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const issue = (extra: { singleUse?: boolean } = {}) =>
  issueQrToken(db, keys.privateKey, { officialId, publicUrl, actor, ...extra });

describe("QR token claims", () => {
  const sign = (claims: Record<string, unknown>, skip: string[] = []) => {
    const now = Math.floor(Date.now() / 1000);
    const all: Record<string, unknown> = {
      iss: "tcs",
      jti: "token-1",
      mid: meetingId,
      roles: ["judge"],
      iat: now,
      exp: now + 60,
      ...claims,
    };
    for (const key of skip) delete all[key];
    return new SignJWT(all).setProtectedHeader({ alg: "EdDSA" }).sign(keys.privateKey);
  };

  it("refuses correctly signed tokens whose claims have the wrong shape", async () => {
    const bad = [
      await sign({}, ["jti"]),
      await sign({ jti: "" }),
      await sign({}, ["mid"]),
      await sign({ mid: 7 }),
      await sign({}, ["iat"]),
      await sign({}, ["exp"]),
      await sign({ roles: "judge" }),
      await sign({ roles: [] }),
      await sign({ roles: ["judge", "owner"] }),
      await sign({ roles: [3] }),
      await sign({ name: 5 }),
    ];
    for (const token of bad) {
      expect(await verifyQrTokenJws(keys.publicKey, token)).toEqual({
        ok: false,
        reason: "malformed",
      });
    }
  });

  it("tells an expired token from a tampered one, and folds repeated roles", async () => {
    expect(
      await verifyQrTokenJws(
        keys.publicKey,
        await sign({ exp: Math.floor(Date.now() / 1000) - 5 }),
      ),
    ).toEqual({ ok: false, reason: "expired" });
    expect(await verifyQrTokenJws(keys.publicKey, await sign({ iss: "someone-else" }))).toEqual({
      ok: false,
      reason: "tampered",
    });
    const good = await verifyQrTokenJws(
      keys.publicKey,
      await sign({ roles: ["judge", "judge"], name: null }),
    );
    expect(good).toMatchObject({ ok: true, claims: { roles: ["judge"] } });
    expect(good.ok && "name" in good.claims).toBe(false);
  });
});

describe("refused logins", () => {
  const failures = () =>
    listAuditEntries(db, { meetingId }).entries.filter((row) => row.action.includes("fail")).length;

  /** Each refusal is audited once, and not at all when the rate limiter asks for silence. */
  const expectRefused = async (token: string, code: string, now?: Date) => {
    const before = failures();
    const loud = await loginWithQrToken(db, keys.publicKey, { token }, now);
    expect(loud).toMatchObject({ ok: false, code });
    expect(failures()).toBe(before + 1);
    const quiet = await loginWithQrToken(db, keys.publicKey, { token, auditFailures: false }, now);
    expect(quiet).toMatchObject({ ok: false, code });
    expect(failures()).toBe(before + 1);
  };

  it("refuses a genuine signature for a token that is not in the database", async () => {
    const claims = { issuedAt: new Date(), expiresAt: new Date(Date.now() + HOUR) };
    await expectRefused(
      await signQrToken(keys.privateKey, {
        tokenId: UNKNOWN_ID,
        meetingId,
        roles: ["judge"],
        ...claims,
      }),
      "invalid_token",
    );
    // A real token id, but signed for another meeting.
    const token = await issue();
    await expectRefused(
      await signQrToken(keys.privateKey, {
        tokenId: token.id,
        meetingId: UNKNOWN_ID,
        roles: ["judge"],
        ...claims,
      }),
      "wrong_meeting",
    );
  });

  it("refuses revoked, expired and closed-meeting tokens", async () => {
    const expired = await issue();
    db.prepare(`UPDATE QrToken SET expires_at = ? WHERE id = ?`).run(day(-1), expired.id);
    await expectRefused(expired.compact, "token_expired");

    const revoked = await issue();
    revokeQrToken(db, { tokenId: revoked.id, actor });
    await expectRefused(revoked.compact, "token_revoked");

    const closed = await issue();
    db.prepare(`UPDATE Meeting SET closed_at = ? WHERE id = ?`).run(day(-1), meetingId);
    await expectRefused(closed.compact, "token_expired");
  });

  it("refuses a slot code without a device key, and after its first use", async () => {
    const slot = await issue({ singleUse: true });
    await expectRefused(slot.compact, "device_key_required");
    db.prepare(`UPDATE QrToken SET claimed_at = ? WHERE id = ?`).run(day(-1), slot.id);
    await expectRefused(slot.compact, "token_already_claimed");
  });
});

describe("sessions that must stop working", () => {
  const open = async () => {
    const token = await issue();
    const session = createOfficialSession(db, { tokenId: token.id, expiresAt: day(2) });
    expect(resolveAuthFromSessionId(db, session.id)?.kind).toBe("official");
    return { token, session };
  };
  const endedAt = (id: string) =>
    (db.prepare(`SELECT ended_at AS e FROM Session WHERE id = ?`).get(id) as { e: string | null })
      .e;

  it("ends the session when its token is revoked, expires, or the meeting is closed", async () => {
    const changes: Array<(tokenId: string) => void> = [
      (id) => db.prepare(`UPDATE QrToken SET revoked_at = ? WHERE id = ?`).run(day(0), id),
      (id) => db.prepare(`UPDATE QrToken SET expires_at = ? WHERE id = ?`).run(day(-1), id),
      () => db.prepare(`UPDATE Meeting SET closed_at = ? WHERE id = ?`).run(day(-1), meetingId),
    ];
    for (const change of changes) {
      const { token, session } = await open();
      change(token.id);
      expect(resolveAuthFromSessionId(db, session.id)).toBeNull();
      expect(endedAt(session.id)).not.toBeNull();
      expect(resolveAuthFromSessionId(db, session.id)).toBeNull();
    }
  });
});

describe("meeting and official changes that must be refused", () => {
  it("leaves a meeting unchanged on a stale version, bad dates or a missing province", () => {
    expect(applyMeetingUpdate(db, UNKNOWN_ID, 0, { name: "X" })).toBeNull();
    expect(applyMeetingUpdate(db, meetingId, 9, { name: "X" })).toBeNull();
    expect(() => applyMeetingUpdate(db, meetingId, 0, { endDate: day(-3).slice(0, 10) })).toThrow(
      /endDate/,
    );
    expect(() => applyMeetingUpdate(db, meetingId, 0, { level: "provincial" })).toThrow(/province/);
  });

  it("publishes a meeting once", () => {
    expect(() => publishMeeting(db, UNKNOWN_ID, 0)).toThrow(/not found/);
    expect(publishMeeting(db, meetingId, 9)).toBeNull();
    const published = publishMeeting(db, meetingId, 0);
    expect(published?.publishedAt).toBeTruthy();
    expect(() => publishMeeting(db, meetingId, published!.version)).toThrow(/already published/);
  });

  it("refuses unknown officials and officials without roles", async () => {
    expect(() => patchOfficial(db, UNKNOWN_ID, { personName: "X" }, { actor })).toThrow(
      /not found/,
    );
    expect(() => setOfficialRolesIfChanged(db, UNKNOWN_ID, ["judge"], { actor })).toThrow(
      /not found/,
    );
    expect(() => revokeQrToken(db, { tokenId: UNKNOWN_ID, actor })).toThrow(/not found/);
    await expect(
      issueQrToken(db, keys.privateKey, { officialId: UNKNOWN_ID, publicUrl, actor }),
    ).rejects.toThrow(/not found/);
    await expect(
      issueQrToken(db, keys.privateKey, { officialId, publicUrl, actor, expiresAt: day(-1) }),
    ).rejects.toThrow(/expiry/);
    await expect(
      issueQrToken(db, keys.privateKey, { officialId, publicUrl, actor, expiresAt: "soon" }),
    ).rejects.toThrow(/expiresAt/);
    db.prepare(`DELETE FROM OfficialAssignment WHERE official_id = ?`).run(officialId);
    await expect(issue()).rejects.toThrow(/no assigned roles/);
  });
});
