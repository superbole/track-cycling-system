import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { SqliteDatabase } from "./open.js";
import { DB_FILENAME, type DataPaths } from "./paths.js";

const REPLACED_PREFIX = `${DB_FILENAME}.replaced-`;

/** The database a restore had moved aside; restore deletes it once it has finished. */
function findReplacedDatabase(paths: DataPaths): string | undefined {
  if (!existsSync(paths.dataDir)) {
    return undefined;
  }
  return readdirSync(paths.dataDir)
    .filter((name) => name.startsWith(REPLACED_PREFIX))
    .sort()
    .at(-1);
}

/** The file left behind by a restore that stopped halfway, while there is still no meeting. */
function interruptedRestoreFile(paths: DataPaths, db: SqliteDatabase): string | undefined {
  const replaced = findReplacedDatabase(paths);
  return replaced && !db.prepare(`SELECT 1 FROM Meeting LIMIT 1`).get() ? replaced : undefined;
}

/** For the warning in the app (#577), which names no files. */
export function isRestoreInterrupted(paths: DataPaths, db: SqliteDatabase): boolean {
  return interruptedRestoreFile(paths, db) !== undefined;
}

/**
 * A restore that stopped halfway (a power cut) can leave no database, and the app would start on
 * an empty one without a word (#106). Call it after the database is open, so it also warns on
 * later starts for as long as there is no meeting. Undefined when nothing is wrong.
 */
export function interruptedRestoreWarning(
  paths: DataPaths,
  db: SqliteDatabase,
): string | undefined {
  const replaced = interruptedRestoreFile(paths, db);
  if (!replaced) {
    return undefined;
  }
  // Restore names both after the same moment.
  const backup = path.join(paths.backupsDir, replaced.slice(REPLACED_PREFIX.length));
  const advice = existsSync(backup)
    ? `To get the data back, restore the backup taken just before it: npm run restore -- ${backup}`
    : `No backup from just before it was found. Restore the newest one in ${paths.backupsDir}, or stop the app and rename ${replaced} to ${DB_FILENAME}.`;
  return (
    `WARNING: a restore was interrupted and the database is empty. ` +
    `The earlier data is still in ${path.join(paths.dataDir, replaced)}. ${advice} ` +
    `Do not enter anything before this is done (System Admin guide, "Backup and restore").`
  );
}
