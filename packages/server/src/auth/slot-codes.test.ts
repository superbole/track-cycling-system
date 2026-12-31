import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { webcrypto } from "node:crypto";
import type { DevicePublicKey } from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { initDatabase, resolveDataPaths } from "../db/index.js";
import {
  createMeeting,
  extractTokenFromLoginUrl,
  loadQrSigningKey,
  loginWithQrToken,
  materializeActiveQrToken,
  mintSlotCodes,
} from "./index.js";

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

async function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-slot-codes-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const env = { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "slot-test-secret" };
  const { db } = await initDatabase({ paths, env });
  const keys = loadQrSigningKey(paths);
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  const meeting = await createMeeting(db, {
    name: "Slot Code Unit Meeting",
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  return { db, keys, meeting };
}

async function deviceKey(): Promise<DevicePublicKey> {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  return { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! };
}

describe("mintSlotCodes and slot-code login (#208)", () => {
  it("refuses to mint for the live screen role", async () => {
    const { db, keys, meeting } = await setup();
    await expect(
      mintSlotCodes(db, keys.privateKey, {
        meetingId: meeting.id,
        role: "live_screen",
        slots: 1,
        publicUrl: PUBLIC_URL,
        actor: { role: "system_admin" },
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("removes slot officials when persisting the codes fails", async () => {
    const { db, keys, meeting } = await setup();
    const before = (db.prepare(`SELECT COUNT(*) AS n FROM Official`).get() as { n: number }).n;
    await expect(
      mintSlotCodes(
        db,
        keys.privateKey,
        {
          meetingId: meeting.id,
          role: "judge",
          slots: 2,
          publicUrl: PUBLIC_URL,
          actor: { role: "system_admin" },
        },
        () => {
          throw new Error("persist failed");
        },
      ),
    ).rejects.toThrow("persist failed");
    const after = (db.prepare(`SELECT COUNT(*) AS n FROM Official`).get() as { n: number }).n;
    expect(after).toBe(before);
  });

  it("does not re-show a claimed code and rejects a scan without a device key", async () => {
    const { db, keys, meeting } = await setup();
    const [code] = await mintSlotCodes(db, keys.privateKey, {
      meetingId: meeting.id,
      role: "judge",
      slots: 1,
      labels: ["J1"],
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    expect(code?.singleUse).toBe(true);
    expect(code?.label).toBe("J1");

    const token = extractTokenFromLoginUrl(code!.loginUrl);
    const missing = await loginWithQrToken(db, keys.publicKey, { token });
    expect(missing).toMatchObject({ ok: false, code: "device_key_required", status: 400 });

    const claimed = await loginWithQrToken(db, keys.publicKey, {
      token,
      devicePublicKey: await deviceKey(),
    });
    expect(claimed.ok).toBe(true);

    expect(await materializeActiveQrToken(db, keys.privateKey, code!.id, PUBLIC_URL)).toBeNull();
  });
});
