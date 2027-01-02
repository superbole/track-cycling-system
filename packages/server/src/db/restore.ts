import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { writeAuditEntry } from "../audit/write.js";
import { replaceQrSigningKey } from "../auth/keys.js";
import { replaceSessionSecret } from "./secrets.js";
import { createBackup } from "./backup.js";
import { MANIFEST_FILENAME, type BackupManifest } from "./backup.js";
import type { DataPaths } from "./paths.js";
import { DB_FILENAME, QR_SIGNING_KEY_FILENAME, SESSION_SECRET_FILENAME } from "./paths.js";
import { openDatabase, tryOpenExistingDatabase, type SqliteDatabase } from "./open.js";
import { assertNotFromNewerVersion } from "./migrate.js";
import { utcNowIso, utcTimestampForFilename } from "./time.js";

export type RevokedTokenRow = {
  id: string;
  revoked_at: string;
  revoked_by: string | null;
  replaced_by: string | null;
};

export type ActiveTokenSummary = {
  id: string;
  official_id: string;
  meeting_id: string;
  issued_at: string;
  expires_at: string;
  person_name: string | null;
  roles: string[];
};

export type RestoreResult = {
  bundlePath: string;
  preRestoreBackupPath: string | undefined;
  carriedRevocations: number;
  activeTokens: ActiveTokenSummary[];
  /** Always true: the admin must check the active-token list after every restore. */
  needsTokenReview: boolean;
  damagedDatabasePath: string | undefined;
  /** True when the QR signing key and session secret were replaced (lost or stolen laptop). */
  newKey: boolean;
};

export type RestoreOptions = {
  paths: DataPaths;
  bundlePath: string;
  /** Open handle to the live database. Closed by restore before the swap. */
  db?: SqliteDatabase;
  now?: Date;
  /**
   * Replace the QR signing key and session secret after restoring, so every old
   * QR code and session stops working (SPEC.md 2.4, lost or stolen laptop).
   * Only for a stopped server; the normal restore keeps the bundle keys.
   */
  newKey?: boolean;
};

function readManifest(bundlePath: string): BackupManifest {
  const manifestPath = path.join(bundlePath, MANIFEST_FILENAME);
  if (!existsSync(manifestPath)) {
    throw new Error(`Backup bundle is missing ${MANIFEST_FILENAME}: ${bundlePath}`);
  }
  return JSON.parse(readFileSync(manifestPath, "utf8")) as BackupManifest;
}

function assertBundle(bundlePath: string): BackupManifest {
  if (!existsSync(bundlePath)) {
    throw new Error(`Backup bundle not found: ${bundlePath}`);
  }
  const manifest = readManifest(bundlePath);
  const dbFile = path.join(bundlePath, manifest.dbFilename || DB_FILENAME);
  if (!existsSync(dbFile)) {
    throw new Error(`Backup bundle is missing database file: ${dbFile}`);
  }
  return manifest;
}

function tableExists(db: SqliteDatabase, name: string): boolean {
  const row = db
    .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(name) as { ok: number } | undefined;
  return Boolean(row);
}

function collectRevocations(db: SqliteDatabase): RevokedTokenRow[] {
  if (!tableExists(db, "QrToken")) {
    return [];
  }
  return db
    .prepare(
      `SELECT id, revoked_at, revoked_by, replaced_by
       FROM QrToken
       WHERE revoked_at IS NOT NULL`,
    )
    .all() as RevokedTokenRow[];
}

function listActiveTokens(db: SqliteDatabase): ActiveTokenSummary[] {
  if (!tableExists(db, "QrToken")) {
    return [];
  }

  const rows = db
    .prepare(
      `SELECT t.id, t.official_id, t.meeting_id, t.issued_at, t.expires_at, o.person_name
       FROM QrToken t
       LEFT JOIN Official o ON o.id = t.official_id
       WHERE t.revoked_at IS NULL
       ORDER BY t.issued_at ASC`,
    )
    .all() as Array<{
    id: string;
    official_id: string;
    meeting_id: string;
    issued_at: string;
    expires_at: string;
    person_name: string | null;
  }>;

  const roleStmt = tableExists(db, "OfficialAssignment")
    ? db.prepare(`SELECT role FROM OfficialAssignment WHERE official_id = ? ORDER BY role ASC`)
    : undefined;

  return rows.map((row) => ({
    ...row,
    roles: roleStmt
      ? (roleStmt.all(row.official_id) as Array<{ role: string }>).map((entry) => entry.role)
      : [],
  }));
}

