import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  LiveSnapshotResponseSchema,
  RaceResponseSchema,
  type RaceResponse,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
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
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { SECURITY_HEADERS } from "../security-headers.js";
import { LiveHub } from "./hub.js";

const PUBLIC_URL = "https://tcs.example.local";
const SECRET = "live-test-secret";
const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function datesFromNow(): { startDate: string; endDate: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
}

async function setup(options: { hub?: LiveHub; heartbeatMs?: number; root?: string } = {}) {
  const root = options.root ?? mkdtempSync(path.join(tmpdir(), "tcs-live-"));
  if (!options.root) {
    tempDirs.push(root);
  }
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: SECRET },
  });
  const keys = loadQrSigningKey(paths);
  const app = await buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret: SECRET }),
    sessionSecret: SECRET,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: PUBLIC_URL,
    ...(options.hub ? { liveHub: options.hub } : {}),
    ...(options.heartbeatMs ? { liveHeartbeatIntervalMs: options.heartbeatMs } : {}),
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  const base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  cleanups.push(async () => {
    await app.close();
    db.close();
  });
  return { app, db, paths, keys, base };
}

async function login(
  db: SqliteDatabase,
  keys: ReturnType<typeof loadQrSigningKey>,
  meetingId: string,
  roles: Array<"race_secretary" | "judge">,
) {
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
  return {
    tokenId: token.id,
    cookie: `${SESSION_COOKIE_NAME}=${signSessionCookieValue(session.id, SECRET)}`,
  };
}

function seedMeeting(db: SqliteDatabase) {
  return createMeeting(db, {
    name: "Live Meeting",
    ...datesFromNow(),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
}

async function createRace(base: string, meetingId: string, cookie: string, key: string) {
  const response = await fetch(`${base}/api/v1/meetings/${meetingId}/races`, {
    method: "POST",
    headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key, "content-type": "application/json" },
    body: JSON.stringify({
      eventNo: 1,
      discipline: "scratch",
      raceGroup: "Elite Men",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
    }),
  });
  expect(response.status).toBe(201);
  return RaceResponseSchema.parse(await response.json());
}

async function cancelRace(base: string, race: RaceResponse, cookie: string, key: string) {
  const response = await fetch(`${base}/api/v1/races/${race.id}/status`, {
    method: "PATCH",
    headers: {
      cookie,
      [IDEMPOTENCY_KEY_HEADER]: key,
      [IF_MATCH_HEADER]: String(race.version),
      "content-type": "application/json",
    },
    body: JSON.stringify({ status: "cancelled", cancelReason: "Rain" }),
  });
  expect(response.status).toBe(200);
}

type Stream = {
  response: Response;
  /** Resolve once `text` contains the pattern; rejects on timeout. */
  until: (pattern: string, timeoutMs?: number) => Promise<string>;
  /** True once the server has ended the stream. */
  ended: () => Promise<boolean>;
  cancel: () => Promise<void>;
};

async function openStream(url: string, headers: Record<string, string>): Promise<Stream> {
  const controller = new AbortController();
  const response = await fetch(url, { headers, signal: controller.signal });
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let done = false;
  const waiters: Array<() => void> = [];
  const pump = (async () => {
    try {
      while (reader) {
        const chunk = await reader.read();
        if (chunk.done) {
          break;
        }
        text += decoder.decode(chunk.value);
        waiters.splice(0).forEach((w) => w());
      }
    } catch {
      // aborted
    }
    done = true;
    waiters.splice(0).forEach((w) => w());
  })();
  const stream: Stream = {
    response,
    until: async (pattern, timeoutMs = 3000) => {
      const deadline = Date.now() + timeoutMs;
      while (!text.includes(pattern)) {
        if (done || Date.now() > deadline) {
          throw new Error(`Timed out waiting for ${pattern}; got: ${text}`);
        }
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 50);
        });
      }
      return text;
    },
    ended: async () => {
      const deadline = Date.now() + 3000;
      while (!done && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
      return done;
    },
    cancel: async () => {
      controller.abort();
      await pump;
    },
  };
  cleanups.push(() => stream.cancel());
  return stream;
}

