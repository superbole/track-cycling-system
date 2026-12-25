import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createBackup,
  defaultMigrationsDir,
  initDatabase,
  migrate,
  migrateWithPreBackup,
  openDatabase,
  readForeignKeys,
  readJournalMode,
  resolveDataPaths,
  restoreFromBackup,
  writeSecretFile,
  type DataPaths,
  type SqliteDatabase,
} from "./index.js";

const V01_TABLES = [
  "Meeting",
  "Official",
  "OfficialAssignment",
  "QrToken",
  "Session",
  "IdempotencyKey",
  "AuditLog",
] as const;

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
  it("creates only the V0.1 tables from SPEC.md 3.2", async () => {
    const root = makeTempDir();
    const { db, migrateResult } = await initDatabase({
      paths: makePaths(root),
    });

    try {
      expect(migrateResult.applied.map((m) => m.filename)).toEqual(["001_v01_core.sql"]);
      expect(migrateResult.backedUp).toBe(false);

      const names = tableNames(db);
      expect(names).toHaveLength(V01_TABLES.length + 1);
      expect(names).toEqual(expect.arrayContaining([...V01_TABLES, "schema_migrations"]));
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

      const migrationSql = readFileSync(
        path.join(defaultMigrationsDir(), "001_v01_core.sql"),
        "utf8",
      );
      expect(migrationSql).not.toMatch(/^\s*(national_?id|id_number|sa_id|nric)\s+/im);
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
      expect(readFileSync(path.join(result.bundlePath!, "qr_signing_key"), "utf8")).toBe(
        "test-qr-signing-key",
      );
    } finally {
      db.close();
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

    expect(restoreResult.needsTokenReview).toBe(false);
    expect(restoreResult.carriedRevocations).toBe(1);
    expect(restoreResult.preRestoreBackupPath).toBeDefined();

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
});
