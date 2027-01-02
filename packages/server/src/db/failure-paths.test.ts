import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackupStatusTracker } from "./backup-status.js";
import {
  assertWalAndForeignKeys,
  createBackup,
  initDatabase,
  loadMigrationFiles,
  openDatabase,
  pruneBackups,
  readRestoreOutcome,
  readRestoreRequest,
  requestOrRestore,
  resolveDataPaths,
  restoreFromBackup,
  restoreRequestPath,
  startMeetingBackupScheduler,
  tryOpenExistingDatabase,
  MANIFEST_FILENAME,
  type DataPaths,
} from "./index.js";
import { restoreResultPath } from "./restore-request.js";
import { utcNowIso, utcTimestampForFilename } from "./time.js";

let root: string;
let paths: DataPaths;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "tcs-db-fail-"));
  paths = resolveDataPaths({ TCS_DATA_DIR: path.join(root, "data"), TCS_MODE: "local" });
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function addMeeting(db: Database.Database, name: string) {
  const now = utcNowIso();
  const today = now.slice(0, 10);
  db.prepare(
    `INSERT INTO Meeting (id, name, start_date, end_date, venue, track_length_m, level, province,
       published_at, closed_at, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'V', 250, 'national', NULL, NULL, NULL, 0, ?, ?)`,
  ).run("11111111-1111-4111-8111-111111111111", name, today, today, now, now);
}

/** A bundle as an older version or a half-finished copy could leave it. */
function bundle(name: string, options: { manifest?: object; tables?: string } = {}): string {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  if (options.manifest) {
    writeFileSync(path.join(dir, MANIFEST_FILENAME), JSON.stringify(options.manifest));
  }
  if (options.tables !== undefined) {
    const db = new Database(path.join(dir, "tcs.sqlite"));
    db.exec(options.tables);
    db.close();
  }
  return dir;
}

const noKeys = { createdAt: "x", includesQrSigningKey: false, includesSessionSecret: false };

describe("opening a database", () => {
  it("treats a missing or damaged file as unavailable", () => {
    expect(tryOpenExistingDatabase(path.join(root, "none.sqlite"))).toBeUndefined();
    const file = path.join(root, "broken.sqlite");
    const db = openDatabase(file);
    db.exec(`CREATE TABLE T (v TEXT); CREATE INDEX T_v ON T (v);`);
    const insert = db.prepare(`INSERT INTO T VALUES (?)`);
    for (let i = 0; i < 500; i += 1) insert.run(`value ${i} ${"x".repeat(50)}`);
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.close();
    // Still a database by its header, but with pages wiped out in the middle.
    const bytes = readFileSync(file);
    bytes.fill(0, 4096 * 3, 4096 * 6);
    writeFileSync(file, bytes);
    expect(tryOpenExistingDatabase(file)).toBeUndefined();
  });

  it("refuses to run without WAL or foreign keys", () => {
    const memory = new Database(":memory:");
    expect(() => assertWalAndForeignKeys(memory)).toThrow(/WAL/);
    memory.close();
    const db = openDatabase(path.join(root, "fk.sqlite"));
    db.pragma("foreign_keys = OFF");
    expect(() => assertWalAndForeignKeys(db)).toThrow(/foreign_keys/);
    db.close();
  });
});

describe("migration files", () => {
  it("skips other files and refuses version 0 or a reused number", () => {
    const dir = path.join(root, "migrations");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "README.md"), "notes");
    writeFileSync(path.join(dir, "001_one.sql"), "SELECT 1;");
    expect(loadMigrationFiles(dir).map((m) => m.name)).toEqual(["one"]);
    writeFileSync(path.join(dir, "1_again.sql"), "SELECT 1;");
    expect(() => loadMigrationFiles(dir)).toThrow(/Duplicate migration version 1/);
    rmSync(path.join(dir, "1_again.sql"));
    writeFileSync(path.join(dir, "000_zero.sql"), "SELECT 1;");
    expect(() => loadMigrationFiles(dir)).toThrow(/Invalid migration version/);
  });
});

