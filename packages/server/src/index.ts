import { closeApp } from "./http/shutdown.js";
import { buildApp, defaultWebDistPath } from "./app.js";
import { createResolveAuth, loadQrSigningKey } from "./auth/index.js";
import { ensureDataDir, loadConfig, type AppConfig } from "./config.js";
import { warnInsecureCookiesOnPublicHost } from "./config/cookie-warning.js";
import {
  acquireServerLock,
  applyPendingRestore,
  applyRestoreRequestIfPresent,
  ensureSessionSecret,
  initDatabase,
  readRestoreRequest,
  resolveDataPaths,
  startMeetingBackupScheduler,
  type ActiveMeetingBackupScheduler,
  type HeldServerLock,
  type SqliteDatabase,
  createBackupStatusTracker,
} from "./db/index.js";
import {
  startIdempotencyPurgeScheduler,
  type IdempotencyPurgeScheduler,
} from "./safe-write/index.js";
import { assertSampleEntriesCsvAvailable } from "./entries/sample-path.js";

function startConfig(): AppConfig {
  try {
    const loaded = loadConfig(process.env, { webDistPath: defaultWebDistPath() });
    ensureDataDir(loaded.dataDir);
    return loaded;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

const config = startConfig();
try {
  assertSampleEntriesCsvAvailable();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
warnInsecureCookiesOnPublicHost(config);
const bootPaths = resolveDataPaths(process.env);
const serverLock: HeldServerLock = acquireServerLock(bootPaths);

let db: SqliteDatabase;
let paths = bootPaths;
let migrateResult: Awaited<ReturnType<typeof initDatabase>>["migrateResult"];
let secondaryBackupWarning: string | undefined;
try {
  const pending = await applyPendingRestore(bootPaths);
  if (pending?.status === "ok") {
    console.log(`Applied pending restore from ${pending.result.bundlePath}`);
  } else if (pending?.status === "error") {
    console.error(`Pending restore failed: ${pending.message}`);
  }

  const opened = await initDatabase({
    paths: bootPaths,
    env: process.env,
  });
  db = opened.db;
  paths = opened.paths;
  migrateResult = opened.migrateResult;
  secondaryBackupWarning = opened.secondaryBackupWarning;
  if (opened.restoreWarning) {
    console.error(opened.restoreWarning);
  }
} catch (error) {
  serverLock.release();
  throw error;
}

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

let backupScheduler: ActiveMeetingBackupScheduler | undefined;
let idempotencyPurge: IdempotencyPurgeScheduler | undefined;
let database: SqliteDatabase | undefined = db;
let restoreWatch: NodeJS.Timeout | undefined;
let restoring = false;

const sessionSecret = ensureSessionSecret(paths, process.env);
const qrKeys = loadQrSigningKey(paths);
const resolveAuth = createResolveAuth({
  getDb: () => {
    if (!database) {
      throw new Error("Database is closed");
    }
    return database;
  },
  sessionSecret,
});

const backupStatus = createBackupStatusTracker(paths);

const app = await buildApp({
  backupStatus,
  ...(config.webDistPath === undefined ? {} : { webDistPath: config.webDistPath }),
  db,
  resolveAuth,
  sessionSecret,
  qrPublicKey: qrKeys.publicKey,
  qrPrivateKey: qrKeys.privateKey,
  cookieSecure: config.cookieSecure,
  adminPassword: config.adminPassword,
  demoMode: config.demoMode,
  ...(config.publicUrl !== undefined ? { publicUrl: config.publicUrl } : {}),
  dataPaths: paths,
  onWiped: () => {
    // Signing keys were deleted; restart (compose: restart unless-stopped) to generate new ones.
    console.log("Laptop wiped; shutting down so the server restarts with new keys");
    setTimeout(() => process.exit(0), 5000).unref();
    void shutdown().finally(() => process.exit(0));
  },
  ...(config.trustProxy !== undefined ? { trustProxy: config.trustProxy } : {}),
});

function startBackupScheduler(): void {
  backupScheduler = startMeetingBackupScheduler({
    paths,
    getDb: () => {
      if (!database) {
        throw new Error("Database is closed");
      }
      return database;
    },
    onBackup: (result) => {
      backupStatus.recordBackup(result);
      console.log(`Automatic backup written to ${result.bundlePath}`);
      if (result.secondaryWarning) {
        console.warn(result.secondaryWarning);
      }
    },
    onError: (error) => {
      backupStatus.recordFailure(error);
      console.error("Automatic backup failed", error);
    },
  });
}

function startIdempotencyPurge(): void {
  idempotencyPurge?.stop();
  idempotencyPurge = startIdempotencyPurgeScheduler({
    getDb: () => {
      if (!database) {
        throw new Error("Database is closed");
      }
      return database;
    },
    onError: (error) => {
      console.error("Idempotency key purge failed", error);
    },
  });
}

async function applyLiveRestoreRequest(): Promise<void> {
  if (restoring || !readRestoreRequest(paths)) {
    return;
  }
  restoring = true;
  try {
    backupScheduler?.stop();
    backupScheduler = undefined;
    idempotencyPurge?.stop();
    idempotencyPurge = undefined;
    database?.close();
    database = undefined;

    const outcome = await applyRestoreRequestIfPresent(paths);
    const reopened = await initDatabase({ paths, env: process.env });
    database = reopened.db;
    startBackupScheduler();
    startIdempotencyPurge();

    if (outcome?.status === "ok") {
      console.log(`Restore applied from ${outcome.result.bundlePath}`);
    } else if (outcome?.status === "error") {
      console.error(`Restore failed: ${outcome.message}`);
    }
  } finally {
    restoring = false;
  }
}

try {
  await app.listen({ port: config.port, host: config.host });
  console.log(
    `Listening on http://${config.host}:${config.port} (mode=${config.mode}, dataDir=${config.dataDir})`,
  );
  startBackupScheduler();
  startIdempotencyPurge();
  restoreWatch = setInterval(() => {
    void applyLiveRestoreRequest();
  }, 200);
  restoreWatch.unref?.();
} catch (error) {
  console.error(error);
  serverLock.release();
  database?.close();
  process.exit(1);
}

async function shutdown(): Promise<void> {
  if (restoreWatch) {
    clearInterval(restoreWatch);
  }
  backupScheduler?.stop();
  idempotencyPurge?.stop();
  await closeApp(app);
  database?.close();
  database = undefined;
  serverLock.release();
}

process.on("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});
process.on("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});
