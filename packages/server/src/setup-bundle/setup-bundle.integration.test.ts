import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  SetupBundleImportResponseSchema,
  SetupBundleSchema,
  type SetupBundle,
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
  createSystemAdminSession,
  issueQrToken,
  loadQrSigningKey,
  signSessionCookieValue,
} from "../auth/index.js";
import { addSponsor, bumpBranding, getBranding, saveBranding, setLogo } from "../branding/store.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { meetingDatesFromNow } from "../test/meeting-dates.js";

const PUBLIC_URL = "https://tcs.example.local";
const SECRET = "setup-bundle-test-secret";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

type Device = Awaited<ReturnType<typeof openDevice>>;

async function openDevice() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-setup-bundle-"));
  tempDirs.push(root);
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
  });
  return { db, paths, keys, app };
}

function cookie(sessionId: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, SECRET)}`;
}

function adminCookie(device: Device): string {
  return cookie(createSystemAdminSession(device.db).id);
}

async function officialCookie(
  device: Device,
  meetingId: string,
  roles: ("race_secretary" | "judge" | "pc")[],
): Promise<string> {
  const official = createOfficialWithRoles(device.db, {
    meetingId,
    personName: "Synthetic Official",
    roles,
  });
  const token = await issueQrToken(device.db, device.keys.privateKey, {
    officialId: official.id,
    publicUrl: PUBLIC_URL,
    actor: { role: "system_admin" },
  });
  const session = createOfficialSession(device.db, {
    tokenId: token.id,
    expiresAt: token.expiresAt,
  });
  return cookie(session.id);
}

/** A cloud-prepared meeting with entries, programme, a start list and a record. */
function seedMeeting(db: SqliteDatabase) {
  const meeting = createMeeting(db, {
    name: "Synthetic Track Meeting",
    ...meetingDatesFromNow(),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  const at = "2026-01-01T00:00:00.000Z";
  for (const [i, gender] of [
    [1, "M"],
    [2, "W"],
  ] as const) {
    db.prepare(
      `INSERT INTO Rider (id, first_name, last_name, gender, csa_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(`rider-${i}`, `First${i}`, `Last${i}`, gender, `CSA-SYN-${i}`, at, at);
    db.prepare(
      `INSERT INTO Entry (id, meeting_id, rider_id, race_number, category_id, province_or_club, events, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'elite-men', 'WC', '1500m', ?, ?)`,
    ).run(`entry-${i}`, meeting.id, `rider-${i}`, String(100 + i), at, at);
  }
  db.prepare(
    `INSERT INTO Race (id, meeting_id, event_no, discipline, race_group, categories, distance_value, distance_unit, laps, ridden_distance_m, status, created_at, updated_at)
     VALUES ('race-1', ?, 1, 'scratch', 'Elite', '["elite-men"]', 10, 'km', 40, 10000, 'start_list', ?, ?)`,
  ).run(meeting.id, at, at);
  for (const i of [1, 2]) {
    db.prepare(
      `INSERT INTO StartListEntry (id, race_id, entry_id, start_position, created_at, updated_at)
       VALUES (?, 'race-1', ?, ?, ?, ?)`,
    ).run(`sl-${i}`, `entry-${i}`, i, at, at);
  }
  db.prepare(
    `INSERT INTO Record (id, meeting_id, scope, gender, record_category, time_ms, holder_name, source_file, created_at, updated_at)
     VALUES ('rec-1', ?, 'national', 'M', 'Elite', 132200, 'Synthetic Holder', 'synthetic.csv', ?, ?)`,
  ).run(meeting.id, at, at);
  return meeting;
}

async function exportBundle(device: Device, meetingId: string): Promise<SetupBundle> {
  const res = await device.app.inject({
    method: "GET",
    url: `/api/v1/meetings/${meetingId}/setup-bundle`,
    headers: { cookie: adminCookie(device) },
  });
  expect(res.statusCode).toBe(200);
  return SetupBundleSchema.parse(res.json());
}

