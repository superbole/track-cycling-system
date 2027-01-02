import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeeting } from "../auth/index.js";
import {
  createBackup,
  defaultMigrationsDir,
  initDatabase,
  migrate,
  migrateWithPreBackup,
  openDatabase,
  readForeignKeys,
  readJournalMode,
  acquireServerLock,
  applyPendingRestore,
  applyRestoreRequestIfPresent,
  resolveDataPaths,
  restoreFromBackup,
  requestOrRestore,
  restoreRequestPath,
  writeRestoreRequest,
  writeSecretFile,
  type DataPaths,
  type SqliteDatabase,
} from "./index.js";
import { isRestoreInterrupted } from "./interrupted-restore.js";

const V01_TABLES = [
  "Meeting",
  "Official",
  "OfficialAssignment",
  "QrToken",
  "Session",
  "IdempotencyKey",
  "AuditLog",
] as const;

const V02_TABLES = [
  "Category",
  "Rider",
  "Entry",
  "Race",
  "StartListEntry",
  "Record",
  "MeetingCategoryRecordMapping",
  "RaceResult",
  "MeetingBranding",
  "MeetingSponsor",
  "SprintResult",
  "LapEvent",
  "FinalLapOrder",
  "SignOff",
] as const;

const V03_TABLES = ["FinishOrder", "WinnerTime", "DeviceProofNonce"] as const;

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tcs-db-"));
  tempDirs.push(dir);
  return dir;
}

function makePaths(root: string, secondary?: string): DataPaths {
  const env: NodeJS.ProcessEnv = {
    TCS_DATA_DIR: root,
    TCS_MODE: "local",
  };
  if (secondary) {
    env.TCS_BACKUP_DIR = secondary;
  }
  return resolveDataPaths(env);
}

function tableNames(db: SqliteDatabase): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    )
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function columnsOf(db: SqliteDatabase, table: string): string[] {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  return rows.map((row) => row.name);
}

