import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { DataPaths } from "./paths.js";
import {
  BACKUP_RETENTION,
  DB_FILENAME,
  QR_SIGNING_KEY_FILENAME,
  SESSION_SECRET_FILENAME,
} from "./paths.js";
import type { SqliteDatabase } from "./open.js";
import { openDatabase } from "./open.js";
import { readOptionalSecretFile } from "./secrets.js";
import { utcNowIso, utcTimestampForFilename } from "./time.js";

export const MANIFEST_FILENAME = "manifest.json";

export const SECONDARY_UNSET_WARNING =
  "TCS_BACKUP_DIR is unset; backups exist only on this device. Set it to a second disk (e.g. encrypted USB).";

export type BackupManifest = {
  createdAt: string;
  dbFilename: string;
  includesQrSigningKey: boolean;
  includesSessionSecret: boolean;
  /** Taken by `./tcs update`. The newest one is kept outside the rotation (#529). */
  beforeUpdate?: boolean;
};

/** Machine-readable reason behind a secondary (second-disk) backup warning. */
export type SecondaryBackupWarningCode =
  "secondary_unset" | "secondary_missing" | "secondary_copy_failed" | "secondary_same_disk";

export type BackupResult = {
  bundlePath: string;
  secondaryPath: string | undefined;
  secondaryWarning: string | undefined;
  secondaryWarningCode: SecondaryBackupWarningCode | undefined;
  manifest: BackupManifest;
};

export type CreateBackupOptions = {
  paths: DataPaths;
  /** Open database to snapshot. When omitted, the file at paths.dbPath is opened briefly. */
  db?: SqliteDatabase;
  /** Override retention count (default 48). */
  retain?: number;
  now?: Date;
  /** Bundle directories that prune must not delete (e.g. the bundle being restored). */
  keepPaths?: string[];
  /** Mark it as the backup to go back to after an update; replaces the earlier mark. */
  beforeUpdate?: boolean;
};

function listBundleDirs(backupsDir: string): string[] {
  if (!existsSync(backupsDir)) {
    return [];
  }
  return readdirSync(backupsDir)
    .map((name) => path.join(backupsDir, name))
    .filter((entry) => {
      try {
        return statSync(entry).isDirectory() && existsSync(path.join(entry, MANIFEST_FILENAME));
      } catch {
        return false;
      }
    })
    .sort();
}

function isBeforeUpdate(bundle: string): boolean {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(bundle, MANIFEST_FILENAME), "utf8"),
    ) as Partial<BackupManifest>;
    return manifest.beforeUpdate === true;
  } catch {
    return false;
  }
}

/**
 * Remove older backup bundles, keeping the newest `retain` ones. The newest backup taken before
 * an update does not count and is never removed, so `./tcs rollback --restore-data` can use it.
 * `keepPaths` are never deleted (used so restore cannot prune the bundle it needs).
 */
export function pruneBackups(
  backupsDir: string,
  retain: number = BACKUP_RETENTION,
  keepPaths: string[] = [],
): void {
  const keep = new Set(keepPaths.map((entry) => path.resolve(entry)));
  const all = listBundleDirs(backupsDir);
  const beforeUpdate = all.filter(isBeforeUpdate).at(-1);
  const bundles = all.filter((bundle) => bundle !== beforeUpdate);
  let excess = bundles.length - retain;
  if (excess <= 0) {
    return;
  }
  for (const bundle of bundles) {
    if (excess <= 0) {
      return;
    }
    if (keep.has(path.resolve(bundle))) {
      continue;
    }
    rmSync(bundle, { recursive: true, force: true });
    excess -= 1;
  }
}

async function snapshotDatabase(
  source: SqliteDatabase | string,
  destinationPath: string,
): Promise<void> {
  if (typeof source === "string") {
    const db = openDatabase(source);
    try {
      await db.backup(destinationPath);
    } finally {
      db.close();
    }
    return;
  }

  await source.backup(destinationPath);
}

function copyKeyIfPresent(sourcePath: string, destinationPath: string): boolean {
  const contents = readOptionalSecretFile(sourcePath);
  if (!contents) {
    return false;
  }
  writeFileSync(destinationPath, contents, { mode: 0o600 });
  return true;
}

function hardenBundlePermissions(bundlePath: string): void {
  chmodSync(bundlePath, 0o700);
  for (const name of readdirSync(bundlePath)) {
    chmodSync(path.join(bundlePath, name), 0o600);
  }
}

