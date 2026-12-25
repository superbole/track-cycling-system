import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { DataPaths } from "./paths.js";

/** SQLite exclusive lock; the kernel drops it when the process ends. */
export const SERVER_LOCK_FILENAME = "tcs.server.lock.sqlite";

export type HeldServerLock = {
  release: () => void;
};

export function serverLockPath(paths: DataPaths): string {
  return path.join(paths.dataDir, SERVER_LOCK_FILENAME);
}

function openLockDb(paths: DataPaths): Database.Database {
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  const db = new Database(serverLockPath(paths));
  db.pragma("busy_timeout = 0");
  return db;
}

export function acquireServerLock(paths: DataPaths): HeldServerLock {
  const db = openLockDb(paths);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch {
    db.close();
    throw new Error("Database is in use by the running server");
  }

  return {
    release: () => {
      try {
        db.exec("ROLLBACK");
      } catch {
        // already closed
      }
      db.close();
    },
  };
}

/** True when another live process holds the server lock. */
export function isServerLockHeld(paths: DataPaths): boolean {
  const db = openLockDb(paths);
  try {
    db.exec("BEGIN EXCLUSIVE");
    db.exec("ROLLBACK");
    return false;
  } catch {
    return true;
  } finally {
    db.close();
  }
}
