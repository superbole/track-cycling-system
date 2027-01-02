import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import {
  createMeeting,
  createOfficialWithRoles,
  createResolveAuth,
  issueQrToken,
  loadQrSigningKey,
  revokeQrToken,
} from "../auth/index.js";
import {
  createBackup,
  ensureSessionSecret,
  initDatabase,
  resolveDataPaths,
  restoreFromBackup,
} from "./index.js";

/**
 * The spare-laptop drill from SPEC.md 2.4, without the hardware: the race laptop
 * dies, its backup drive goes into a second laptop with an empty data folder, and
 * the officials carry on with the QR codes they already have.
 */
const dirs: string[] = [];
function tempDir(label: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `tcs-drill-${label}-`));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function startLaptop(env: Record<string, string>) {
  const paths = resolveDataPaths(env);
  const { db } = await initDatabase({ paths, env });
  const sessionSecret = ensureSessionSecret(paths, env);
  const keys = loadQrSigningKey(paths);
  const app = await buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
    sessionSecret,
    qrPublicKey: keys.publicKey,
    cookieSecure: false,
    dataPaths: paths,
  });
  return { paths, db, app, keys };
}

function login(app: FastifyInstance, token: string) {
  return app.inject({ method: "POST", url: "/api/v1/auth/qr", payload: { token } });
}

function me(app: FastifyInstance, cookie: string) {
  return app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } });
}

/** Runs the race laptop, then returns what survives it: the drive and the officials' QR codes. */
async function loseTheRaceLaptop() {
  const usb = tempDir("usb");
  const dataDir = tempDir("race");
  const race = await startLaptop({
    TCS_DATA_DIR: dataDir,
    TCS_MODE: "local",
    TCS_BACKUP_DIR: usb,
  });
  const actor = { role: "system_admin" as const };
  const start = new Date();
  const day = (offset: number) =>
    new Date(start.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const meeting = createMeeting(race.db, {
    name: "Drill Meeting",
    startDate: day(0),
    endDate: day(1),
    venue: "Test Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  const issue = (displayName: string) => {
    const official = createOfficialWithRoles(race.db, {
      meetingId: meeting.id,
      displayName,
      roles: ["judge"],
      actor,
    });
    return issueQrToken(race.db, race.keys.privateKey, {
      officialId: official.id,
      publicUrl: "https://tcs.example.local",
      actor,
    });
  };
  const judge = await issue("Judge One");
  const lostPhone = await issue("Judge Two");

  const first = await login(race.app, judge.compact);
  expect(first.statusCode).toBe(200);
  const cookie = String(first.headers["set-cookie"]).split(";")[0]!;
  expect((await me(race.app, cookie)).statusCode).toBe(200);
  revokeQrToken(race.db, { tokenId: lostPhone.id, actor, reason: "Lost phone" });

  const backup = await createBackup({ paths: race.paths, db: race.db });
  await race.app.close();
  race.db.close();
  rmSync(dataDir, { recursive: true, force: true });

  expect(readdirSync(usb)).toEqual([path.basename(backup.bundlePath)]);
  return {
    bundle: path.join(usb, path.basename(backup.bundlePath)),
    judgeQr: judge.compact,
    revokedQr: lostPhone.compact,
    cookie,
    meetingId: meeting.id,
  };
}

async function restoreOnSpare(bundle: string, newKey = false) {
  const env = { TCS_DATA_DIR: tempDir("spare"), TCS_MODE: "local" };
  const paths = resolveDataPaths(env);
  // As in the guide: copy the bundle from the drive into the spare laptop's backups folder.
  mkdirSync(paths.backupsDir, { recursive: true });
  const bundlePath = path.join(paths.backupsDir, path.basename(bundle));
  cpSync(bundle, bundlePath, { recursive: true });
  const result = await restoreFromBackup({ paths, bundlePath, newKey });
  return { result, ...(await startLaptop(env)) };
}

describe("spare laptop restore drill (SPEC.md 2.4, #43)", () => {
  it("lets officials log in again with the QR codes they already have", async () => {
    const lost = await loseTheRaceLaptop();
    const spare = await restoreOnSpare(lost.bundle);
    try {
      expect(spare.db.prepare("SELECT name FROM Meeting WHERE id = ?").get(lost.meetingId)).toEqual(
        { name: "Drill Meeting" },
      );
      expect(spare.result.activeTokens).toHaveLength(1);

      // Old sessions end, so everyone scans again; the same QR code still works.
      expect((await me(spare.app, lost.cookie)).statusCode).toBe(401);
      const again = await login(spare.app, lost.judgeQr);
      expect(again.statusCode).toBe(200);
      const cookie = String(again.headers["set-cookie"]).split(";")[0]!;
      expect((await me(spare.app, cookie)).statusCode).toBe(200);

      const revoked = await login(spare.app, lost.revokedQr);
      expect(revoked.statusCode).toBe(401);
      expect(revoked.json().error.code).toBe("token_revoked");
    } finally {
      await spare.app.close();
      spare.db.close();
    }
  });

  it("refuses every old QR code after a restore with a new key (stolen laptop)", async () => {
    const lost = await loseTheRaceLaptop();
    const spare = await restoreOnSpare(lost.bundle, true);
    try {
      expect(spare.result.newKey).toBe(true);
      expect((await login(spare.app, lost.judgeQr)).statusCode).toBe(401);
      expect((await me(spare.app, lost.cookie)).statusCode).toBe(401);
    } finally {
      await spare.app.close();
      spare.db.close();
    }
  });
});
