import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { acquireServerLock, isServerLockHeld } from "./lock.js";
import type { DataPaths } from "./paths.js";
import { restoreFromBackup, type RestoreResult } from "./restore.js";
import { utcNowIso, utcTimestampForFilename } from "./time.js";

export const RESTORE_REQUEST_FILENAME = "restore.request.json";
export const RESTORE_RESULT_FILENAME = "restore.result.json";

export type RestoreRequest = {
  bundlePath: string;
  requestedAt: string;
};

export type RestoreOutcome =
  | { status: "ok"; result: RestoreResult; handledBy: "cli" | "server" | "startup" }
  | { status: "error"; message: string; handledBy: "cli" | "server" | "startup" };

export function restoreRequestPath(paths: DataPaths): string {
  return path.join(paths.dataDir, RESTORE_REQUEST_FILENAME);
}

export function restoreResultPath(paths: DataPaths): string {
  return path.join(paths.dataDir, RESTORE_RESULT_FILENAME);
}

export function writeRestoreRequest(paths: DataPaths, bundlePath: string): void {
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  const request: RestoreRequest = {
    bundlePath: path.resolve(bundlePath),
    requestedAt: utcNowIso(),
  };
  const destination = restoreRequestPath(paths);
  const temporary = `${destination}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(request, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, destination);
}

function setAsideUnreadableRequest(paths: DataPaths, reason: unknown): void {
  const requestPath = restoreRequestPath(paths);
  if (!existsSync(requestPath)) {
    return;
  }
  const aside = `${requestPath}.bad-${utcTimestampForFilename()}`;
  renameSync(requestPath, aside);
  const message = reason instanceof Error ? reason.message : String(reason);
  console.error(`Ignoring unreadable restore request; moved to ${aside}: ${message}`);
}

export function readRestoreRequest(paths: DataPaths): RestoreRequest | undefined {
  const requestPath = restoreRequestPath(paths);
  if (!existsSync(requestPath)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(requestPath, "utf8")) as RestoreRequest;
    if (!parsed || typeof parsed.bundlePath !== "string" || parsed.bundlePath.length === 0) {
      throw new Error("restore request is missing bundlePath");
    }
    return parsed;
  } catch (error) {
    setAsideUnreadableRequest(paths, error);
    return undefined;
  }
}

export function clearRestoreHandshake(paths: DataPaths): void {
  rmSync(restoreRequestPath(paths), { force: true });
  rmSync(restoreResultPath(paths), { force: true });
}

function writeOutcome(paths: DataPaths, outcome: RestoreOutcome): void {
  const destination = restoreResultPath(paths);
  const temporary = `${destination}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, destination);
}

export function readRestoreOutcome(paths: DataPaths): RestoreOutcome | undefined {
  const resultPath = restoreResultPath(paths);
  if (!existsSync(resultPath)) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(resultPath, "utf8")) as RestoreOutcome;
  } catch {
    return undefined;
  }
}

async function runRestore(
  paths: DataPaths,
  bundlePath: string,
  handledBy: RestoreOutcome["handledBy"],
  newKey = false,
): Promise<RestoreOutcome> {
  try {
    const result = await restoreFromBackup({ paths, bundlePath, newKey });
    return { status: "ok", result, handledBy };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: "error", message, handledBy };
  }
}

/** Apply a leftover restore request before the server opens the database. */
export async function applyPendingRestore(paths: DataPaths): Promise<RestoreOutcome | undefined> {
  const request = readRestoreRequest(paths);
  if (!request) {
    return undefined;
  }
  const outcome = await runRestore(paths, request.bundlePath, "startup");
  writeOutcome(paths, outcome);
  rmSync(restoreRequestPath(paths), { force: true });
  return outcome;
}

/**
 * Restore now if the server is not running. If it is running, leave a request
 * for that process so `docker compose exec` does not kill the container.
 */
export async function requestOrRestore(
  paths: DataPaths,
  bundlePath: string,
  waitMs = 30_000,
  options: { newKey?: boolean } = {},
): Promise<RestoreOutcome> {
  if (isServerLockHeld(paths) && options.newKey) {
    // The running server holds the old keys in memory, and a handed-over request
    // never rotates keys. Refuse rather than leave a half-rotated state.
    return {
      status: "error",
      message:
        "The server is running. Stop it before restoring with --new-key (for Docker: docker compose stop tcs, then docker compose run --rm tcs npm run restore -- <bundle> --new-key).",
      handledBy: "cli",
    };
  }
  if (isServerLockHeld(paths)) {
    writeRestoreRequest(paths, bundlePath);
    const started = Date.now();
    while (Date.now() - started < waitMs) {
      const outcome = readRestoreOutcome(paths);
      if (outcome && !existsSync(restoreRequestPath(paths))) {
        return outcome;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
    }
    rmSync(restoreRequestPath(paths), { force: true });
    return {
      status: "error",
      message: "Timed out waiting for the running server to apply the restore",
      handledBy: "cli",
    };
  }

  const lock = acquireServerLock(paths);
  try {
    const outcome = await runRestore(
      paths,
      path.resolve(bundlePath),
      "cli",
      options.newKey === true,
    );
    writeOutcome(paths, outcome);
    return outcome;
  } finally {
    lock.release();
  }
}

export async function applyRestoreRequestIfPresent(
  paths: DataPaths,
): Promise<RestoreOutcome | undefined> {
  const request = readRestoreRequest(paths);
  if (!request) {
    return undefined;
  }
  const outcome = await runRestore(paths, request.bundlePath, "server");
  writeOutcome(paths, outcome);
  rmSync(restoreRequestPath(paths), { force: true });
  return outcome;
}
