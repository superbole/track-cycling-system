import path from "node:path";

export const DB_FILENAME = "tcs.sqlite";
export const BACKUPS_DIRNAME = "backups";
export const QR_SIGNING_KEY_FILENAME = "qr_signing_key";
export const SESSION_SECRET_FILENAME = "session_secret";
export const DEFAULT_DATA_DIR = "/data";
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

function readMode(raw: string | undefined): "cloud" | "local" {
  return raw === "cloud" ? "cloud" : "local";
}

/** Resolve filesystem paths from environment variables (SPEC.md 2.3). */
export function resolveDataPaths(env: NodeJS.ProcessEnv = process.env): DataPaths {
  const dataDir = env.TCS_DATA_DIR?.trim() || DEFAULT_DATA_DIR;
  const secondary = env.TCS_BACKUP_DIR?.trim();

  return {
    dataDir,
    dbPath: path.join(dataDir, DB_FILENAME),
    backupsDir: path.join(dataDir, BACKUPS_DIRNAME),
    qrSigningKeyPath: path.join(dataDir, QR_SIGNING_KEY_FILENAME),
    sessionSecretPath: path.join(dataDir, SESSION_SECRET_FILENAME),
    secondaryBackupDir: secondary && secondary.length > 0 ? secondary : undefined,
    mode: readMode(env.TCS_MODE),
  };
}