function applyRevocations(db: SqliteDatabase, revocations: RevokedTokenRow[]): number {
  if (revocations.length === 0 || !tableExists(db, "QrToken")) {
    return 0;
  }

  const select = db.prepare(`SELECT id, revoked_at FROM QrToken WHERE id = ?`);
  const update = db.prepare(
    `UPDATE QrToken
     SET revoked_at = ?, revoked_by = ?, replaced_by = ?, updated_at = ?
     WHERE id = ? AND revoked_at IS NULL`,
  );

  let carried = 0;
  const now = utcNowIso();
  const apply = db.transaction(() => {
    for (const row of revocations) {
      const existing = select.get(row.id) as { id: string; revoked_at: string | null } | undefined;
      if (!existing) {
        continue;
      }
      if (existing.revoked_at !== null) {
        continue;
      }
      const result = update.run(row.revoked_at, row.revoked_by, row.replaced_by, now, row.id);
      carried += result.changes;
    }
  });
  apply();
  return carried;
}

function endAllSessions(db: SqliteDatabase, at: string): void {
  if (!tableExists(db, "Session")) {
    return;
  }
  db.prepare(`UPDATE Session SET ended_at = ? WHERE ended_at IS NULL`).run(at);
}

function writeAuditRestore(
  db: SqliteDatabase,
  details: {
    bundlePath: string;
    carriedRevocations: number;
    needsTokenReview: boolean;
    newKey: boolean;
  },
  at: string,
): void {
  if (!tableExists(db, "AuditLog")) {
    return;
  }
  writeAuditEntry(db, {
    at,
    actor: { role: "system_admin" },
    action: "backup.restore",
    entity: "database",
    entityId: "tcs.sqlite",
    after: details,
  });
}

function restoreKeyFile(
  bundlePath: string,
  filename: string,
  destinationPath: string,
  included: boolean,
): void {
  const source = path.join(bundlePath, filename);
  if (!included || !existsSync(source)) {
    return;
  }
  mkdirSync(path.dirname(destinationPath), { recursive: true, mode: 0o700 });
  writeFileSync(destinationPath, readFileSync(source), { mode: 0o600 });
}

function keepDamagedDatabase(paths: DataPaths, stamp: string): string | undefined {
  if (!existsSync(paths.dbPath)) {
    return undefined;
  }
  const dest = `${paths.dbPath}.damaged-${stamp}`;
  renameSync(paths.dbPath, dest);
  for (const sidecar of [`${paths.dbPath}-wal`, `${paths.dbPath}-shm`]) {
    if (existsSync(sidecar)) {
      renameSync(sidecar, `${sidecar}.damaged-${stamp}`);
    }
  }
  return dest;
}

function assertStagedDatabase(stagedDb: string): void {
  const staged = tryOpenExistingDatabase(stagedDb);
  if (!staged) {
    throw new Error("Backup database failed integrity_check; current database left unchanged");
  }
  try {
    // Say so now, with the current database still in place, not at the next start.
    assertNotFromNewerVersion(staged);
    staged.pragma("wal_checkpoint(TRUNCATE)");
  } finally {
    staged.close();
  }
}

function snapshotKeyFile(sourcePath: string, snapshotPath: string): boolean {
  if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
    return false;
  }
  writeFileSync(snapshotPath, readFileSync(sourcePath), { mode: 0o600 });
  return true;
}

function restoreKeySnapshot(snapshotPath: string, destinationPath: string, hadFile: boolean): void {
  if (!hadFile) {
    rmSync(destinationPath, { force: true });
    return;
  }
  writeFileSync(destinationPath, readFileSync(snapshotPath), { mode: 0o600 });
}

function restorePreviousDatabase(
  paths: DataPaths,
  replacedDb: string,
  damagedDatabasePath: string | undefined,
): void {
  for (const sidecar of [`${paths.dbPath}-wal`, `${paths.dbPath}-shm`]) {
    if (existsSync(sidecar)) {
      rmSync(sidecar, { force: true });
    }
  }
  if (existsSync(paths.dbPath)) {
    rmSync(paths.dbPath, { force: true });
  }
  if (existsSync(replacedDb)) {
    renameSync(replacedDb, paths.dbPath);
    return;
  }
  if (damagedDatabasePath && existsSync(damagedDatabasePath)) {
    renameSync(damagedDatabasePath, paths.dbPath);
  }
}

/**
 * Restore a backup bundle (SPEC.md 2.4):
 * copy the bundle aside, check the staged database, pre-restore backup, swap,
 * carry known revocations, end sessions, audit. Roll back if a later step fails.
 */
