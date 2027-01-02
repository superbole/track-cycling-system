import { createBackup, openDatabase, resolveDataPaths } from "../db/index.js";

async function main(): Promise<void> {
  const paths = resolveDataPaths();
  // A word, not a --flag: real npm would keep a flag for itself. Older versions ignore it.
  const beforeUpdate = process.argv.slice(2).includes("before-update");
  const db = openDatabase(paths.dbPath);

  try {
    const result = await createBackup({ paths, db, beforeUpdate });
    console.log(`Backup written to ${result.bundlePath}`);
    if (result.secondaryPath) {
      console.log(`Secondary copy written to ${result.secondaryPath}`);
    }
    if (result.secondaryWarning) {
      console.warn(result.secondaryWarning);
    }
  } finally {
    db.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