function seedMeetingGraph(db: SqliteDatabase): {
  meetingId: string;
  officialId: string;
  activeTokenId: string;
  revokedTokenId: string;
} {
  const now = "2026-12-25T00:00:00.000Z";
  const meetingId = "11111111-1111-4111-8111-111111111111";
  const officialId = "22222222-2222-4222-8222-222222222222";
  const activeTokenId = "33333333-3333-4333-8333-333333333333";
  const revokedTokenId = "44444444-4444-4444-8444-444444444444";

  db.prepare(
    `INSERT INTO Meeting (
      id, name, start_date, end_date, venue, track_length_m, level, province,
      published_at, closed_at, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, ?, ?)`,
  ).run(
    meetingId,
    "Pilot Meeting",
    "2026-12-25",
    "2026-12-26",
    "Test Velodrome",
    250,
    "national",
    now,
    now,
  );

  db.prepare(
    `INSERT INTO Official (id, meeting_id, person_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(officialId, meetingId, "Synthetic Official", now, now);

  db.prepare(
    `INSERT INTO OfficialAssignment (id, official_id, role, note, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?)`,
  ).run("55555555-5555-4555-8555-555555555555", officialId, "judge", now, now);

  db.prepare(
    `INSERT INTO QrToken (
      id, official_id, meeting_id, issued_at, expires_at, revoked_at, revoked_by, replaced_by,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
  ).run(activeTokenId, officialId, meetingId, now, "2027-01-01T00:00:00.000Z", now, now);

  db.prepare(
    `INSERT INTO QrToken (
      id, official_id, meeting_id, issued_at, expires_at, revoked_at, revoked_by, replaced_by,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
  ).run(
    revokedTokenId,
    officialId,
    meetingId,
    now,
    "2027-01-01T00:00:00.000Z",
    "2026-12-25T01:00:00.000Z",
    "system_admin",
    now,
    now,
  );

  db.prepare(
    `INSERT INTO Session (
      id, token_id, device_label, created_at, last_seen_at, expires_at, ended_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    "66666666-6666-4666-8666-666666666666",
    activeTokenId,
    "Test Device",
    now,
    now,
    "2027-01-01T00:00:00.000Z",
  );

  return { meetingId, officialId, activeTokenId, revokedTokenId };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SQLite open and pragmas", () => {
  it("enables WAL mode and foreign keys", () => {
    const root = makeTempDir();
    const dbPath = path.join(root, "tcs.sqlite");
    const db = openDatabase(dbPath);
    try {
      expect(readJournalMode(db)).toBe("wal");
      expect(readForeignKeys(db)).toBe(1);
    } finally {
      db.close();
    }
  });
});

describe("migrations", () => {
  it("creates V0.1 and V0.2 tables from SPEC.md 3.2", async () => {
    const root = makeTempDir();
    const { db, migrateResult } = await initDatabase({
      paths: makePaths(root),
    });

    try {
      expect(migrateResult.applied.map((m) => m.filename)).toEqual([
        "001_v01_core.sql",
        "002_audit_append_only.sql",
        "003_session_demo_role.sql",
        "004_idempotency_created_at.sql",
        "005_v02_entries.sql",
        "006_v02_races.sql",
        "007_v02_records.sql",
        "008_meeting_records_locked.sql",
        "009_v02_start_list.sql",
        "010_meeting_start_list_sides.sql",
        "011_meeting_records_mapping_version.sql",
        "012_backfill_live_screen_official.sql",
        "013_v03_race_results.sql",
        "014_v03_points_race_entry.sql",
        "015_single_use_slot_codes.sql",
        "016_v03_finish_order.sql",
        "017_v03_sign_off.sql",
        "019_v03_rel_sequence.sql",
        "021_v03_wbc_sequence.sql",
        "022_v03_branding.sql",
        "023_v10_device_proof_nonce.sql",
      ]);
      expect(migrateResult.backedUp).toBe(false);

      const names = tableNames(db);
      expect(names).toHaveLength(V01_TABLES.length + V02_TABLES.length + V03_TABLES.length + 1);
      expect(names).toEqual(
        expect.arrayContaining([...V01_TABLES, ...V02_TABLES, ...V03_TABLES, "schema_migrations"]),
      );

      const idempotencyIndexes = db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'IdempotencyKey'`,
        )
        .all() as Array<{ name: string }>;
      expect(idempotencyIndexes.map((row) => row.name)).toContain("idx_idempotency_key_created_at");
    } finally {
      db.close();
    }
  });

  it("does not create a national ID column anywhere", async () => {
    const root = makeTempDir();
    const { db } = await initDatabase({ paths: makePaths(root) });

    try {
      const forbiddenColumn = /^(national_?id|id_number|sa_id|nric)$/i;
      for (const table of tableNames(db)) {
        for (const column of columnsOf(db, table)) {
          expect(column).not.toMatch(forbiddenColumn);
        }
      }

      for (const filename of ["001_v01_core.sql", "005_v02_entries.sql", "006_v02_races.sql"]) {
        const migrationSql = readFileSync(path.join(defaultMigrationsDir(), filename), "utf8");
        expect(migrationSql).not.toMatch(/^\s*(national_?id|id_number|sa_id|nric)\s+/im);
      }
    } finally {
      db.close();
    }
  });

  it("takes an automatic backup before applying pending migrations on upgrade", async () => {
    const root = makeTempDir();
    const secondary = makeTempDir();
    const paths = makePaths(root, secondary);
    const migrationsRoot = path.join(makeTempDir(), "migrations");
    mkdirSync(migrationsRoot);

    writeFileSync(
      path.join(migrationsRoot, "001_base.sql"),
      `CREATE TABLE Meeting (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        venue TEXT NOT NULL,
        track_length_m REAL NOT NULL,
        level TEXT NOT NULL,
        province TEXT,
        published_at TEXT,
        closed_at TEXT,
        version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
    );

    const first = await initDatabase({ paths, migrationsDir: migrationsRoot });
    first.db.close();

    writeFileSync(
      path.join(migrationsRoot, "002_extra.sql"),
      `CREATE TABLE UpgradeMarker (id TEXT PRIMARY KEY NOT NULL);`,
    );

    const db = openDatabase(paths.dbPath);
    try {
      const result = await migrateWithPreBackup(db, paths, migrationsRoot);
      expect(result.backedUp).toBe(true);
      expect(result.applied.map((m) => m.filename)).toEqual(["002_extra.sql"]);
      expect(tableNames(db)).toContain("UpgradeMarker");

      const bundles = readdirSync(paths.backupsDir);
      expect(bundles.length).toBeGreaterThanOrEqual(1);
      expect(readdirSync(secondary).length).toBeGreaterThanOrEqual(1);
    } finally {
      db.close();
    }
  });

  it("backfills live-screen officials on init without duplicate audit rows", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const first = await initDatabase({ paths });
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const start = new Date();
    start.setUTCDate(start.getUTCDate() + 60);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    const startDate = start.toISOString().slice(0, 10);
    const endDate = end.toISOString().slice(0, 10);
    const now = "2026-01-01T00:00:00.000Z";
    first.db
      .prepare(
        `INSERT INTO Meeting (
          id, name, start_date, end_date, venue, track_length_m, level, province,
          published_at, closed_at, start_list_use_rail_sides, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, 0, ?, ?)`,
      )
      .run(
        meetingId,
        "Legacy Meeting Without Live Screen",
        startDate,
        endDate,
        "Synthetic Velodrome",
        250,
        "national",
        now,
        now,
      );
    first.db.close();

    const reopened = await initDatabase({ paths });
    try {
      const live = reopened.db
        .prepare(
          `SELECT o.id AS id FROM Official o
           JOIN OfficialAssignment a ON a.official_id = o.id AND a.role = 'live_screen'
           WHERE o.meeting_id = ? AND o.person_name IS NULL`,
        )
        .get(meetingId) as { id: string } | undefined;
      expect(live?.id).toBeDefined();
      const auditCount = reopened.db
        .prepare(
          `SELECT COUNT(*) AS c FROM AuditLog WHERE meeting_id = ? AND action = 'official.create'`,
        )
        .get(meetingId) as { c: number };
      expect(auditCount.c).toBe(1);
    } finally {
      reopened.db.close();
    }

    const again = await initDatabase({ paths });
    try {
      const auditCount = again.db
        .prepare(
          `SELECT COUNT(*) AS c FROM AuditLog WHERE meeting_id = ? AND action = 'official.create'`,
        )
        .get(meetingId) as { c: number };
      expect(auditCount.c).toBe(1);
    } finally {
      again.db.close();
    }
  });

  it("refuses a database that a newer version has changed, and keeps it as it was", async () => {
    const paths = resolveDataPaths({ TCS_DATA_DIR: makeTempDir(), TCS_MODE: "local" });
    const first = await initDatabase({ paths, env: {} });
    first.db
      .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (9999, ?, ?)")
      .run("from_the_future", "2030-01-01T00:00:00.000Z");
    const bundle = await createBackup({ paths, db: first.db });
    first.db.close();

    await expect(initDatabase({ paths, env: {} })).rejects.toThrow(/newer version of the app/);

    // The same bundle is refused on another laptop, before its own database is replaced.
    const spare = resolveDataPaths({ TCS_DATA_DIR: makeTempDir(), TCS_MODE: "local" });
    (await initDatabase({ paths: spare, env: {} })).db.close();
    await expect(
      restoreFromBackup({ paths: spare, bundlePath: bundle.bundlePath }),
    ).rejects.toThrow(/newer version of the app/);
    (await initDatabase({ paths: spare, env: {} })).db.close();
  });

  it("is idempotent when migrations are already applied", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const first = await initDatabase({ paths });
    first.db.close();

    const db = openDatabase(paths.dbPath);
    try {
      const second = migrate(db);
      expect(second.applied).toEqual([]);
      expect(second.pendingBefore).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe("backup and restore", () => {
  it("writes a bundle with the database and keys, and copies to the second location", async () => {
    const root = makeTempDir();
    const secondary = makeTempDir();
    const paths = makePaths(root, secondary);
    const { db } = await initDatabase({ paths });

    writeSecretFile(paths.qrSigningKeyPath, "test-qr-signing-key");
    writeSecretFile(paths.sessionSecretPath, "test-session-secret");

    try {
      const result = await createBackup({ paths, db });
      expect(existsSync(path.join(result.bundlePath, "tcs.sqlite"))).toBe(true);
      expect(existsSync(path.join(result.bundlePath, "qr_signing_key"))).toBe(true);
      expect(existsSync(path.join(result.bundlePath, "session_secret"))).toBe(true);
      expect(existsSync(path.join(result.bundlePath, "manifest.json"))).toBe(true);
      expect(result.manifest.includesQrSigningKey).toBe(true);
      expect(result.manifest.includesSessionSecret).toBe(true);
      expect(result.secondaryPath).toBeDefined();
      expect(result.secondaryPath && existsSync(result.secondaryPath)).toBe(true);
      if (statSync(root).dev === statSync(secondary).dev) {
        expect(result.secondaryWarning).toMatch(/same disk/);
      }
      expect(readFileSync(path.join(result.bundlePath!, "qr_signing_key"), "utf8")).toBe(
        "test-qr-signing-key",
      );
    } finally {
      db.close();
    }
  });

  it("restore with newKey replaces the signing key and session secret and keeps data and revocations", async () => {
    const root = makeTempDir();
    const paths = makePaths(root, makeTempDir());
    const { db } = await initDatabase({ paths });
    writeSecretFile(paths.qrSigningKeyPath, "qr-key-bundle");
    writeSecretFile(paths.sessionSecretPath, "session-bundle");
    const ids = seedMeetingGraph(db);
    const bundle = await createBackup({ paths, db, now: new Date("2026-12-25T02:00:00.000Z") });
    db.close();

    const result = await restoreFromBackup({
      paths,
      bundlePath: bundle.bundlePath,
      now: new Date("2026-12-25T04:00:00.000Z"),
      newKey: true,
    });

    expect(result.newKey).toBe(true);
    const qr = readFileSync(paths.qrSigningKeyPath, "utf8");
    expect(qr).not.toBe("qr-key-bundle");
    expect(qr).toContain("BEGIN PRIVATE KEY");
    const secret = readFileSync(paths.sessionSecretPath, "utf8");
    expect(secret).not.toBe("session-bundle");
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    // The bundle itself is untouched.
    expect(readFileSync(path.join(bundle.bundlePath, "qr_signing_key"), "utf8")).toBe(
      "qr-key-bundle",
    );
    expect(statSync(paths.qrSigningKeyPath).mode & 0o777).toBe(0o600);
    expect(statSync(paths.sessionSecretPath).mode & 0o777).toBe(0o600);

    const restored = openDatabase(paths.dbPath);
    try {
      const revoked = restored
        .prepare(`SELECT revoked_at FROM QrToken WHERE id = ?`)
        .get(ids.revokedTokenId) as { revoked_at: string | null };
      expect(revoked.revoked_at).not.toBeNull();
      const meetings = restored.prepare(`SELECT COUNT(*) AS c FROM Meeting`).get() as {
        c: number;
      };
      expect(meetings.c).toBeGreaterThan(0);
      const audit = restored
        .prepare(`SELECT after FROM AuditLog WHERE action = 'backup.restore'`)
        .get() as { after: string };
      expect(JSON.parse(audit.after)).toMatchObject({ newKey: true });
    } finally {
      restored.close();
    }
  });

  it("a normal restore keeps the bundle signing key and session secret", async () => {
    const root = makeTempDir();
    const paths = makePaths(root, makeTempDir());
    const { db } = await initDatabase({ paths });
    writeSecretFile(paths.qrSigningKeyPath, "qr-key-bundle");
    writeSecretFile(paths.sessionSecretPath, "session-bundle");
    const bundle = await createBackup({ paths, db });
    db.close();

    const result = await restoreFromBackup({ paths, bundlePath: bundle.bundlePath });
    expect(result.newKey).toBe(false);
    expect(readFileSync(paths.qrSigningKeyPath, "utf8")).toBe("qr-key-bundle");
    expect(readFileSync(paths.sessionSecretPath, "utf8")).toBe("session-bundle");
  });

  it("requestOrRestore with newKey refuses while the server holds the data directory", async () => {
    const root = makeTempDir();
    const paths = makePaths(root, makeTempDir());
    const { db } = await initDatabase({ paths });
    writeSecretFile(paths.qrSigningKeyPath, "qr-key-bundle");
    writeSecretFile(paths.sessionSecretPath, "session-bundle");
    const bundle = await createBackup({ paths, db });
    db.close();

    const lock = acquireServerLock(paths);
    try {
      const outcome = await requestOrRestore(paths, bundle.bundlePath, 100, { newKey: true });
      expect(outcome.status).toBe("error");
      expect(existsSync(restoreRequestPath(paths))).toBe(false);
      expect(readFileSync(paths.qrSigningKeyPath, "utf8")).toBe("qr-key-bundle");
      expect(readFileSync(paths.sessionSecretPath, "utf8")).toBe("session-bundle");
    } finally {
      lock.release();
    }
  });

  it("warns when TCS_BACKUP_DIR is unset in local mode but still writes the primary backup", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });

    try {
      const result = await createBackup({ paths, db });
      expect(existsSync(result.bundlePath)).toBe(true);
      expect(result.secondaryPath).toBeUndefined();
      expect(result.secondaryWarning).toMatch(/TCS_BACKUP_DIR/);
    } finally {
      db.close();
    }
  });

  it("keeps revoked tokens revoked after restoring an older backup", async () => {
    const root = makeTempDir();
    const secondary = makeTempDir();
    const paths = makePaths(root, secondary);
    const { db } = await initDatabase({ paths });

    writeSecretFile(paths.qrSigningKeyPath, "qr-key-v1");
    writeSecretFile(paths.sessionSecretPath, "session-v1");

    const ids = seedMeetingGraph(db);

    // Older backup where the later-revoked token is still active.
    db.prepare(`UPDATE QrToken SET revoked_at = NULL, revoked_by = NULL WHERE id = ?`).run(
      ids.revokedTokenId,
    );
    const older = await createBackup({
      paths,
      db,
      now: new Date("2026-12-25T02:00:00.000Z"),
    });

    // Current state: token revoked again; also flip session and key material.
    db.prepare(`UPDATE QrToken SET revoked_at = ?, revoked_by = ? WHERE id = ?`).run(
      "2026-12-25T03:00:00.000Z",
      "system_admin",
      ids.revokedTokenId,
    );
    writeSecretFile(paths.qrSigningKeyPath, "qr-key-current");
    writeSecretFile(paths.sessionSecretPath, "session-current");

    db.close();

    const restoreResult = await restoreFromBackup({
      paths,
      bundlePath: older.bundlePath,
      now: new Date("2026-12-25T04:00:00.000Z"),
    });

    expect(restoreResult.needsTokenReview).toBe(true);
    expect(restoreResult.carriedRevocations).toBe(1);
    expect(restoreResult.preRestoreBackupPath).toBeDefined();
    expect(restoreResult.activeTokens).toEqual([
      expect.objectContaining({
        id: ids.activeTokenId,
        person_name: "Synthetic Official",
        roles: ["judge"],
      }),
    ]);

    const restored = openDatabase(paths.dbPath);
    try {
      const token = restored
        .prepare(`SELECT revoked_at, revoked_by FROM QrToken WHERE id = ?`)
        .get(ids.revokedTokenId) as { revoked_at: string | null; revoked_by: string | null };

      expect(token.revoked_at).toBe("2026-12-25T03:00:00.000Z");
      expect(token.revoked_by).toBe("system_admin");

      const openSessions = restored
        .prepare(`SELECT COUNT(*) AS count FROM Session WHERE ended_at IS NULL`)
        .get() as { count: number };
      expect(openSessions.count).toBe(0);

      const audit = restored
        .prepare(`SELECT action FROM AuditLog WHERE action = 'backup.restore'`)
        .get() as { action: string } | undefined;
      expect(audit?.action).toBe("backup.restore");
    } finally {
      restored.close();
    }

    expect(readFileSync(paths.qrSigningKeyPath, "utf8")).toBe("qr-key-v1");
    expect(readFileSync(paths.sessionSecretPath, "utf8")).toBe("session-v1");
  });

  it("lists active tokens when the previous database is unavailable", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    const ids = seedMeetingGraph(db);
    const bundle = await createBackup({ paths, db });
    db.close();

    rmSync(paths.dbPath, { force: true });
    rmSync(`${paths.dbPath}-wal`, { force: true });
    rmSync(`${paths.dbPath}-shm`, { force: true });

    const result = await restoreFromBackup({
      paths,
      bundlePath: bundle.bundlePath,
    });

    expect(result.needsTokenReview).toBe(true);
    expect(result.activeTokens.map((t) => t.id).sort()).toEqual([ids.activeTokenId].sort());
  });

  it("restores when the current database file is corrupt and keeps the damaged file", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    const ids = seedMeetingGraph(db);
    const bundle = await createBackup({ paths, db });
    db.close();

    writeFileSync(paths.dbPath, "this is not a sqlite database");
    rmSync(`${paths.dbPath}-wal`, { force: true });
    rmSync(`${paths.dbPath}-shm`, { force: true });

    const result = await restoreFromBackup({
      paths,
      bundlePath: bundle.bundlePath,
    });

    expect(result.needsTokenReview).toBe(true);
    expect(result.damagedDatabasePath).toBeDefined();
    expect(result.damagedDatabasePath && existsSync(result.damagedDatabasePath)).toBe(true);
    expect(readFileSync(result.damagedDatabasePath!, "utf8")).toBe("this is not a sqlite database");

    const restored = openDatabase(paths.dbPath);
    try {
      const meeting = restored.prepare(`SELECT id FROM Meeting WHERE id = ?`).get(ids.meetingId) as
        { id: string } | undefined;
      expect(meeting?.id).toBe(ids.meetingId);
    } finally {
      restored.close();
    }
  });

  it("asks for a token review when the spare laptop only has an empty migrated database", async () => {
    const sourceRoot = makeTempDir();
    const sourcePaths = makePaths(sourceRoot);
    const { db } = await initDatabase({ paths: sourcePaths });
    const ids = seedMeetingGraph(db);
    const bundle = await createBackup({ paths: sourcePaths, db });
    db.close();

    const spareRoot = makeTempDir();
    const sparePaths = makePaths(spareRoot);
    const spare = await initDatabase({ paths: sparePaths });
    spare.db.close();

    const spareBundleDir = path.join(spareRoot, "usb-bundle");
    mkdirSync(spareBundleDir);
    cpSync(bundle.bundlePath, spareBundleDir, { recursive: true });

    const result = await restoreFromBackup({
      paths: sparePaths,
      bundlePath: spareBundleDir,
    });

    expect(result.needsTokenReview).toBe(true);
    expect(result.activeTokens.map((t) => t.id)).toEqual([ids.activeTokenId]);
  });

  it("refuses a damaged backup bundle and leaves the current database unchanged", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);
    db.prepare(`UPDATE Meeting SET name = ?`).run("Current meeting");
    const bundle = await createBackup({ paths, db });
    db.close();

    const bundleDb = path.join(bundle.bundlePath, "tcs.sqlite");
    const original = readFileSync(bundleDb);
    writeFileSync(bundleDb, original.subarray(0, 128));

    await expect(
      restoreFromBackup({
        paths,
        bundlePath: bundle.bundlePath,
      }),
    ).rejects.toThrow(/integrity_check/);

    const current = openDatabase(paths.dbPath);
    try {
      const row = current.prepare(`SELECT name FROM Meeting LIMIT 1`).get() as { name: string };
      expect(row.name).toBe("Current meeting");
    } finally {
      current.close();
    }
  });

  it("rolls back the replaced database when a later restore step fails", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);
    db.prepare(`UPDATE Meeting SET name = ?`).run("Keep this meeting");
    writeSecretFile(paths.qrSigningKeyPath, "live-qr-key");
    writeSecretFile(paths.sessionSecretPath, "live-session");
    const bundle = await createBackup({ paths, db });
    db.prepare(`UPDATE Meeting SET name = ?`).run("After backup");
    db.close();

    rmSync(paths.sessionSecretPath, { force: true });
    mkdirSync(paths.sessionSecretPath);

    await expect(
      restoreFromBackup({
        paths,
        bundlePath: bundle.bundlePath,
      }),
    ).rejects.toThrow();

    const current = openDatabase(paths.dbPath);
    try {
      const row = current.prepare(`SELECT name FROM Meeting LIMIT 1`).get() as { name: string };
      expect(row.name).toBe("After backup");
    } finally {
      current.close();
    }
    expect(readFileSync(paths.qrSigningKeyPath, "utf8")).toBe("live-qr-key");
  });

  it("lists active tokens after restoring an older backup onto a spare that already holds the meeting", async () => {
    const raceRoot = makeTempDir();
    const racePaths = makePaths(raceRoot);
    const race = await initDatabase({ paths: racePaths });
    const ids = seedMeetingGraph(race.db);
    const practice = await createBackup({ paths: racePaths, db: race.db });
    race.db
      .prepare(`UPDATE QrToken SET revoked_at = ?, revoked_by = ? WHERE id = ?`)
      .run("2026-12-25T05:00:00.000Z", "system_admin", ids.activeTokenId);
    race.db.close();

    const spareRoot = makeTempDir();
    const sparePaths = makePaths(spareRoot);
    const spare = await initDatabase({ paths: sparePaths });
    spare.db.close();
    await restoreFromBackup({ paths: sparePaths, bundlePath: practice.bundlePath });

    const result = await restoreFromBackup({
      paths: sparePaths,
      bundlePath: practice.bundlePath,
    });

    expect(result.needsTokenReview).toBe(true);
    expect(result.activeTokens).toEqual([
      expect.objectContaining({
        id: ids.activeTokenId,
        person_name: "Synthetic Official",
        roles: ["judge"],
      }),
    ]);

    const restored = openDatabase(sparePaths.dbPath);
    try {
      const token = restored
        .prepare(`SELECT revoked_at FROM QrToken WHERE id = ?`)
        .get(ids.activeTokenId) as { revoked_at: string | null };
      expect(token.revoked_at).toBeNull();
    } finally {
      restored.close();
    }
  });

  it("lists active tokens after restoring the wrong backup first, then the right one", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    const now = "2026-12-25T00:00:00.000Z";
    db.prepare(
      `INSERT INTO Meeting (
        id, name, start_date, end_date, venue, track_length_m, level, province,
        published_at, closed_at, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, ?, ?)`,
    ).run(
      "11111111-1111-4111-8111-111111111111",
      "Pilot Meeting",
      "2026-12-25",
      "2026-12-26",
      "Test Velodrome",
      250,
      "national",
      now,
      now,
    );
    const wrong = await createBackup({
      paths,
      db,
      now: new Date("2026-12-25T01:00:00.000Z"),
    });
    db.prepare(`DELETE FROM Meeting`).run();
    const ids = seedMeetingGraph(db);
    db.prepare(`UPDATE QrToken SET revoked_at = NULL, revoked_by = NULL WHERE id = ?`).run(
      ids.revokedTokenId,
    );
    const right = await createBackup({
      paths,
      db,
      now: new Date("2026-12-25T02:00:00.000Z"),
    });
    db.prepare(`UPDATE QrToken SET revoked_at = ?, revoked_by = ? WHERE id = ?`).run(
      "2026-12-25T03:00:00.000Z",
      "system_admin",
      ids.activeTokenId,
    );
    db.close();

    const first = await restoreFromBackup({ paths, bundlePath: wrong.bundlePath });
    expect(first.needsTokenReview).toBe(true);
    expect(first.activeTokens).toEqual([]);

    const second = await restoreFromBackup({ paths, bundlePath: right.bundlePath });
    expect(second.needsTokenReview).toBe(true);
    expect(second.carriedRevocations).toBe(0);
    expect(second.activeTokens.map((token) => token.id).sort()).toEqual(
      [ids.activeTokenId, ids.revokedTokenId].sort(),
    );
    expect(second.activeTokens.every((token) => token.person_name === "Synthetic Official")).toBe(
      true,
    );
    expect(second.activeTokens.every((token) => token.roles.includes("judge"))).toBe(true);
  });

  it("sets aside an unreadable restore request and continues", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);
    db.close();

    writeFileSync(restoreRequestPath(paths), "");
    const pending = await applyPendingRestore(paths);
    expect(pending).toBeUndefined();
    expect(existsSync(restoreRequestPath(paths))).toBe(false);
    expect(readdirSync(root).some((name) => name.startsWith("restore.request.json.bad-"))).toBe(
      true,
    );

    const reopened = await initDatabase({ paths });
    try {
      const count = reopened.db.prepare(`SELECT COUNT(*) AS count FROM Meeting`).get() as {
        count: number;
      };
      expect(count.count).toBe(1);
    } finally {
      reopened.db.close();
    }
  });

  it("removes a timed-out restore request so a later resume cannot apply it", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);
    db.prepare(`UPDATE Meeting SET name = ?`).run("Snapshot");
    const bundle = await createBackup({ paths, db });
    db.prepare(`UPDATE Meeting SET name = ?`).run("Newer data");
    db.close();

    const lock = acquireServerLock(paths);
    try {
      const outcome = await requestOrRestore(paths, bundle.bundlePath, 200);
      expect(outcome.status).toBe("error");
      expect(existsSync(restoreRequestPath(paths))).toBe(false);
    } finally {
      lock.release();
    }

    const pending = await applyPendingRestore(paths);
    expect(pending).toBeUndefined();
    const current = openDatabase(paths.dbPath);
    try {
      const row = current.prepare(`SELECT name FROM Meeting LIMIT 1`).get() as { name: string };
      expect(row.name).toBe("Newer data");
    } finally {
      current.close();
    }
  });

  it("restores the oldest backup even when the pre-restore snapshot would prune it", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);

    const oldest = await createBackup({
      paths,
      db,
      retain: 2,
      now: new Date("2026-12-25T01:00:00.000Z"),
    });
    await createBackup({
      paths,
      db,
      retain: 2,
      now: new Date("2026-12-25T02:00:00.000Z"),
    });

    expect(existsSync(oldest.bundlePath)).toBe(true);
    db.close();

    const result = await restoreFromBackup({
      paths,
      bundlePath: oldest.bundlePath,
      now: new Date("2026-12-25T03:00:00.000Z"),
    });

    expect(result.preRestoreBackupPath).toBeDefined();
    const restored = openDatabase(paths.dbPath);
    try {
      const count = restored.prepare(`SELECT COUNT(*) AS count FROM Meeting`).get() as {
        count: number;
      };
      expect(count.count).toBe(1);
    } finally {
      restored.close();
    }
  });

  it("does not create a missing TCS_BACKUP_DIR and warns instead", async () => {
    const root = makeTempDir();
    const missing = path.join(makeTempDir(), "usb-unplugged");
    const paths = makePaths(root, missing);
    const { db } = await initDatabase({ paths });

    try {
      const result = await createBackup({ paths, db });
      expect(existsSync(result.bundlePath)).toBe(true);
      expect(existsSync(missing)).toBe(false);
      expect(result.secondaryPath).toBeUndefined();
      expect(result.secondaryWarning).toMatch(/missing/);
    } finally {
      db.close();
    }
  });

  it("does not signal an unrelated process from a leftover PID lock file", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);
    const bundle = await createBackup({ paths, db });
    db.close();

    const outsider = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    writeFileSync(path.join(root, "tcs.server.lock"), `${outsider.pid}\n`);

    try {
      const outcome = await requestOrRestore(paths, bundle.bundlePath);
      expect(outcome.status).toBe("ok");
      expect(outsider.exitCode).toBeNull();
      expect(outsider.killed).toBe(false);
    } finally {
      outsider.kill("SIGTERM");
    }
  });

  it("asks the running server to apply restore instead of stopping it", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);
    db.prepare(`UPDATE Meeting SET name = ?`).run("Before backup");
    const bundle = await createBackup({ paths, db });
    db.prepare(`UPDATE Meeting SET name = ?`).run("After backup");
    db.close();

    const lock = acquireServerLock(paths);
    try {
      const restorePromise = requestOrRestore(paths, bundle.bundlePath, 5_000);
      const started = Date.now();
      while (Date.now() - started < 2_000) {
        const outcome = await applyRestoreRequestIfPresent(paths);
        if (outcome) {
          break;
        }
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
      }
      const outcome = await restorePromise;
      expect(outcome.status).toBe("ok");
      if (outcome.status === "ok") {
        expect(outcome.handledBy).toBe("server");
      }

      const restored = openDatabase(paths.dbPath);
      try {
        const row = restored.prepare(`SELECT name FROM Meeting LIMIT 1`).get() as { name: string };
        expect(row.name).toBe("Before backup");
      } finally {
        restored.close();
      }
    } finally {
      lock.release();
    }
  });

  it("applies a leftover restore request on the next start", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);
    db.prepare(`UPDATE Meeting SET name = ?`).run("Snapshot");
    const bundle = await createBackup({ paths, db });
    db.prepare(`UPDATE Meeting SET name = ?`).run("Later");
    db.close();

    writeRestoreRequest(paths, bundle.bundlePath);
    const pending = await applyPendingRestore(paths);
    expect(pending?.status).toBe("ok");

    const restored = openDatabase(paths.dbPath);
    try {
      const row = restored.prepare(`SELECT name FROM Meeting LIMIT 1`).get() as { name: string };
      expect(row.name).toBe("Snapshot");
    } finally {
      restored.close();
    }
  });

  it("keeps a USB bundle when restoring the oldest copy from TCS_BACKUP_DIR", async () => {
    const root = makeTempDir();
    const secondary = makeTempDir();
    const paths = makePaths(root, secondary);
    const { db } = await initDatabase({ paths });
    seedMeetingGraph(db);

    const oldest = await createBackup({
      paths,
      db,
      retain: 2,
      now: new Date("2026-12-25T01:00:00.000Z"),
    });
    await createBackup({
      paths,
      db,
      retain: 2,
      now: new Date("2026-12-25T02:00:00.000Z"),
    });
    db.close();

    expect(oldest.secondaryPath).toBeDefined();
    const usbBundle = oldest.secondaryPath!;
    expect(existsSync(usbBundle)).toBe(true);

    await restoreFromBackup({
      paths,
      bundlePath: usbBundle,
      now: new Date("2026-12-25T03:00:00.000Z"),
    });

    expect(existsSync(usbBundle)).toBe(true);
  });

  it("uses TCS_SESSION_SECRET when set", async () => {
    const root = makeTempDir();
    const { db, paths } = await initDatabase({
      env: {
        TCS_DATA_DIR: root,
        TCS_MODE: "local",
        TCS_SESSION_SECRET: "from-env-secret",
      },
    });
    try {
      expect(readFileSync(paths.sessionSecretPath, "utf8")).toBe("from-env-secret");
      expect(paths.dataDir).toBe(path.resolve(root));
    } finally {
      db.close();
    }
  });

  it("resolves data paths through loadConfig", () => {
    const root = makeTempDir();
    const paths = resolveDataPaths({
      TCS_DATA_DIR: root,
      TCS_MODE: "cloud",
      TCS_BACKUP_DIR: "/mnt/usb",
    });
    expect(paths.dataDir).toBe(path.resolve(root));
    expect(paths.mode).toBe("cloud");
    expect(paths.secondaryBackupDir).toBe("/mnt/usb");
    expect(paths.dbPath).toBe(path.join(path.resolve(root), "tcs.sqlite"));
  });

  it("keeps the newest backup from before an update outside the rotation (#529)", async () => {
    const root = makeTempDir();
    const secondary = makeTempDir();
    const paths = makePaths(root, secondary);
    const { db } = await initDatabase({ paths });
    const start = Date.now();
    const backup = (minute: number, beforeUpdate = false) =>
      createBackup({
        paths,
        db,
        retain: 2,
        now: new Date(start + minute * 60_000),
        beforeUpdate,
      }).then((result) => path.basename(result.bundlePath));

    try {
      const first = await backup(0, true);
      await backup(1);
      const kept = [await backup(2), await backup(3)];
      for (const dir of [paths.backupsDir, secondary]) {
        expect(readdirSync(dir).sort()).toEqual([first, ...kept]);
      }
      // The next update replaces it; the old one then rotates like any other.
      const second = await backup(4, true);
      const last = [await backup(5), await backup(6)];
      for (const dir of [paths.backupsDir, secondary]) {
        expect(readdirSync(dir).sort()).toEqual([second, ...last]);
      }
    } finally {
      db.close();
    }
  });

  it("warns when an interrupted restore left an empty database (#106)", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const first = await initDatabase({ paths });
    expect(first.restoreWarning).toBeUndefined();
    createMeeting(first.db, {
      name: "Synthetic Meeting",
      startDate: "2001-01-01",
      endDate: "2001-01-01",
      venue: "Synthetic Velodrome",
      trackLengthM: 250,
      level: "national",
    });
    const before = await createBackup({ paths, db: first.db });
    first.db.close();

    // The power goes between the two renames in restore.
    const replaced = `${paths.dbPath}.replaced-${path.basename(before.bundlePath)}`;
    renameSync(paths.dbPath, replaced);

    // Also on a later start, when the empty database already exists.
    for (let start = 0; start < 2; start += 1) {
      const { db, restoreWarning } = await initDatabase({ paths });
      expect(isRestoreInterrupted(paths, db)).toBe(true);
      db.close();
      expect(restoreWarning).toContain(replaced);
      expect(restoreWarning).toContain(`npm run restore -- ${before.bundlePath}`);
    }

    await restoreFromBackup({ paths, bundlePath: before.bundlePath });
    const { db, restoreWarning } = await initDatabase({ paths });
    expect(restoreWarning).toBeUndefined();
    expect(isRestoreInterrupted(paths, db)).toBe(false);
    db.close();
  });

  it("prunes the second backup location to the same retention", async () => {
    const root = makeTempDir();
    const secondary = makeTempDir();
    const paths = makePaths(root, secondary);
    const { db } = await initDatabase({ paths });

    try {
      await createBackup({
        paths,
        db,
        retain: 2,
        now: new Date("2026-12-25T01:00:00.000Z"),
      });
      await createBackup({
        paths,
        db,
        retain: 2,
        now: new Date("2026-12-25T02:00:00.000Z"),
      });
      await createBackup({
        paths,
        db,
        retain: 2,
        now: new Date("2026-12-25T03:00:00.000Z"),
      });

      expect(readdirSync(paths.backupsDir)).toHaveLength(2);
      expect(readdirSync(secondary)).toHaveLength(2);
    } finally {
      db.close();
    }
  });
});