export async function restoreFromBackup(options: RestoreOptions): Promise<RestoreResult> {
  const { paths, bundlePath } = options;
  const now = options.now ?? new Date();
  const at = utcNowIso(now);
  const stamp = utcTimestampForFilename(now);
  const manifest = assertBundle(bundlePath);

  const stagingDir = path.join(paths.dataDir, `.restore-staging-${stamp}`);
  mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
  const stagedBundle = path.join(stagingDir, "bundle");
  cpSync(bundlePath, stagedBundle, { recursive: true });

  const stagedDb = path.join(stagingDir, DB_FILENAME);
  const bundleDb = path.join(stagedBundle, manifest.dbFilename || DB_FILENAME);
  cpSync(bundleDb, stagedDb);
  try {
    assertStagedDatabase(stagedDb);
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }

  let liveDb = options.db;
  let previousReadable = false;
  let revocations: RevokedTokenRow[] = [];
  let damagedDatabasePath: string | undefined;

  if (liveDb) {
    try {
      revocations = collectRevocations(liveDb);
      previousReadable = true;
    } catch {
      previousReadable = false;
      revocations = [];
    }
  } else if (existsSync(paths.dbPath)) {
    liveDb = tryOpenExistingDatabase(paths.dbPath);
    if (liveDb) {
      try {
        revocations = collectRevocations(liveDb);
        previousReadable = true;
      } catch {
        previousReadable = false;
        revocations = [];
        liveDb.close();
        liveDb = undefined;
      }
    }
    if (!previousReadable) {
      damagedDatabasePath = keepDamagedDatabase(paths, stamp);
    }
  }

  let preRestoreBackupPath: string | undefined;
  if (previousReadable && liveDb) {
    const keepPaths = [bundlePath];
    if (paths.secondaryBackupDir) {
      keepPaths.push(path.join(paths.secondaryBackupDir, path.basename(bundlePath)));
    }
    const pre = await createBackup({
      paths,
      db: liveDb,
      now,
      keepPaths,
    });
    preRestoreBackupPath = pre.bundlePath;
  }

  if (liveDb) {
    liveDb.close();
  }

  const walPath = `${paths.dbPath}-wal`;
  const shmPath = `${paths.dbPath}-shm`;
  for (const sidecar of [walPath, shmPath]) {
    if (existsSync(sidecar)) {
      rmSync(sidecar, { force: true });
    }
  }

  const replacedDb = `${paths.dbPath}.replaced-${stamp}`;
  const qrSnapshot = path.join(stagingDir, QR_SIGNING_KEY_FILENAME);
  const sessionSnapshot = path.join(stagingDir, SESSION_SECRET_FILENAME);
  const hadQrKey = snapshotKeyFile(paths.qrSigningKeyPath, qrSnapshot);
  const hadSessionSecret = snapshotKeyFile(paths.sessionSecretPath, sessionSnapshot);

  if (existsSync(paths.dbPath)) {
    renameSync(paths.dbPath, replacedDb);
  }
  renameSync(stagedDb, paths.dbPath);

  try {
    restoreKeyFile(
      stagedBundle,
      QR_SIGNING_KEY_FILENAME,
      paths.qrSigningKeyPath,
      manifest.includesQrSigningKey,
    );
    restoreKeyFile(
      stagedBundle,
      SESSION_SECRET_FILENAME,
      paths.sessionSecretPath,
      manifest.includesSessionSecret,
    );
    const newKey = options.newKey === true;
    if (newKey) {
      replaceQrSigningKey(paths);
      replaceSessionSecret(paths);
    }

    const restored = openDatabase(paths.dbPath);
    try {
      const needsTokenReview = true;
      const carriedRevocations = previousReadable ? applyRevocations(restored, revocations) : 0;
      endAllSessions(restored, at);

      const activeTokens = listActiveTokens(restored);

      writeAuditRestore(
        restored,
        {
          bundlePath,
          carriedRevocations,
          needsTokenReview,
          newKey,
        },
        at,
      );

      rmSync(replacedDb, { force: true });
      return {
        bundlePath,
        preRestoreBackupPath,
        carriedRevocations,
        activeTokens,
        needsTokenReview,
        damagedDatabasePath,
        newKey,
      };
    } finally {
      restored.close();
    }
  } catch (error) {
    restorePreviousDatabase(paths, replacedDb, damagedDatabasePath);
    restoreKeySnapshot(qrSnapshot, paths.qrSigningKeyPath, hadQrKey);
    restoreKeySnapshot(sessionSnapshot, paths.sessionSecretPath, hadSessionSecret);
    throw error;
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}