describe("live snapshot and events (SPEC.md 6.3)", () => {
  it("rejects unauthenticated callers with 401 on snapshot and events", async () => {
    const { db, base } = await setup();
    const meeting = seedMeeting(db);
    for (const suffix of ["snapshot", "events"]) {
      const response = await fetch(`${base}/api/v1/live/${meeting.id}/${suffix}`);
      expect(response.status).toBe(401);
      ApiErrorResponseSchema.parse(await response.json());
    }
  });

  it("returns 404 for an unknown meeting and 403 for another meeting's official", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const other = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["judge"]);
    const unknown = await fetch(`${base}/api/v1/live/00000000-0000-4000-8000-000000000000/events`, {
      headers: { cookie },
    });
    expect([403, 404]).toContain(unknown.status);
    const foreign = await fetch(`${base}/api/v1/live/${other.id}/events`, { headers: { cookie } });
    expect(foreign.status).toBe(403);
    const badQuery = await fetch(
      `${base}/api/v1/live/${meeting.id}/events?after=${"x".repeat(200)}`,
      { headers: { cookie } },
    );
    expect(badQuery.status).toBe(400);
    ApiErrorResponseSchema.parse(await badQuery.json());
  });

  it("snapshot matches the schema and carries no internal ids or CSA ID", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["race_secretary"]);
    await createRace(base, meeting.id, cookie, "snap-1");
    const response = await fetch(`${base}/api/v1/live/${meeting.id}/snapshot`, {
      headers: { cookie },
    });
    expect(response.status).toBe(200);
    const raw = await response.text();
    const snapshot = LiveSnapshotResponseSchema.parse(JSON.parse(raw));
    expect(snapshot.races).toHaveLength(1);
    expect(snapshot.lastEventId).toMatch(/-\d+$/);
    expect(raw).not.toContain(meeting.id);
    expect(raw.toLowerCase()).not.toContain("csa");
    expect(raw).not.toContain('"id"');
  });

  it("streams with the SPEC.md 8.1 security headers and emits events with increasing ids", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["race_secretary"]);
    const stream = await openStream(`${base}/api/v1/live/${meeting.id}/events`, { cookie });
    expect(stream.response.status).toBe(200);
    expect(stream.response.headers.get("content-type")).toContain("text/event-stream");
    expect(stream.response.headers.get("content-security-policy")).toBe(
      SECURITY_HEADERS["Content-Security-Policy"],
    );
    expect(stream.response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(stream.response.headers.get("referrer-policy")).toBe("no-referrer");

    const race = await createRace(base, meeting.id, cookie, "ev-1");
    await cancelRace(base, race, cookie, "ev-2");
    const text = await stream.until("event: status.updated");
    expect(text).toMatch(/id: [^-\n]+-1\nevent: race\.updated\ndata: \{\}/);
    expect(text).toMatch(/id: [^-\n]+-2\nevent: status\.updated\ndata: \{"eventNo":1\}/);
  });

  it("tells screens to reload after a records import, but not after a dry run (#470)", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["race_secretary"]);
    const stream = await openStream(`${base}/api/v1/live/${meeting.id}/events`, { cookie });
    const csv = [
      "Men's 1500m (Rolling Start)",
      "Category,Time,Competitor,Province,Location,Date",
      "Elite,1:50.00,Synthetic Holder,WC,Velodrome A,2020-01-15",
    ].join("\n");
    for (const query of ["?dry_run=true", ""]) {
      const response = await fetch(`${base}/api/v1/meetings/${meeting.id}/records/import${query}`, {
        method: "POST",
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: `rec${query.length}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          fileName: "synthetic.csv",
          fileBase64: Buffer.from(csv, "utf8").toString("base64"),
          scope: "national",
          sheetGender: "M",
        }),
      });
      expect(response.status).toBe(200);
    }
    // The first event of the stream is the commit: the dry run sent nothing.
    const text = await stream.until("event: results.updated");
    expect(text).toMatch(/id: [^-\n]+-1\nevent: results\.updated/);
    await stream.cancel();
  });

  it("sends a heartbeat on the configured interval", async () => {
    const { db, keys, base } = await setup({ heartbeatMs: 40 });
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["judge"]);
    const stream = await openStream(`${base}/api/v1/live/${meeting.id}/events`, { cookie });
    await stream.until("event: heartbeat");
  });

  it("replays missed events from Last-Event-ID after a reconnect", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["race_secretary"]);
    const first = await openStream(`${base}/api/v1/live/${meeting.id}/events`, { cookie });
    const race = await createRace(base, meeting.id, cookie, "rp-1");
    const seen = await first.until("event: race.updated");
    const lastId = /id: (\S+)\n/.exec(seen)![1]!;
    await first.cancel();

    await cancelRace(base, race, cookie, "rp-2"); // missed while offline
    const second = await openStream(`${base}/api/v1/live/${meeting.id}/events`, {
      cookie,
      "last-event-id": lastId,
    });
    const text = await second.until("event: status.updated");
    expect(text).not.toContain("resync");
    expect(text).not.toContain("event: race.updated");
  });

  it("tells the client to fetch the snapshot after a server restart (new id prefix)", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "tcs-live-restart-"));
    tempDirs.push(root);
    const before = await setup({ root, hub: new LiveHub({ serverId: "before" }) });
    const meeting = seedMeeting(before.db);
    const { cookie: cookie1 } = await login(before.db, before.keys, meeting.id, ["judge"]);
    const s1 = await openStream(`${before.base}/api/v1/live/${meeting.id}/events`, {
      cookie: cookie1,
      "last-event-id": "before-500",
    });
    // Same prefix but ahead of the server: also unreplayable.
    await s1.until("event: resync");
    const session = before.db.prepare(`SELECT id FROM Session LIMIT 1`).get() as { id: string };
    await s1.cancel();
    await before.app.close();
    before.db.close();
    cleanups.length = 0;

    // "Restart": fresh app and hub over the same database, as Caddy would see it.
    const after = await setup({ root, hub: new LiveHub({ serverId: "after" }) });
    const cookie = `${SESSION_COOKIE_NAME}=${signSessionCookieValue(session.id, SECRET)}`;
    const s2 = await openStream(`${after.base}/api/v1/live/${meeting.id}/events`, {
      cookie,
      "last-event-id": "before-500",
    });
    await s2.until("event: resync");
  });

  it("has no gap between the snapshot and the stream when started with ?after=", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["race_secretary"]);
    const snap = LiveSnapshotResponseSchema.parse(
      await (
        await fetch(`${base}/api/v1/live/${meeting.id}/snapshot`, { headers: { cookie } })
      ).json(),
    );
    // Write lands after the snapshot but before the stream connects.
    await createRace(base, meeting.id, cookie, "gap-1");
    const stream = await openStream(
      `${base}/api/v1/live/${meeting.id}/events?after=${encodeURIComponent(snap.lastEventId)}`,
      { cookie },
    );
    await stream.until("event: race.updated");
  });

  it("prefers Last-Event-ID over the original ?after= on automatic reconnects", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["race_secretary"]);
    const snap = LiveSnapshotResponseSchema.parse(
      await (
        await fetch(`${base}/api/v1/live/${meeting.id}/snapshot`, { headers: { cookie } })
      ).json(),
    );
    await createRace(base, meeting.id, cookie, "pref-1");
    const id1 = `${snap.lastEventId.replace(/-\d+$/, "")}-1`;
    const stream = await openStream(
      `${base}/api/v1/live/${meeting.id}/events?after=${encodeURIComponent(snap.lastEventId)}`,
      { cookie, "last-event-id": id1 },
    );
    await stream.response.body; // connected
    await new Promise((r) => setTimeout(r, 100));
    await expect(stream.until("event: race.updated", 200)).rejects.toThrow();
  });

  it("closes a revoked token's open streams at once and leaves other streams open", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const rs = await login(db, keys, meeting.id, ["race_secretary"]);
    const judge = await login(db, keys, meeting.id, ["judge"]);
    const judgeStream = await openStream(`${base}/api/v1/live/${meeting.id}/events`, {
      cookie: judge.cookie,
    });
    const rsStream = await openStream(`${base}/api/v1/live/${meeting.id}/events`, {
      cookie: rs.cookie,
    });
    const revoke = await fetch(`${base}/api/v1/tokens/${judge.tokenId}/revoke`, {
      method: "POST",
      headers: {
        cookie: rs.cookie,
        [IDEMPOTENCY_KEY_HEADER]: "rev-1",
        "content-type": "application/json",
      },
      body: JSON.stringify({ reason: "Lost phone" }),
    });
    expect(revoke.status).toBe(200);
    expect(await judgeStream.ended()).toBe(true);
    expect(await rsStream.ended()).toBe(false);

    const retry = await fetch(`${base}/api/v1/live/${meeting.id}/events`, {
      headers: { cookie: judge.cookie },
    });
    expect(retry.status).toBe(401);
  });

  it("ends open streams and shuts down at once when the app stops", async () => {
    const { app, db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["judge"]);
    const stream = await openStream(`${base}/api/v1/live/${meeting.id}/events`, { cookie });
    const closed = app.close().then(() => "closed");
    const timeout = new Promise((resolve) => setTimeout(() => resolve("still open"), 3_000));
    expect(await Promise.race([closed, timeout])).toBe("closed");
    expect(await stream.ended()).toBe(true);
  });

  it("serves several open streams for the same meeting (several tabs)", async () => {
    const { db, keys, base } = await setup();
    const meeting = seedMeeting(db);
    const { cookie } = await login(db, keys, meeting.id, ["race_secretary"]);
    const streams = await Promise.all(
      Array.from({ length: 8 }, () =>
        openStream(`${base}/api/v1/live/${meeting.id}/events`, { cookie }),
      ),
    );
    await createRace(base, meeting.id, cookie, "tabs-1");
    await Promise.all(streams.map((s) => s.until("event: race.updated")));
  });
});
