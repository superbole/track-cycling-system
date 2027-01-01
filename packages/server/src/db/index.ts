export {
  createBackup,
  pruneBackups,
  startMeetingBackupScheduler,
  MANIFEST_FILENAME,
  type BackupManifest,
  type BackupResult,
  type CreateBackupOptions,
  type ActiveMeetingBackupScheduler,
} from "./backup.js";
export { initDatabase, migrateWithPreBackup, type InitDatabaseResult } from "./init.js";
export {
  acquireServerLock,
  isServerLockHeld,
  SERVER_LOCK_FILENAME,
  serverLockPath,
  type HeldServerLock,
} from "./lock.js";
export {
  applyPendingRestore,
  applyRestoreRequestIfPresent,
  readRestoreOutcome,
  readRestoreRequest,
  requestOrRestore,
  RESTORE_REQUEST_FILENAME,
  restoreRequestPath,
  writeRestoreRequest,
  type RestoreOutcome,
} from "./restore-request.js";
export {
  defaultMigrationsDir,
  listPendingMigrations,
  loadMigrationFiles,
  migrate,
  readAppliedVersions,
  type MigrateResult,
  type MigrationFile,
} from "./migrate.js";
export {
  assertWalAndForeignKeys,
  openDatabase,
  readForeignKeys,
  readJournalMode,
  tryOpenExistingDatabase,
  type SqliteDatabase,
} from "./open.js";
export {
  BACKUP_RETENTION,
  BACKUPS_DIRNAME,
  DB_FILENAME,
  DEFAULT_DATA_DIR,
  QR_SIGNING_KEY_FILENAME,
  SESSION_SECRET_FILENAME,
  resolveDataPaths,
  type DataPaths,
} from "./paths.js";
export {
  restoreFromBackup,
  type ActiveTokenSummary,
  type RestoreOptions,
  type RestoreResult,
  type RevokedTokenRow,
} from "./restore.js";
export { ensureSessionSecret, readOptionalSecretFile, writeSecretFile } from "./secrets.js";
export { wipeLaptop, type WipeOptions, type WipeResult } from "./wipe.js";
export { createBackupStatusTracker, type BackupStatusTracker } from "./backup-status.js";
