import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { WipeResponse } from "@tcs/shared";
import { writeAuditEntry } from "../audit/write.js";
import { defaultMigrationsDir, migrate } from "./migrate.js";
import type { SqliteDatabase } from "./open.js";
import type { DataPaths } from "./paths.js";
import { DB_FILENAME } from "./paths.js";
import { RESTORE_REQUEST_FILENAME, RESTORE_RESULT_FILENAME } from "./restore-request.js";
import { utcNowIso } from "./time.js";

export type WipeResult = Pick<WipeResponse, "wipedAt" | "removed" | "cannotReach">;

export type WipeOptions = {
  paths: DataPaths;
  db: SqliteDatabase;
  migrationsDir?: string;
  now?: Date;
};

/** Leftovers in the data dir that hold copies of personal data. */
function isWipeableLeftover(name: string): boolean {
  return (
    name.startsWith(".restore-staging-") ||
    name.startsWith(`${DB_FILENAME}.damaged-`) ||
    name.startsWith(`${DB_FILENAME}.replaced-`) ||
    name.startsWith(`${DB_FILENAME}-wal.damaged-`) ||
    name.startsWith(`${DB_FILENAME}-shm.damaged-`) ||
    name.startsWith(RESTORE_REQUEST_FILENAME) ||
    name.startsWith(RESTORE_RESULT_FILENAME)
  );
}

/** Empty the live database in place: drop every table, trigger and view, then rebuild. */
function resetDatabase(db: SqliteDatabase, migrationsDir: string): void {
  db.pragma("secure_delete = ON");
  db.pragma("foreign_keys = OFF");
  try {
    const objects = db
      .prepare(
        `SELECT type, name FROM sqlite_master
         WHERE name NOT LIKE 'sqlite_%' AND type IN ('trigger', 'view', 'table')
         ORDER BY CASE type WHEN 'trigger' THEN 0 WHEN 'view' THEN 1 ELSE 2 END`,
      )
      .all() as Array<{ type: string; name: string }>;
    const drop = db.transaction(() => {
      for (const { type, name } of objects) {
        db.exec(`DROP ${type.toUpperCase()} IF EXISTS "${name.replaceAll('"', '""')}"`);
      }
    });
    drop();
    // Rewrite the file so freed pages (rider names, audit rows) do not linger.
    db.exec("VACUUM");
    db.pragma("wal_checkpoint(TRUNCATE)");
  } finally {
    db.pragma("foreign_keys = ON");
  }
  migrate(db, { migrationsDir });
}

/**
 * Full laptop wipe (SPEC.md 5.6, 8.3): database including the audit log,
 * `/data/backups`, sessions and signing keys. The audit log restarts with one
 * entry recording the wipe. Copies outside the data dir are listed, not touched.
 */
export function wipeLaptop(options: WipeOptions): WipeResult {
  const { paths, db } = options;
  const wipedAt = utcNowIso(options.now ?? new Date());
  const migrationsDir = options.migrationsDir ?? defaultMigrationsDir();

  resetDatabase(db, migrationsDir);

  writeAuditEntry(db, {
    at: wipedAt,
    actor: { role: "system_admin" },
    action: "admin.wipe",
    entity: "database",
    entityId: DB_FILENAME,
    after: { removed: ["database", "audit_log", "backups", "sessions", "signing_keys"] },
  });
  db.pragma("wal_checkpoint(TRUNCATE)");

  rmSync(paths.backupsDir, { recursive: true, force: true });
  rmSync(paths.qrSigningKeyPath, { force: true });
  rmSync(paths.sessionSecretPath, { force: true });
  for (const name of readdirSync(paths.dataDir)) {
    if (isWipeableLeftover(name)) {
      rmSync(path.join(paths.dataDir, name), { recursive: true, force: true });
    }
  }

  const cannotReach: WipeResult["cannotReach"] = [
    {
      kind: "backup_dir",
      location: paths.secondaryBackupDir ?? null,
      message: paths.secondaryBackupDir
        ? `Backups in TCS_BACKUP_DIR (${paths.secondaryBackupDir}) were not touched. Wipe that location separately.`
        : "TCS_BACKUP_DIR is not set. If a second backup location was used earlier, wipe it separately.",
    },
    {
      kind: "cloud_copy",
      location: null,
      message: "Any copy on a cloud server or cloud storage was not touched. Wipe it separately.",
    },
  ];

  return {
    wipedAt,
    removed: ["database", "audit_log", "backups", "sessions", "signing_keys"],
    cannotReach,
  };
}
