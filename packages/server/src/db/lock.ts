import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DataPaths } from "./paths.js";

export const SERVER_LOCK_FILENAME = "tcs.server.lock";

export function serverLockPath(paths: DataPaths): string {
  return path.join(paths.dataDir, SERVER_LOCK_FILENAME);
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function readServerLockPid(paths: DataPaths): number | undefined {
  const lockPath = serverLockPath(paths);
  if (!existsSync(lockPath)) {
    return undefined;
  }
  const pid = Number(readFileSync(lockPath, "utf8").trim());
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

/** Exclusive lock so restore can see that the server is writing. */
export function acquireServerLock(paths: DataPaths): void {
  const existing = readServerLockPid(paths);
  if (existing && pidAlive(existing) && existing !== process.pid) {
    throw new Error(`Database is in use by process ${existing}`);
  }
  writeFileSync(serverLockPath(paths), `${process.pid}\n`, { mode: 0o600 });
}

export function releaseServerLock(paths: DataPaths): void {
  const pid = readServerLockPid(paths);
  if (pid === process.pid && existsSync(serverLockPath(paths))) {
    unlinkSync(serverLockPath(paths));
  }
}

/**
 * If another process holds the lock, SIGTERM it and wait until it exits
 * so restore can swap the database without losing in-flight writes.
 */
export async function stopServerIfRunning(
  paths: DataPaths,
  timeoutMs = 10_000,
): Promise<"stopped" | "not_running"> {
  const lockPath = serverLockPath(paths);
  const pid = readServerLockPid(paths);

  if (!pid || !pidAlive(pid)) {
    if (existsSync(lockPath)) {
      unlinkSync(lockPath);
    }
    return "not_running";
  }

  if (pid === process.pid) {
    throw new Error(
      "Restore cannot run inside the server process. Run npm run restore from a separate process.",
    );
  }

  process.kill(pid, "SIGTERM");

  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (!pidAlive(pid)) {
      if (existsSync(lockPath)) {
        unlinkSync(lockPath);
      }
      return "stopped";
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }

  throw new Error(`Server process ${pid} did not stop; restore refused`);
}
