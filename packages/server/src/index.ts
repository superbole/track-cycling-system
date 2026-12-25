import { buildApp, defaultWebDistPath } from "./app.js";
import {
  acquireServerLock,
  initDatabase,
  releaseServerLock,
  startMeetingBackupScheduler,
  type ActiveMeetingBackupScheduler,
  type SqliteDatabase,
} from "./db/index.js";

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? "0.0.0.0";
const webDistPath = process.env.TCS_WEB_DIST ?? defaultWebDistPath();

const { db, paths, migrateResult, secondaryBackupWarning } = await initDatabase();

if (migrateResult.applied.length > 0) {
  console.log(
    `Applied ${migrateResult.applied.length} migration(s): ${migrateResult.applied
      .map((m) => m.filename)
      .join(", ")}`,
  );
}
if (migrateResult.backedUp) {
  console.log("Pre-migration backup completed");
}
if (secondaryBackupWarning) {
  console.warn(secondaryBackupWarning);
}

acquireServerLock(paths);

const app = await buildApp({ webDistPath });

let backupScheduler: ActiveMeetingBackupScheduler | undefined;
let database: SqliteDatabase | undefined = db;

try {
  await app.listen({ port, host });
  console.log(`Listening on http://${host}:${port}`);
  console.log(`Data directory: ${paths.dataDir}`);

  backupScheduler = startMeetingBackupScheduler({
    paths,
    getDb: () => {
      if (!database) {
        throw new Error("Database is closed");
      }
      return database;
    },
    onBackup: (result) => {
      console.log(`Automatic backup written to ${result.bundlePath}`);
      if (result.secondaryWarning) {
        console.warn(result.secondaryWarning);
      }
    },
    onError: (error) => {
      console.error("Automatic backup failed", error);
    },
  });
} catch (error) {
  console.error(error);
  releaseServerLock(paths);
  database?.close();
  process.exit(1);
}

async function shutdown(): Promise<void> {
  backupScheduler?.stop();
  await app.close();
  database?.close();
  database = undefined;
  releaseServerLock(paths);
}

process.on("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});
process.on("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});