describe("backups when something is missing", () => {
  it("backs up a stopped server's database without key files", async () => {
    const { db } = await initDatabase({ paths });
    addMeeting(db, "Stopped");
    db.close();
    rmSync(paths.qrSigningKeyPath);
    rmSync(paths.sessionSecretPath);
    const result = await createBackup({ paths: { ...paths, mode: "cloud" } as DataPaths });
    expect(result.manifest).toMatchObject({
      includesQrSigningKey: false,
      includesSessionSecret: false,
    });
    expect(result.secondaryWarning).toBeUndefined();
  });

  it("keeps the main backup when the copy to the second disk fails, and reports it", async () => {
    const second = path.join(root, "usb");
    mkdirSync(second);
    const withUsb = { ...paths, secondaryBackupDir: second };
    const { db } = await initDatabase({ paths: withUsb });
    const now = new Date();
    writeFileSync(path.join(second, utcTimestampForFilename(now)), "a file in the way");
    const result = await createBackup({ paths: withUsb, db, now });
    db.close();
    expect(existsSync(path.join(result.bundlePath, MANIFEST_FILENAME))).toBe(true);
    expect(result.secondaryPath).toBeUndefined();
    expect(result.secondaryWarningCode).toBe("secondary_copy_failed");

    const tracker = createBackupStatusTracker(withUsb);
    tracker.recordBackup(result);
    expect(tracker.get().warnings.map((w) => w.code)).toEqual(["secondary_copy_failed"]);
    tracker.recordFailure("disk full");
    expect(tracker.get().warnings[0]?.message).toContain("disk full");
  });

  it("prunes only real bundles, and never the ones to keep", () => {
    pruneBackups(path.join(root, "nowhere"), 1);
    const dir = path.join(root, "backups");
    for (const name of ["a", "b", "c"]) bundle(`backups/${name}`, { manifest: noKeys });
    mkdirSync(path.join(dir, "not-a-bundle"));
    pruneBackups(dir, 1, [path.join(dir, "a")]);
    expect(["a", "b", "c", "not-a-bundle"].filter((n) => existsSync(path.join(dir, n)))).toEqual([
      "a",
      "not-a-bundle",
    ]);
  });

  it("backs up on a timer only while a meeting is open, and survives errors", async () => {
    const { db } = await initDatabase({ paths });
    const onBackup = vi.fn();
    const onError = vi.fn();
    let broken = false;
    const scheduler = startMeetingBackupScheduler({
      paths,
      getDb: () => {
        if (broken) throw new Error("database is swapped out");
        return db;
      },
      intervalMs: 20,
      onBackup,
      onError,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(onBackup).not.toHaveBeenCalled();
      addMeeting(db, "Open");
      await vi.waitFor(() => expect(onBackup).toHaveBeenCalled());
      broken = true;
      await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    } finally {
      scheduler.stop();
      // Let a backup that is still being written finish before the folder goes.
      await new Promise((resolve) => setTimeout(resolve, 100));
      db.close();
    }
  });
});

describe("restoring bundles that are incomplete or old", () => {
  it("names what is missing and changes nothing", async () => {
    await expect(restoreFromBackup({ paths, bundlePath: path.join(root, "no") })).rejects.toThrow(
      /not found/,
    );
    await expect(restoreFromBackup({ paths, bundlePath: bundle("bare") })).rejects.toThrow(
      /missing manifest/,
    );
    await expect(
      restoreFromBackup({ paths, bundlePath: bundle("no-db", { manifest: noKeys }) }),
    ).rejects.toThrow(/missing database file/);
    expect(existsSync(paths.dbPath)).toBe(false);
  });

  it("restores a database from before tokens, sessions and the audit log existed", async () => {
    const old = bundle("old", {
      manifest: { ...noKeys, includesQrSigningKey: true },
      tables: `CREATE TABLE Meeting (name TEXT); INSERT INTO Meeting VALUES ('Old');`,
    });
    const { db } = await initDatabase({ paths });
    db.close();
    const key = readFileSync(paths.qrSigningKeyPath, "utf8");
    const result = await restoreFromBackup({ paths, bundlePath: old });
    expect(result).toMatchObject({ carriedRevocations: 0, activeTokens: [] });
    // The manifest promised a key the bundle does not hold: the current one stays.
    expect(readFileSync(paths.qrSigningKeyPath, "utf8")).toBe(key);

    // And the other way round: the current database is the old one.
    const again = await restoreFromBackup({ paths, bundlePath: result.preRestoreBackupPath! });
    expect(again.carriedRevocations).toBe(0);
  });

  it("puts back an unreadable database and its missing keys when the restore fails", async () => {
    const good = bundle("good", {
      manifest: { ...noKeys, includesSessionSecret: true },
      tables: `CREATE TABLE Meeting (name TEXT);`,
    });
    writeFileSync(path.join(good, "session_secret"), "secret");
    mkdirSync(paths.dataDir, { recursive: true });
    writeFileSync(paths.dbPath, "not a database");
    writeFileSync(`${paths.dbPath}-wal`, "wal");
    writeFileSync(`${paths.dbPath}-shm`, "shm");
    // A folder where the secret belongs makes the step after the swap fail.
    mkdirSync(paths.sessionSecretPath);
    writeFileSync(
      path.join(good, path.basename(paths.sessionSecretPath)),
      "restored session secret",
    );
    await expect(restoreFromBackup({ paths, bundlePath: good })).rejects.toThrow();
    expect(readFileSync(paths.dbPath, "utf8")).toBe("not a database");
    expect(existsSync(paths.qrSigningKeyPath)).toBe(false);
  });
});

describe("restore requests and results", () => {
  it("ignores requests without a bundle path and results that cannot be read", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mkdirSync(paths.dataDir, { recursive: true });
    writeFileSync(restoreRequestPath(paths), JSON.stringify({ bundlePath: "" }));
    expect(readRestoreRequest(paths)).toBeUndefined();
    expect(existsSync(restoreRequestPath(paths))).toBe(false);
    writeFileSync(restoreResultPath(paths), "{half");
    expect(readRestoreOutcome(paths)).toBeUndefined();
  });

  it("reports a failed restore from the command line", async () => {
    mkdirSync(paths.dataDir, { recursive: true });
    const outcome = await requestOrRestore(paths, path.join(root, "gone"));
    expect(outcome).toMatchObject({ status: "error", handledBy: "cli" });
    expect(readRestoreOutcome(paths)).toEqual(outcome);
  });
});
