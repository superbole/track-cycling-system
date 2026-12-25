import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { SqliteDatabase } from "./open.js";
import { utcNowIso } from "./time.js";

export type MigrationFile = {
  version: number;
  name: string;
  filename: string;
  sql: string;
};

export type MigrateResult = {
  applied: MigrationFile[];
  pendingBefore: number;
  backedUp: boolean;
};

const MIGRATION_NAME = /^(\d+)_(.+)\.sql$/;

export function defaultMigrationsDir(): string {
  return path.resolve(import.meta.dirname, "../../migrations");
}

export function loadMigrationFiles(migrationsDir: string): MigrationFile[] {
  const entries = readdirSync(migrationsDir)
    .map((filename) => {
      const match = MIGRATION_NAME.exec(filename);
      if (!match) {
        return null;
      }
      const version = Number(match[1]);
      const name = match[2] ?? filename;
      if (!Number.isInteger(version) || version < 1) {
        throw new Error(`Invalid migration version in ${filename}`);
      }
      return {
        version,
        name,
        filename,
        sql: readFileSync(path.join(migrationsDir, filename), "utf8"),
      } satisfies MigrationFile;
    })
    .filter((entry): entry is MigrationFile => entry !== null)
    .sort((a, b) => a.version - b.version);

  const seen = new Set<number>();
  for (const entry of entries) {
    if (seen.has(entry.version)) {
      throw new Error(`Duplicate migration version ${entry.version}`);
    }
    seen.add(entry.version);
  }

  return entries;
}

function ensureMigrationsTable(db: SqliteDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
}

export function readAppliedVersions(db: SqliteDatabase): Set<number> {
  const table = db
    .prepare(
      `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'`,
    )
    .get() as { ok: number } | undefined;

  if (!table) {
    return new Set();
  }

  const rows = db.prepare(`SELECT version FROM schema_migrations`).all() as Array<{
    version: number;
  }>;
  return new Set(rows.map((row) => row.version));
}

export function listPendingMigrations(
  db: SqliteDatabase,
  migrationsDir: string = defaultMigrationsDir(),
): MigrationFile[] {
  const applied = readAppliedVersions(db);
  return loadMigrationFiles(migrationsDir).filter((migration) => !applied.has(migration.version));
}

/**
 * Apply numbered SQL migrations in order.
 * Callers that need a pre-migration backup should take it before calling this
 * when `listPendingMigrations` is non-empty and prior migrations exist.
 */
export function migrate(
  db: SqliteDatabase,
  options: { migrationsDir?: string } = {},
): MigrateResult {
  const migrationsDir = options.migrationsDir ?? defaultMigrationsDir();
  const pending = listPendingMigrations(db, migrationsDir);

  ensureMigrationsTable(db);

  const newlyApplied: MigrationFile[] = [];
  const insert = db.prepare(
    `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`,
  );

  for (const migration of pending) {
    const applyOne = db.transaction(() => {
      db.exec(migration.sql);
      insert.run(migration.version, migration.name, utcNowIso());
    });
    applyOne();
    newlyApplied.push(migration);
  }

  return {
    applied: newlyApplied,
    pendingBefore: pending.length,
    backedUp: false,
  };
}
