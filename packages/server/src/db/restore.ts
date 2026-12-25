import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createBackup } from "./backup.js";
import { MANIFEST_FILENAME, type BackupManifest } from "./backup.js";
import { stopServerIfRunning } from "./lock.js";
import type { DataPaths } from "./paths.js";
import { DB_FILENAME, QR_SIGNING_KEY_FILENAME, SESSION_SECRET_FILENAME } from "./paths.js";
import { openDatabase, tryOpenExistingDatabase, type SqliteDatabase } from "./open.js";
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
};

export type RestoreResult = {
  bundlePath: string;
  preRestoreBackupPath: string | undefined;
  carriedRevocations: number;
  activeTokens: ActiveTokenSummary[];
  /** True when the previous database was unavailable; admin must review active tokens. */
  needsTokenReview: boolean;
  damagedDatabasePath: string | undefined;
  serverStopped: boolean;
};

export type RestoreOptions = {
  paths: DataPaths;
  bundlePath: string;
  /** Open handle to the live database. Closed by restore before the swap. */
  db?: SqliteDatabase;
  now?: Date;
  /** Skip the lock/SIGTERM step (tests that already stopped the server). */
  skipServerStop?: boolean;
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

function listMeetingIds(db: SqliteDatabase): string[] {
  if (!tableExists(db, "Meeting")) {
    return [];
  }
  const rows = db.prepare(`SELECT id FROM Meeting`).all() as Array<{ id: string }>;
  return rows.map((row) => row.id);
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
  return db
    .prepare(
      `SELECT id, official_id, meeting_id, issued_at, expires_at
       FROM QrToken
       WHERE revoked_at IS NULL
       ORDER BY issued_at ASC`,
    )
    .all() as ActiveTokenSummary[];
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
  },
  at: string,
): void {
  if (!tableExists(db, "AuditLog")) {
    return;
  }
  db.prepare(
    `INSERT INTO AuditLog (
      at, meeting_id, race_id, actor_token_id, actor_role, actor_name,
      action, entity, entity_id, before, after, reason
    ) VALUES (?, NULL, NULL, NULL, 'system_admin', NULL, ?, ?, ?, NULL, ?, NULL)`,
  ).run(at, "backup.restore", "database", "tcs.sqlite", JSON.stringify(details));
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

function previousHoldsRestoredMeetings(
  previousMeetingIds: string[],
  restoredMeetingIds: string[],
): boolean {
  if (restoredMeetingIds.length === 0) {
    return previousMeetingIds.length > 0;
  }
  return restoredMeetingIds.every((id) => previousMeetingIds.includes(id));
}

/**
 * Restore a backup bundle (SPEC.md 2.4):
 * stop writes, copy the bundle aside, pre-restore backup, swap database and keys,
 * carry revocations, end sessions, audit.
 */
export async function restoreFromBackup(options: RestoreOptions): Promise<RestoreResult> {
  const { paths, bundlePath } = options;
  const now = options.now ?? new Date();
  const at = utcNowIso(now);
  const stamp = utcTimestampForFilename(now);
  const manifest = assertBundle(bundlePath);

  const serverStop = options.skipServerStop ? "not_running" : await stopServerIfRunning(paths);
  const serverStopped = serverStop === "stopped";

  const stagingDir = path.join(paths.dataDir, `.restore-staging-${stamp}`);
  mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
  const stagedBundle = path.join(stagingDir, "bundle");
  cpSync(bundlePath, stagedBundle, { recursive: true });

  let liveDb = options.db;
  let previousReadable = false;
  let previousMeetingIds: string[] = [];
  let revocations: RevokedTokenRow[] = [];
  let damagedDatabasePath: string | undefined;

  if (liveDb) {
    try {
      previousMeetingIds = listMeetingIds(liveDb);
      revocations = collectRevocations(liveDb);
      previousReadable = true;
    } catch {
      previousReadable = false;
      previousMeetingIds = [];
      revocations = [];
    }
  } else if (existsSync(paths.dbPath)) {
    liveDb = tryOpenExistingDatabase(paths.dbPath);
    if (liveDb) {
      try {
        previousMeetingIds = listMeetingIds(liveDb);
        revocations = collectRevocations(liveDb);
        previousReadable = true;
      } catch {
        previousReadable = false;
        previousMeetingIds = [];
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
    const pre = await createBackup({
      paths,
      db: liveDb,
      now,
      keepPaths: [bundlePath],
    });
    preRestoreBackupPath = pre.bundlePath;
  }

  if (liveDb) {
    liveDb.close();
  }

  const stagedDb = path.join(stagingDir, DB_FILENAME);
  const bundleDb = path.join(stagedBundle, manifest.dbFilename || DB_FILENAME);
  cpSync(bundleDb, stagedDb);

  const walPath = `${paths.dbPath}-wal`;
  const shmPath = `${paths.dbPath}-shm`;
  for (const sidecar of [walPath, shmPath]) {
    if (existsSync(sidecar)) {
      rmSync(sidecar, { force: true });
    }
  }

  const replacedDb = path.join(stagingDir, "replaced.sqlite");
  if (existsSync(paths.dbPath)) {
    renameSync(paths.dbPath, replacedDb);
  }
  renameSync(stagedDb, paths.dbPath);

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

  const restored = openDatabase(paths.dbPath);
  try {
    const restoredMeetingIds = listMeetingIds(restored);
    const holdsMeetings =
      previousReadable && previousHoldsRestoredMeetings(previousMeetingIds, restoredMeetingIds);
    const needsTokenReview = !holdsMeetings;

    const carriedRevocations = holdsMeetings ? applyRevocations(restored, revocations) : 0;
    endAllSessions(restored, at);

    const activeTokens = listActiveTokens(restored);

    writeAuditRestore(
      restored,
      {
        bundlePath,
        carriedRevocations,
        needsTokenReview,
      },
      at,
    );

    return {
      bundlePath,
      preRestoreBackupPath,
      carriedRevocations,
      activeTokens,
      needsTokenReview,
      damagedDatabasePath,
      serverStopped,
    };
  } finally {
    restored.close();
    rmSync(stagingDir, { recursive: true, force: true });
  }
}
