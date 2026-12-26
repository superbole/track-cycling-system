import type { SqliteDatabase } from "../db/open.js";
import { purgeExpiredIdempotencyKeys } from "./idempotency.js";

export type IdempotencyPurgeScheduler = {
  stop: () => void;
};

/**
 * Periodically remove IdempotencyKey rows older than 24 hours (SPEC.md 3.2).
 * Default interval is one hour.
 */
export function startIdempotencyPurgeScheduler(options: {
  getDb: () => SqliteDatabase;
  intervalMs?: number;
  onPurge?: (removed: number) => void;
  onError?: (error: unknown) => void;
}): IdempotencyPurgeScheduler {
  const intervalMs = options.intervalMs ?? 60 * 60 * 1000;

  const tick = () => {
    try {
      const removed = purgeExpiredIdempotencyKeys(options.getDb());
      if (removed > 0) {
        options.onPurge?.(removed);
      }
    } catch (error) {
      options.onError?.(error);
    }
  };

  // Run once shortly after start so long-lived processes clear stale keys
  // without waiting a full interval (tests can call purgeExpiredIdempotencyKeys).
  const initial = setTimeout(tick, 0);
  initial.unref?.();

  const handle = setInterval(tick, intervalMs);
  handle.unref?.();

  return {
    stop: () => {
      clearTimeout(initial);
      clearInterval(handle);
    },
  };
}
