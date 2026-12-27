/**
 * Fail-only rate limiter for QR login (SPEC.md 5.4).
 * Counts failed attempts by key (typically client IP). Successful logins
 * never increment the counter, so a valid token is never locked out by
 * other devices sharing venue Wi-Fi.
 *
 * Buckets are held in an in-memory `Map` per Node process. That matches the
 * single-container deployment in SPEC.md section 2; multiple replicas would each
 * keep separate counters until a shared store exists.
 */
export type FailOnlyRateLimiter = {
  /** Returns true when the key is currently blocked. */
  isLimited: (key: string) => boolean;
  /** Record a failed attempt. */
  recordFailure: (key: string) => void;
  /** Clear failures for a key (optional; e.g. after success). */
  clear: (key: string) => void;
  /** Number of keys currently retained (for tests). */
  size: () => number;
};

export type FailOnlyRateLimiterOptions = {
  /** Max failures inside the window before limiting. */
  maxFailures: number;
  /** Window length in milliseconds. */
  windowMs: number;
  now?: () => number;
};

type Bucket = {
  count: number;
  windowStart: number;
};

export function createFailOnlyRateLimiter(
  options: FailOnlyRateLimiterOptions,
): FailOnlyRateLimiter {
  const buckets = new Map<string, Bucket>();
  const now = options.now ?? Date.now;

  const sweep = (at: number): void => {
    for (const [key, bucket] of buckets) {
      if (at - bucket.windowStart >= options.windowMs) {
        buckets.delete(key);
      }
    }
  };

  const getBucket = (key: string, at: number): Bucket => {
    if (buckets.size > 0) {
      sweep(at);
    }
    const existing = buckets.get(key);
    if (!existing || at - existing.windowStart >= options.windowMs) {
      const fresh = { count: 0, windowStart: at };
      buckets.set(key, fresh);
      return fresh;
    }
    return existing;
  };

  return {
    isLimited(key: string): boolean {
      const at = now();
      const bucket = getBucket(key, at);
      return bucket.count >= options.maxFailures;
    },
    recordFailure(key: string): void {
      const at = now();
      const bucket = getBucket(key, at);
      bucket.count += 1;
    },
    clear(key: string): void {
      buckets.delete(key);
    },
    size(): number {
      sweep(now());
      return buckets.size;
    },
  };
}