function copyToSecondary(
  bundlePath: string,
  paths: DataPaths,
  retain: number,
  keepPaths: string[],
): { secondaryPath?: string; warning?: string; code?: SecondaryBackupWarningCode } {
  const secondaryBackupDir = paths.secondaryBackupDir;
  if (!secondaryBackupDir) {
    return {};
  }

  if (!existsSync(secondaryBackupDir)) {
    return {
      warning: `TCS_BACKUP_DIR is missing (${secondaryBackupDir}); not creating it. Plug in the second disk or USB drive.`,
      code: "secondary_missing",
    };
  }

  try {
    const dataDev = statSync(paths.dataDir).dev;
    const secondaryDev = statSync(secondaryBackupDir).dev;
    const sameDisk = dataDev === secondaryDev;

    const destination = path.join(secondaryBackupDir, path.basename(bundlePath));
    cpSync(bundlePath, destination, { recursive: true });
    hardenBundlePermissions(destination);
    pruneBackups(secondaryBackupDir, retain, keepPaths);

    if (sameDisk) {
      return {
        secondaryPath: destination,
        warning:
          "TCS_BACKUP_DIR is on the same disk as TCS_DATA_DIR; a disk failure would lose both copies.",
        code: "secondary_same_disk",
      };
    }

    return { secondaryPath: destination };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { warning: `Secondary backup copy failed: ${message}`, code: "secondary_copy_failed" };
  }
}

/**
 * Create a backup bundle: SQLite snapshot + QR signing key + session secret (SPEC.md 2.4).
 * Copies to `TCS_BACKUP_DIR` when set; keeps running and returns a warning if that copy fails.
 */
export async function createBackup(options: CreateBackupOptions): Promise<BackupResult> {
  const { paths } = options;
  const now = options.now ?? new Date();
  const retain = options.retain ?? BACKUP_RETENTION;

  mkdirSync(paths.backupsDir, { recursive: true, mode: 0o700 });

  const bundleName = utcTimestampForFilename(now);
  const bundlePath = path.join(paths.backupsDir, bundleName);
  mkdirSync(bundlePath, { recursive: true, mode: 0o700 });

  const dbSnapshotPath = path.join(bundlePath, DB_FILENAME);
  const source = options.db ?? paths.dbPath;
  await snapshotDatabase(source, dbSnapshotPath);

  const includesQrSigningKey = copyKeyIfPresent(
    paths.qrSigningKeyPath,
    path.join(bundlePath, QR_SIGNING_KEY_FILENAME),
  );
  const includesSessionSecret = copyKeyIfPresent(
    paths.sessionSecretPath,
    path.join(bundlePath, SESSION_SECRET_FILENAME),
  );

  const manifest: BackupManifest = {
    createdAt: utcNowIso(now),
    dbFilename: DB_FILENAME,
    includesQrSigningKey,
    includesSessionSecret,
    ...(options.beforeUpdate ? { beforeUpdate: true } : {}),
  };
  writeFileSync(
    path.join(bundlePath, MANIFEST_FILENAME),
    `${JSON.stringify(manifest, null, 2)}\n`,
    {
      mode: 0o600,
    },
  );

  hardenBundlePermissions(bundlePath);
  pruneBackups(paths.backupsDir, retain, options.keepPaths ?? []);

  let secondaryPath: string | undefined;
  let secondaryWarning: string | undefined;
  let secondaryWarningCode: SecondaryBackupWarningCode | undefined;

  if (paths.secondaryBackupDir) {
    const secondary = copyToSecondary(bundlePath, paths, retain, options.keepPaths ?? []);
    secondaryPath = secondary.secondaryPath;
    secondaryWarning = secondary.warning;
    secondaryWarningCode = secondary.code;
  } else if (paths.mode === "local") {
    secondaryWarning = SECONDARY_UNSET_WARNING;
    secondaryWarningCode = "secondary_unset";
  }

  return {
    bundlePath,
    secondaryPath,
    secondaryWarning,
    secondaryWarningCode,
    manifest,
  };
}

export type ActiveMeetingBackupScheduler = {
  stop: () => void;
};

/**
 * Snapshot every 15 minutes while at least one meeting is open (`closed_at` IS NULL).
 * Sign-off and "Back up now" call `createBackup` directly.
 */
export function startMeetingBackupScheduler(options: {
  paths: DataPaths;
  getDb: () => SqliteDatabase;
  intervalMs?: number;
  onBackup?: (result: BackupResult) => void;
  onError?: (error: unknown) => void;
}): ActiveMeetingBackupScheduler {
  const intervalMs = options.intervalMs ?? 15 * 60 * 1000;

  const tick = () => {
    void (async () => {
      try {
        const db = options.getDb();
        const openMeeting = db
          .prepare(`SELECT 1 AS ok FROM Meeting WHERE closed_at IS NULL LIMIT 1`)
          .get() as { ok: number } | undefined;
        if (!openMeeting) {
          return;
        }
        const result = await createBackup({ paths: options.paths, db });
        options.onBackup?.(result);
      } catch (error) {
        options.onError?.(error);
      }
    })();
  };

  const handle = setInterval(tick, intervalMs);
  handle.unref?.();

  return {
    stop: () => {
      clearInterval(handle);
    },
  };
}
