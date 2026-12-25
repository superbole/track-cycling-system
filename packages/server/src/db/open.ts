import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export type SqliteDatabase = Database.Database;

/** Open SQLite with WAL journal mode and foreign keys enabled (SPEC.md 2.2). */
export function openDatabase(dbPath: string): SqliteDatabase {
  mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  return db;
}

/**
 * Open an existing database file. Returns undefined when the file is missing
 * or unreadable (corrupt / not a database), so restore can treat it as unavailable.
 */
export function tryOpenExistingDatabase(dbPath: string): SqliteDatabase | undefined {
  if (!existsSync(dbPath)) {
    return undefined;
  }

  let db: SqliteDatabase | undefined;
  try {
    db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.prepare("SELECT 1").get();
    const integrity = db.pragma("integrity_check", { simple: true });
    if (String(integrity).toLowerCase() !== "ok") {
      db.close();
      return undefined;
    }
    return db;
  } catch {
    try {
      db?.close();
    } catch {
      // already unusable
    }
    return undefined;
  }
}

export function readJournalMode(db: SqliteDatabase): string {
  const row = db.pragma("journal_mode", { simple: true });
  return String(row).toLowerCase();
}

export function readForeignKeys(db: SqliteDatabase): number {
  const row = db.pragma("foreign_keys", { simple: true });
  return Number(row);
}

export function assertWalAndForeignKeys(db: SqliteDatabase): void {
  const journalMode = readJournalMode(db);
  if (journalMode !== "wal") {
    throw new Error(`Expected journal_mode=WAL, got ${journalMode}`);
  }
  if (readForeignKeys(db) !== 1) {
    throw new Error("Expected foreign_keys=ON");
  }
}
