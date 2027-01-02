import { createBackup } from "./backup.js";
import {
  defaultMigrationsDir,
  listPendingMigrations,
  migrate,
  readAppliedVersions,
  type MigrateResult,
} from "./migrate.js";
import { assertWalAndForeignKeys, openDatabase, type SqliteDatabase } from "./open.js";
import type { DataPaths } from "./paths.js";
import { resolveDataPaths } from "./paths.js";
import { backfillLiveScreenOfficials } from "../auth/meetings.js";
import { ensureQrSigningKey } from "../auth/keys.js";
import { interruptedRestoreWarning } from "./interrupted-restore.js";
import { ensureSessionSecret } from "./secrets.js";

export type InitDatabaseResult = {
  db: SqliteDatabase;
  paths: DataPaths;
  migrateResult: MigrateResult;
  secondaryBackupWarning: string | undefined;
  /** Set when an interrupted restore left an empty database. */
  restoreWarning: string | undefined;
};

export type InitDatabaseOptions = {
  env?: NodeJS.ProcessEnv;
  paths?: DataPaths;
  migrationsDir?: string;
};

/**
 * Open the database with WAL + foreign keys, run numbered migrations
 * (automatic backup first when upgrading), and ensure the session secret file.
 */
export async function initDatabase(options: InitDatabaseOptions = {}): Promise<InitDatabaseResult> {
  const paths = options.paths ?? resolveDataPaths(options.env ?? process.env);
  const migrationsDir = options.migrationsDir ?? defaultMigrationsDir();

  ensureSessionSecret(paths, options.env ?? process.env);
  ensureQrSigningKey(paths);

  const db = openDatabase(paths.dbPath);
  assertWalAndForeignKeys(db);

  const migrateResult = await migrateWithPreBackup(db, paths, migrationsDir);
  backfillLiveScreenOfficials(db);
  assertWalAndForeignKeys(db);

  return {
    db,
    paths,
    migrateResult: {
      applied: migrateResult.applied,
      pendingBefore: migrateResult.pendingBefore,
      backedUp: migrateResult.backedUp,
    },
    secondaryBackupWarning: migrateResult.backupWarning,
    restoreWarning: interruptedRestoreWarning(paths, db),
  };
}

export async function migrateWithPreBackup(
  db: SqliteDatabase,
  paths: DataPaths,
  migrationsDir: string = defaultMigrationsDir(),
): Promise<MigrateResult & { backupWarning?: string }> {
  const pending = listPendingMigrations(db, migrationsDir);
  const prior = readAppliedVersions(db);
  let backedUp = false;
  let backupWarning: string | undefined;

  if (pending.length > 0 && prior.size > 0) {
    const backup = await createBackup({ paths, db });
    backedUp = true;
    if (backup.secondaryWarning) {
      backupWarning = backup.secondaryWarning;
    }
  }

  const result = migrate(db, { migrationsDir });

  return {
    applied: result.applied,
    pendingBefore: result.pendingBefore,
    backedUp,
    ...(backupWarning !== undefined ? { backupWarning } : {}),
  };
}
