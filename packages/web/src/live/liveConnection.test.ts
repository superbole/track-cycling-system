import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OFFLINE_AFTER_FAILURES,
  UNLOCK_CHECK_AFTER_MS,
  createLiveConnection,
  reconnectDelayMs,
  type EventSourceLike,
  type LiveStatus,
} from "./liveConnection";

class FakeSource implements EventSourceLike {
  onopen: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Array<(event: MessageEvent) => void>>();
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.({});
  }
  fail() {
    this.onerror?.({});
  }
  emit(type: string, data = "{}", lastEventId = "") {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data, lastEventId } as MessageEvent);
    }
  }
}

function snapshotResponse(lastEventId: string, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 502,
    json: async () => ({
      lastEventId,
      meeting: { name: "M", startDate: "2027-03-01", endDate: "2027-03-02", venue: null },
      races: [],
    }),
  } as unknown as Response;
}

describe("createLiveConnection", () => {
  let sources: FakeSource[];
  let statuses: LiveStatus[];
  let snapshots: string[];
  let events: string[];
  let fetchImpl: ReturnType<typeof vi.fn>;
  let online: boolean;
  let clock: number;

  const make = () =>
    createLiveConnection({
      meetingId: "m1",
      onStatus: (s) => statuses.push(s),
      onSnapshot: (s) => snapshots.push(s.lastEventId),
      onEvent: (type) => events.push(type),
      createEventSource: (url) => {
        const s = new FakeSource(url);
        sources.push(s);
        return s;
      },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      isOnline: () => online,
      now: () => clock,
    });

  const flush = async () => {
    await vi.advanceTimersByTimeAsync(0);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    sources = [];
    statuses = [];
    snapshots = [];
    events = [];
    online = true;
    clock = 0;
    fetchImpl = vi.fn(async () => snapshotResponse("s1-0"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("backs off with increasing delays", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(reconnectDelayMs)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
  });

  it("loads the snapshot first, then streams from its id with ?after=", async () => {
    const c = make();
    c.start();
    await flush();
    expect(snapshots).toEqual(["s1-0"]);
    expect(sources[0]!.url).toBe("/api/v1/live/m1/events?after=s1-0");
    sources[0]!.open();
    expect(statuses).toEqual(["reconnecting", "connected"]);
    c.stop();
  });

  it("resumes from the last event id on reconnect without a new snapshot", async () => {
    const c = make();
    c.start();
    await flush();
    sources[0]!.open();
    sources[0]!.emit("race.updated", "{}", "s1-7");
    expect(events).toEqual(["race.updated"]);
    sources[0]!.fail(); // e.g. Caddy 502 while the app restarts: EventSource would stop for good
    expect(sources[0]!.closed).toBe(true);
    expect(statuses.at(-1)).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1000);
    expect(sources[1]!.url).toBe("/api/v1/live/m1/events?after=s1-7");
    expect(snapshots).toEqual(["s1-0"]);
    c.stop();
  });

  it("keeps retrying with growing delays after error responses and goes offline", async () => {
    fetchImpl.mockImplementation(async () => snapshotResponse("x", false));
    const c = make();
    c.start();
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(OFFLINE_AFTER_FAILURES).toBe(3);
    expect(statuses.at(-1)).toBe("offline");
    // Server comes back.
    fetchImpl.mockImplementation(async () => snapshotResponse("s2-0"));
    await vi.advanceTimersByTimeAsync(4000);
    sources.at(-1)!.open();
    expect(statuses.at(-1)).toBe("connected");
    c.stop();
  });

  it("fetches a new snapshot when the server cannot replay (restart)", async () => {
    const c = make();
    c.start();
    await flush();
    sources[0]!.open();
    fetchImpl.mockImplementation(async () => snapshotResponse("s2-0"));
    sources[0]!.emit("resync");
    await flush();
    expect(snapshots).toEqual(["s1-0", "s2-0"]);
    expect(sources[1]!.url).toBe("/api/v1/live/m1/events?after=s2-0");
    c.stop();
  });

  it("shows reconnecting after about 40 s without a heartbeat and starts again", async () => {
    const c = make();
    c.start();
    await flush();
    sources[0]!.open();
    await vi.advanceTimersByTimeAsync(15_000);
    sources[0]!.emit("heartbeat");
    await vi.advanceTimersByTimeAsync(39_000);
    expect(statuses.at(-1)).toBe("connected");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(statuses.at(-1)).toBe("reconnecting");
    expect(sources[0]!.closed).toBe(true);
    expect(sources).toHaveLength(2);
    c.stop();
  });

  it("checks the stream when the phone is unlocked after a quiet spell", async () => {
    const c = make();
    c.start();
    await flush();
    sources[0]!.open();
    c.checkNow();
    expect(sources).toHaveLength(1); // heard recently: nothing to do
    clock += UNLOCK_CHECK_AFTER_MS + 1;
    c.checkNow();
    await flush();
    expect(statuses.at(-1)).toBe("reconnecting");
    expect(sources).toHaveLength(2);
    c.stop();
  });

  it("reports offline when the browser is offline and recovers on checkNow", async () => {
    online = false;
    const c = make();
    c.start();
    await flush();
    expect(statuses.at(-1)).toBe("offline");
    expect(fetchImpl).not.toHaveBeenCalled();
    online = true;
    c.checkNow();
    await flush();
    sources[0]!.open();
    expect(statuses.at(-1)).toBe("connected");
    c.stop();
  });
});
