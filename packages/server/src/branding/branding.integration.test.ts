import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  BRANDING_IMAGE_MAX_BYTES,
  BrandingResponseSchema,
  ApiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  VersionConflictResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { listAuditEntries } from "../audit/index.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  issueQrToken,
  loadQrSigningKey,
  signSessionCookieValue,
} from "../auth/index.js";
import { readImageSize, validateImageUpload } from "./image.js";
import { getBranding } from "./store.js";
import { initDatabase, resolveDataPaths } from "../db/index.js";

const SECRET = "branding-test-secret";
const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

/** Only the header matters here: signature, IHDR, width and height. */
function png(width: number, height: number): Buffer {
  const head = Buffer.from("89504e470d0a1a0a0000000d494844520000000000000000", "hex");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return Buffer.concat([head, Buffer.alloc(16, 1)]);
}
const PNG = png(64, 32);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

async function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-branding-"));
  tempDirs.push(root);
  const env = { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: SECRET };
  const paths = resolveDataPaths(env);
  const { db } = await initDatabase({ paths, env });
  const keys = loadQrSigningKey(paths);
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const day = start.toISOString().slice(0, 10);
  const meeting = await createMeeting(db, {
    name: "Branding Test Meeting",
    startDate: day,
    endDate: day,
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  async function cookieFor(role: "race_secretary" | "race_director" | "judge" | "live_screen") {
    const official = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: "Synthetic Official",
      roles: [role],
    });
    const token = await issueQrToken(db, keys.privateKey, {
      officialId: official.id,
      publicUrl: "https://tcs.example.local",
      actor: { role: "system_admin" },
    });
    const session = createOfficialSession(db, { tokenId: token.id, expiresAt: token.expiresAt });
    return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(session.id, SECRET)}`;
  }
  const app = await buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret: SECRET }),
    sessionSecret: SECRET,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: "https://tcs.example.local",
  });
  return { app, db, meeting, cookieFor };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

let keyCounter = 0;
/** Headers every branding write needs: a fresh key and the current version (SPEC.md 6.1). */
function writeHeaders(db: Ctx["db"], meetingId: string) {
  return {
    [IDEMPOTENCY_KEY_HEADER]: `branding-${++keyCounter}`,
    [IF_MATCH_HEADER]: String(getBranding(db, meetingId).version),
  };
}

const url = (id: string, suffix = "") => `/api/v1/meetings/${id}/branding${suffix}`;

describe("image size (#499)", () => {
  const webp = (kind: string, fill: (b: Buffer) => void) => {
    const buf = Buffer.alloc(40);
    buf.write("RIFF", 0, "latin1");
    buf.write(`WEBP${kind}`, 8, "latin1");
    fill(buf);
    return buf;
  };
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]), // APP0, skipped
    Buffer.from([0xff, 0xc4, 0x00, 0x03, 0x00]), // DHT, not a frame
    Buffer.from([0xff, 0xc2, 0x00, 0x0b, 0x08, 0x02, 0x58, 0x03, 0x20, 0x01]), // 800 x 600
  ]);

  it.each([
    ["PNG", png(5000, 20), "image/png", { width: 5000, height: 20 }],
    ["JPEG", jpeg, "image/jpeg", { width: 800, height: 600 }],
    [
      "WebP lossy",
      webp("VP8 ", (b) => {
        b.writeUInt16LE(800, 26);
        b.writeUInt16LE(600, 28);
      }),
      "image/webp",
      { width: 800, height: 600 },
    ],
    [
      "WebP lossless",
      webp("VP8L", (b) => b.writeUInt32LE((799 | (599 << 14)) >>> 0, 21)),
      "image/webp",
      { width: 800, height: 600 },
    ],
    [
      "WebP extended",
      webp("VP8X", (b) => {
        b.writeUIntLE(9999, 24, 3);
        b.writeUIntLE(599, 27, 3);
      }),
      "image/webp",
      { width: 10_000, height: 600 },
    ],
  ] as const)("reads %s", (_name, data, mime, size) => {
    expect(readImageSize(data, mime)).toEqual(size);
  });

  it("refuses too many pixels and an unreadable header, and allows the limit", () => {
    expect(validateImageUpload(png(4096, 4096)).ok).toBe(true);
    expect(validateImageUpload(png(4097, 10))).toMatchObject({
      ok: false,
      status: 413,
      message: expect.stringContaining("this one is 4097 x 10") as string,
    });
    for (const broken of [png(0, 10), PNG.subarray(0, 20), jpeg.subarray(0, 12)]) {
      expect(validateImageUpload(broken)).toMatchObject({ ok: false, status: 415 });
    }
  });
});

describe("meeting branding (#272)", () => {
  it("lets RS and RD write, audits it, and keeps Judge and Live Screen read-only", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    try {
      const rs = await cookieFor("race_secretary");
      const put = await app.inject({
        method: "PUT",
        url: url(meeting.id),
        headers: { ...writeHeaders(db, meeting.id), cookie: rs },
        payload: { eventName: "Synthetic Cup", primaryColour: "#0B3D2E", accentColour: "#ffd400" },
      });
      expect(put.statusCode).toBe(200);
      const body = BrandingResponseSchema.parse(put.json());
      expect(body.primaryColour).toBe("#0b3d2e");
      expect(body.primaryTextColour).toBe("#ffffff");
      expect(body.accentTextColour).toBe("#000000");

      expect(
        (
          await app.inject({
            method: "PUT",
            url: url(meeting.id),
            headers: { ...writeHeaders(db, meeting.id), cookie: await cookieFor("race_director") },
            payload: { eventName: "RD", primaryColour: null, accentColour: null },
          })
        ).statusCode,
      ).toBe(200);

      for (const role of ["judge", "live_screen"] as const) {
        const c = await cookieFor(role);
        const denied = await app.inject({
          method: "PUT",
          url: url(meeting.id),
          headers: { ...writeHeaders(db, meeting.id), cookie: c },
          payload: { eventName: "No", primaryColour: null, accentColour: null },
        });
        expect(denied.statusCode, role).toBe(403);
        ApiErrorResponseSchema.parse(denied.json());
      }
      const live = await app.inject({
        method: "GET",
        url: url(meeting.id),
        headers: { cookie: await cookieFor("live_screen") },
      });
      expect(live.statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: url(meeting.id) })).statusCode).toBe(401);

      const actions = listAuditEntries(db, { meetingId: meeting.id }).entries.map((e) => e.action);
      expect(actions).toContain("branding.update");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects colour pairs that fail the contrast check and malformed colours", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    try {
      const rs = await cookieFor("race_secretary");
      const close = await app.inject({
        method: "PUT",
        url: url(meeting.id),
        headers: { ...writeHeaders(db, meeting.id), cookie: rs },
        payload: { eventName: "X", primaryColour: "#0b3d2e", accentColour: "#0d4030" },
      });
      expect(close.statusCode).toBe(422);
      expect(close.json().error.code).toBe("brand_contrast_failed");
      const bad = await app.inject({
        method: "PUT",
        url: url(meeting.id),
        headers: { ...writeHeaders(db, meeting.id), cookie: rs },
        payload: { eventName: "X", primaryColour: "red;}", accentColour: null },
      });
      expect(bad.statusCode).toBe(400);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("stores a PNG logo, serves it locally with hardened headers, and audits", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    try {
      const rs = await cookieFor("race_secretary");
      const up = await app.inject({
        method: "PUT",
        url: url(meeting.id, "/logo"),
        headers: { ...writeHeaders(db, meeting.id), cookie: rs, "content-type": "image/png" },
        payload: PNG,
      });
      expect(up.statusCode).toBe(200);
      const logoUrl = BrandingResponseSchema.parse(up.json()).logoUrl!;
      const img = await app.inject({
        method: "GET",
        url: logoUrl,
        headers: { cookie: await cookieFor("live_screen") },
      });
      expect(img.statusCode).toBe(200);
      expect(img.headers["content-type"]).toBe("image/png");
      expect(img.headers["x-content-type-options"]).toBe("nosniff");
      expect(String(img.headers["content-security-policy"])).not.toContain("unsafe");
      expect(img.rawPayload.equals(PNG)).toBe(true);
      expect(
        listAuditEntries(db, { meetingId: meeting.id }).entries.map((e) => e.action),
      ).toContain("branding.logo_set");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("refuses SVG, spoofed content types, oversize and empty uploads", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    try {
      const rs = await cookieFor("race_secretary");
      const send = (contentType: string, payload: Buffer) =>
        app.inject({
          method: "PUT",
          url: url(meeting.id, "/logo"),
          headers: { ...writeHeaders(db, meeting.id), cookie: rs, "content-type": contentType },
          payload,
        });
      expect((await send("image/svg+xml", SVG)).statusCode).toBe(415);
      // SVG bytes labelled as PNG: magic bytes decide, not the header.
      const spoof = await send("image/png", SVG);
      expect(spoof.statusCode).toBe(415);
      expect(spoof.json().error.code).toBe("unsupported_image");
      expect(
        (await send("image/png", Buffer.alloc(BRANDING_IMAGE_MAX_BYTES + 1, 0))).statusCode,
      ).toBe(413);
      expect((await send("image/png", Buffer.alloc(0))).statusCode).toBe(415);
      const none = await app.inject({
        method: "GET",
        url: url(meeting.id),
        headers: { cookie: rs },
      });
      expect(BrandingResponseSchema.parse(none.json()).logoUrl).toBeNull();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("manages sponsors: add, order, cap, delete, scoped to the meeting", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    try {
      const rs = await cookieFor("race_secretary");
      const add = (name: string) =>
        app.inject({
          method: "POST",
          url: url(meeting.id, `/sponsors?name=${encodeURIComponent(name)}`),
          headers: { ...writeHeaders(db, meeting.id), cookie: rs, "content-type": "image/png" },
          payload: PNG,
        });
      for (let i = 0; i < 8; i++) {
        expect((await add(`Sponsor ${i}`)).statusCode).toBe(201);
      }
      const ninth = await add("Too many");
      expect(ninth.statusCode).toBe(422);
      expect(ninth.json().error.code).toBe("too_many_sponsors");

      const list = BrandingResponseSchema.parse(
        (await app.inject({ method: "GET", url: url(meeting.id), headers: { cookie: rs } })).json(),
      );
      expect(list.sponsors.map((s) => s.displayOrder)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      const first = list.sponsors[0]!;
      const patched = await app.inject({
        method: "PATCH",
        url: url(meeting.id, `/sponsors/${first.id}`),
        headers: { ...writeHeaders(db, meeting.id), cookie: rs },
        payload: { displayOrder: 20 },
      });
      expect(BrandingResponseSchema.parse(patched.json()).sponsors.at(-1)!.id).toBe(first.id);
      const del = await app.inject({
        method: "DELETE",
        url: url(meeting.id, `/sponsors/${first.id}`),
        headers: { ...writeHeaders(db, meeting.id), cookie: rs },
      });
      expect(BrandingResponseSchema.parse(del.json()).sponsors).toHaveLength(7);
      expect(listAuditEntries(db, { meetingId: meeting.id }).entries.map((e) => e.action)).toEqual(
        expect.arrayContaining([
          "branding.sponsor_added",
          "branding.sponsor_updated",
          "branding.sponsor_removed",
        ]),
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("needs a key and the current version, replays a retry, and rolls back a refused write (#272)", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    try {
      const rs = await cookieFor("race_secretary");
      const payload = { eventName: "Synthetic Cup", primaryColour: null, accentColour: null };
      const send = (headers: Record<string, string>, body: object = payload) =>
        app.inject({
          method: "PUT",
          url: url(meeting.id),
          headers: { cookie: rs, ...headers },
          payload: body,
        });
      const code = (r: Awaited<ReturnType<typeof send>>) =>
        ApiErrorResponseSchema.parse(r.json()).error.code;

      const noKey = await send({ [IF_MATCH_HEADER]: "0" });
      expect([noKey.statusCode, code(noKey)]).toEqual([400, "idempotency_key_required"]);
      const noVersion = await send({ [IDEMPOTENCY_KEY_HEADER]: "b-1" });
      expect([noVersion.statusCode, code(noVersion)]).toEqual([400, "version_required"]);

      const first = { [IDEMPOTENCY_KEY_HEADER]: "b-2", [IF_MATCH_HEADER]: "0" };
      expect(BrandingResponseSchema.parse((await send(first)).json()).version).toBe(1);
      const replay = await send(first);
      expect(replay.statusCode).toBe(200);
      expect(BrandingResponseSchema.parse(replay.json()).version).toBe(1);

      const stale = await send({ [IDEMPOTENCY_KEY_HEADER]: "b-3", [IF_MATCH_HEADER]: "0" });
      expect(stale.statusCode).toBe(409);
      expect(VersionConflictResponseSchema.parse(stale.json()).error.code).toBe("version_conflict");

      // Uploads: the same key with another image is refused, not replayed.
      const upload = (data: Buffer) =>
        app.inject({
          method: "PUT",
          url: url(meeting.id, "/logo"),
          headers: {
            cookie: rs,
            "content-type": "image/png",
            [IDEMPOTENCY_KEY_HEADER]: "b-4",
            [IF_MATCH_HEADER]: "1",
          },
          payload: data,
        });
      expect((await upload(PNG)).statusCode).toBe(200);
      expect((await upload(PNG)).statusCode).toBe(200);
      expect((await upload(Buffer.concat([PNG, Buffer.from([1])]))).statusCode).toBe(422);

      // An unknown sponsor changes nothing, the version included.
      const missing = await app.inject({
        method: "DELETE",
        url: url(meeting.id, "/sponsors/00000000-0000-4000-8000-000000000000"),
        headers: { cookie: rs, ...writeHeaders(db, meeting.id) },
      });
      expect(missing.statusCode).toBe(404);
      expect(getBranding(db, meeting.id).version).toBe(2);
      const audit = listAuditEntries(db, { meetingId: meeting.id }).entries;
      expect(audit.filter((e) => e.action.startsWith("branding."))).toHaveLength(2);
    } finally {
      await app.close();
      db.close();
    }
  });
});
