import { afterAll, beforeAll, vi } from "vitest";

/**
 * Synthetic fixtures use meeting end dates on 2026-12-26. Pin "now" during tests so
 * QR token expiry derived from meeting end_date stays after issuedAt.
 */
beforeAll(() => {
  vi.useFakeTimers({
    now: new Date("2026-12-25T12:00:00.000Z"),
    shouldAdvanceTime: true,
  });
});

afterAll(() => {
  vi.useRealTimers();
});
