import path from "node:path";
import { DEFAULT_DATA_DIR, loadConfig } from "../config.js";

export { DEFAULT_DATA_DIR };

export const DB_FILENAME = "tcs.sqlite";
export const BACKUPS_DIRNAME = "backups";
export const QR_SIGNING_KEY_FILENAME = "qr_signing_key";
export const SESSION_SECRET_FILENAME = "session_secret";
export const BACKUP_RETENTION = 48;

export type DataPaths = {
  dataDir: string;
  dbPath: string;
  backupsDir: string;
  qrSigningKeyPath: string;
  sessionSecretPath: string;
  /** Second backup location (`TCS_BACKUP_DIR`). Undefined when unset. */
  secondaryBackupDir: string | undefined;
  mode: "cloud" | "local";
};

/** Resolve filesystem paths via `loadConfig` (SPEC.md 2.3). */
export function resolveDataPaths(env: NodeJS.ProcessEnv = process.env): DataPaths {
  const config = loadConfig(env);

  return {
    dataDir: config.dataDir,
    dbPath: path.join(config.dataDir, DB_FILENAME),
    backupsDir: path.join(config.dataDir, BACKUPS_DIRNAME),
    qrSigningKeyPath: path.join(config.dataDir, QR_SIGNING_KEY_FILENAME),
    sessionSecretPath: path.join(config.dataDir, SESSION_SECRET_FILENAME),
    secondaryBackupDir: config.backupDir,
    mode: config.mode,
  };
}