function importBundle(device: Device, bundle: unknown, query: string, cookieHeader?: string) {
  return device.app.inject({
    method: "POST",
    url: `/api/v1/setup-bundle/import${query}`,
    headers: { cookie: cookieHeader ?? adminCookie(device) },
    payload: bundle as object,
  });
}

function sections(bundle: SetupBundle) {
  const { meeting, ...rest } = structuredClone(bundle) as Partial<SetupBundle> &
    Pick<SetupBundle, "meeting">;
  delete rest.exportedAt;
  delete rest.formatVersion;
  return { meeting: { ...meeting, version: 0 }, ...rest };
}

const LOGO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("setup bundle branding (#499)", () => {
  async function branded() {
    const cloud = await openDevice();
    const meeting = seedMeeting(cloud.db);
    bumpBranding(cloud.db, meeting.id, 0);
    saveBranding(cloud.db, meeting.id, {
      eventName: "Synthetic Cup",
      primaryColour: "#0b3d2e",
      accentColour: "#ffd400",
    });
    setLogo(cloud.db, meeting.id, { mime: "image/png", data: LOGO });
    addSponsor(cloud.db, meeting.id, "Sponsor A", { mime: "image/png", data: LOGO });
    addSponsor(cloud.db, meeting.id, "Sponsor B", { mime: "image/png", data: LOGO });
    return { cloud, meeting, bundle: await exportBundle(cloud, meeting.id) };
  }

  it("carries the name, colours, logo and sponsors, and can be imported again", async () => {
    const { meeting, bundle } = await branded();
    const laptop = await openDevice();
    const preview = await importBundle(laptop, bundle, "?dry_run=true");
    expect(SetupBundleImportResponseSchema.parse(preview.json()).changes.branding.added).toBe(1);
    expect(getBranding(laptop.db, meeting.id).version).toBe(0);

    expect((await importBundle(laptop, bundle, "?dry_run=false")).statusCode).toBe(200);
    expect(sections(await exportBundle(laptop, meeting.id))).toEqual(sections(bundle));
    const first = getBranding(laptop.db, meeting.id);
    expect(first.sponsors.map((s) => s.name)).toEqual(["Sponsor A", "Sponsor B"]);

    const again = await importBundle(laptop, bundle, "?dry_run=false");
    expect(SetupBundleImportResponseSchema.parse(again.json()).changes.branding.unchanged).toBe(1);
    // A new version, so no screen keeps an old picture.
    expect(getBranding(laptop.db, meeting.id).version).toBeGreaterThan(first.version);
  });

  it("leaves branding alone when the bundle has none, also from an older version", async () => {
    const { meeting, bundle } = await branded();
    const laptop = await openDevice();
    await importBundle(laptop, bundle, "?dry_run=false");
    const older: Partial<SetupBundle> = { ...bundle };
    delete older.branding;
    for (const without of [{ ...bundle, branding: null }, older]) {
      const res = await importBundle(laptop, without, "?dry_run=false");
      expect(SetupBundleImportResponseSchema.parse(res.json()).warnings.join()).toContain(
        "no branding",
      );
      expect(getBranding(laptop.db, meeting.id).eventName).toBe("Synthetic Cup");
    }
  });

  it("refuses images and colours the branding screen would refuse", async () => {
    const { bundle } = await branded();
    const laptop = await openDevice();
    const svg = Buffer.from("<svg><script/></svg>").toString("base64");
    const branding = bundle.branding!;
    for (const bad of [
      { ...branding, logo: { mime: "image/png", dataBase64: svg } },
      { ...branding, logo: { ...branding.logo!, mime: "image/webp" } },
      { ...branding, accent_colour: branding.primary_colour },
      { ...branding, sponsors: [branding.sponsors[0]!, branding.sponsors[0]!] },
    ]) {
      const res = await importBundle(laptop, { ...bundle, branding: bad }, "?dry_run=true");
      expect(res.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("invalid_bundle");
    }
  });
});

describe("setup bundle", () => {
  it("exports a meeting without tokens, sessions, keys or the audit log", async () => {
    const cloud = await openDevice();
    const meeting = seedMeeting(cloud.db);
    await officialCookie(cloud, meeting.id, ["race_secretary"]);

    const res = await cloud.app.inject({
      method: "GET",
      url: `/api/v1/meetings/${meeting.id}/setup-bundle`,
      headers: { cookie: adminCookie(cloud) },
    });
    expect(res.statusCode).toBe(200);
    const bundle = SetupBundleSchema.parse(res.json());
    expect(bundle.entries).toHaveLength(2);
    expect(bundle.races).toHaveLength(1);
    expect(bundle.startListEntries).toHaveLength(2);
    expect(bundle.records).toHaveLength(1);
    expect(bundle.officials.length).toBeGreaterThan(0);

    const keys = Object.keys(bundle).join(",");
    expect(keys).not.toMatch(/token|session|audit|key|secret/i);
    const text = res.body;
    const tokenIds = cloud.db.prepare("SELECT id FROM QrToken").all() as { id: string }[];
    const sessionIds = cloud.db.prepare("SELECT id FROM Session").all() as { id: string }[];
    expect(tokenIds.length).toBeGreaterThan(0);
    for (const { id } of [...tokenIds, ...sessionIds]) {
      expect(text).not.toContain(id);
    }
    expect(text).not.toMatch(/BEGIN (PRIVATE|PUBLIC)|actor_role|idempotency/i);
  });

  it("round-trips: preview writes nothing, confirmed import applies and is audited", async () => {
    const cloud = await openDevice();
    const meeting = seedMeeting(cloud.db);
    const bundle = await exportBundle(cloud, meeting.id);

    const laptop = await openDevice();

    const preview = await importBundle(laptop, bundle, "?dry_run=true");
    expect(preview.statusCode).toBe(200);
    const previewBody = SetupBundleImportResponseSchema.parse(preview.json());
    expect(previewBody).toMatchObject({ dryRun: true, applied: false, meetingExists: false });
    expect(previewBody.changes.entries).toMatchObject({ added: 2, changed: 0, removed: 0 });
    expect(previewBody.changes.races.added).toBe(1);
    expect(previewBody.changes.startListEntries.added).toBe(2);
    expect(laptop.db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 0 });
    expect(listAuditEntries(laptop.db, {}).entries).toHaveLength(0);

    // Omitting dry_run is also a preview: never apply by accident.
    const noFlag = await importBundle(laptop, bundle, "");
    expect(SetupBundleImportResponseSchema.parse(noFlag.json()).applied).toBe(false);
    expect(laptop.db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 0 });

    const applied = await importBundle(laptop, bundle, "?dry_run=false");
    expect(applied.statusCode).toBe(200);
    expect(SetupBundleImportResponseSchema.parse(applied.json())).toMatchObject({
      applied: true,
      dryRun: false,
    });

    const after = await exportBundle(laptop, meeting.id);
    expect(sections(after)).toEqual(sections(bundle));
    // Nothing secret travelled: the laptop has no tokens or sessions from the cloud.
    expect(laptop.db.prepare("SELECT COUNT(*) AS n FROM QrToken").get()).toEqual({ n: 0 });

    const audit = listAuditEntries(laptop.db, {}).entries.map((e) => e.action);
    expect(audit).toContain("setup_bundle.import");
    expect(audit).toContain("setup_bundle.export");
    expect(listAuditEntries(cloud.db, {}).entries.map((e) => e.action)).toContain(
      "setup_bundle.export",
    );

    // A second preview of the same bundle shows nothing to change.
    const again = SetupBundleImportResponseSchema.parse(
      (await importBundle(laptop, bundle, "?dry_run=true")).json(),
    );
    expect(again.meetingExists).toBe(true);
    for (const c of Object.values(again.changes)) {
      expect(c.added + c.changed + c.removed).toBe(0);
    }
  });

  it("shows what changed when a newer bundle is imported", async () => {
    const cloud = await openDevice();
    const meeting = seedMeeting(cloud.db);
    const laptop = await openDevice();
    await importBundle(laptop, await exportBundle(cloud, meeting.id), "?dry_run=false");

    cloud.db.prepare("UPDATE Entry SET province_or_club = 'GP' WHERE id = 'entry-1'").run();
    cloud.db.prepare("DELETE FROM StartListEntry WHERE id = 'sl-2'").run();
    const newer = await exportBundle(cloud, meeting.id);

    const preview = SetupBundleImportResponseSchema.parse(
      (await importBundle(laptop, newer, "?dry_run=true")).json(),
    );
    expect(preview.changes.entries).toMatchObject({ changed: 1, unchanged: 1 });
    expect(preview.changes.startListEntries).toMatchObject({ removed: 1, unchanged: 1 });

    await importBundle(laptop, newer, "?dry_run=false");
    expect(sections(await exportBundle(laptop, meeting.id))).toEqual(sections(newer));
  });

  it("refuses import once a race has gone past start_list", async () => {
    const cloud = await openDevice();
    const meeting = seedMeeting(cloud.db);
    const bundle = await exportBundle(cloud, meeting.id);
    const laptop = await openDevice();
    await importBundle(laptop, bundle, "?dry_run=false");

    laptop.db.prepare("UPDATE Race SET status = 'racing' WHERE id = 'race-1'").run();
    for (const query of ["?dry_run=true", "?dry_run=false"]) {
      const res = await importBundle(laptop, bundle, query);
      expect(res.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe(
        "import_refused_race_started",
      );
    }

    // A bundle that itself carries a started race is refused on a fresh device too.
    cloud.db.prepare("UPDATE Race SET status = 'provisional' WHERE id = 'race-1'").run();
    const started = await exportBundle(cloud, meeting.id);
    const fresh = await openDevice();
    const res = await importBundle(fresh, started, "?dry_run=false");
    expect(res.statusCode).toBe(409);
    expect(fresh.db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 0 });
  });

  it("follows the Manual refresh permission row", async () => {
    const cloud = await openDevice();
    const meeting = seedMeeting(cloud.db);
    const url = `/api/v1/meetings/${meeting.id}/setup-bundle`;

    const anon = await cloud.app.inject({ method: "GET", url });
    expect(anon.statusCode).toBe(401);

    const judge = await officialCookie(cloud, meeting.id, ["judge"]);
    const denied = await cloud.app.inject({ method: "GET", url, headers: { cookie: judge } });
    expect(denied.statusCode).toBe(403);

    const secretary = await officialCookie(cloud, meeting.id, ["race_secretary"]);
    const ok = await cloud.app.inject({ method: "GET", url, headers: { cookie: secretary } });
    expect(ok.statusCode).toBe(200);
    const bundle = SetupBundleSchema.parse(ok.json());

    expect((await importBundle(cloud, bundle, "?dry_run=true", judge)).statusCode).toBe(403);
    expect((await importBundle(cloud, bundle, "?dry_run=true", secretary)).statusCode).toBe(200);

    // Officials are scoped to their own meeting.
    const other = createMeeting(cloud.db, {
      name: "Other Meeting",
      ...meetingDatesFromNow(),
      venue: "Synthetic Velodrome",
      trackLengthM: 250,
      level: "national",
    });
    const otherSecretary = await officialCookie(cloud, other.id, ["race_secretary"]);
    expect((await importBundle(cloud, bundle, "?dry_run=true", otherSecretary)).statusCode).toBe(
      403,
    );
  });

  it("rejects malformed and inconsistent bundles with structured 400s", async () => {
    const cloud = await openDevice();
    const meeting = seedMeeting(cloud.db);
    const bundle = await exportBundle(cloud, meeting.id);
    const laptop = await openDevice();

    const malformed = await importBundle(laptop, { formatVersion: 1 }, "?dry_run=true");
    expect(malformed.statusCode).toBe(400);
    ApiErrorResponseSchema.parse(malformed.json());

    const badQuery = await importBundle(laptop, bundle, "?dry_run=maybe");
    expect(badQuery.statusCode).toBe(400);

    const dangling = { ...bundle, riders: [] };
    const res = await importBundle(laptop, dangling, "?dry_run=false");
    expect(res.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("invalid_bundle");
    expect(laptop.db.prepare("SELECT COUNT(*) AS n FROM Meeting").get()).toEqual({ n: 0 });
  });
});
