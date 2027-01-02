import {
  LIVE_EVENT_TYPES,
  LIVE_STALE_AFTER_MS,
  LiveEventDataSchema,
  LiveSnapshotResponseSchema,
  type LiveEventData,
  type LiveEventType,
  type LiveSnapshotResponse,
} from "@tcs/shared";

/** `signed_out`: the token was revoked or the session ended; there is nothing to retry (rule 5). */
export type LiveStatus = "connected" | "reconnecting" | "offline" | "signed_out";

/** Delays between reconnect attempts after an error: 1, 2, 4 ... capped at 30 s (issue #19 rule 3). */
export function reconnectDelayMs(failures: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, failures - 1));
}

/** After this many failed attempts in a row the phone shows "offline". */
export const OFFLINE_AFTER_FAILURES = 3;
/** On unlock, restart the stream when nothing was heard for this long (> one heartbeat). */
export const UNLOCK_CHECK_AFTER_MS = 20_000;

export type EventSourceLike = {
  onopen: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  addEventListener: (type: string, listener: (event: MessageEvent) => void) => void;
  close: () => void;
};

export type LiveConnectionOptions = {
  meetingId: string;
  onStatus: (status: LiveStatus) => void;
  onEvent?: (type: LiveEventType, data: LiveEventData) => void;
  /** Called with every snapshot (first load, after a restart, or when replay was impossible). */
  onSnapshot?: (snapshot: LiveSnapshotResponse) => void;
  createEventSource?: (url: string) => EventSourceLike;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Defaults to `navigator.onLine`. */
  isOnline?: () => boolean;
};

export type LiveConnection = {
  start: () => void;
  stop: () => void;
  /** Re-check the stream now (phone unlocked, tab visible). */
  checkNow: () => void;
};

class SignedOutError extends Error {}

/**
 * Self-managed live connection. `EventSource` stops for good on an error response
 * (e.g. 502 from Caddy while the app restarts), so we close it ourselves and
 * reconnect with growing delays, resuming from the last id we saw via `?after=`.
 */
export function createLiveConnection(options: LiveConnectionOptions): LiveConnection {
  const fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
  const now = options.now ?? (() => Date.now());
  const isOnline =
    options.isOnline ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const createEventSource =
    options.createEventSource ??
    ((url: string) => new EventSource(url) as unknown as EventSourceLike);
  const base = `/api/v1/live/${encodeURIComponent(options.meetingId)}`;

  let stopped = true;
  let status: LiveStatus | null = null;
  let source: EventSourceLike | null = null;
  let lastEventId: string | null = null;
  let needSnapshot = true;
  let failures = 0;
  let generation = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let lastHeardAt = now();

  const setStatus = (next: LiveStatus): void => {
    if (status !== next) {
      status = next;
      options.onStatus(next);
    }
  };

  const clearTimers = (): void => {
    clearTimeout(retryTimer);
    clearTimeout(watchdog);
  };

  const closeSource = (): void => {
    if (source) {
      source.onopen = null;
      source.onerror = null;
      source.close();
      source = null;
    }
  };

  const armWatchdog = (): void => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      // Silent connection: no heartbeat for ~40 s.
      closeSource();
      setStatus("reconnecting");
      void connect();
    }, LIVE_STALE_AFTER_MS);
  };

  const fail = (): void => {
    closeSource();
    clearTimers();
    if (stopped) {
      return;
    }
    failures += 1;
    setStatus(!isOnline() || failures >= OFFLINE_AFTER_FAILURES ? "offline" : "reconnecting");
    retryTimer = setTimeout(() => void connect(), reconnectDelayMs(failures));
  };

  /** Stop for good: trying again with an ended session cannot work (SPEC.md 6.3 rule 5). */
  const signedOut = (): void => {
    closeSource();
    clearTimers();
    setStatus("signed_out");
  };

  /**
   * After a failure, ask the server whether it is up and still knows us: `EventSource` hides
   * the status code, so a 401 would look like a 502 and be retried forever.
   */
  const checkSession = async (): Promise<void> => {
    const response = await fetchImpl("/api/v1/auth/me", { credentials: "same-origin" });
    if (response.status === 401) {
      throw new SignedOutError();
    }
    if (!response.ok) {
      throw new Error(`auth ${response.status}`);
    }
  };

  const loadSnapshot = async (): Promise<LiveSnapshotResponse> => {
    const response = await fetchImpl(`${base}/snapshot`, { credentials: "same-origin" });
    if (response.status === 401) {
      throw new SignedOutError();
    }
    if (!response.ok) {
      throw new Error(`snapshot ${response.status}`);
    }
    return LiveSnapshotResponseSchema.parse(await response.json());
  };

  async function connect(): Promise<void> {
    if (stopped) {
      return;
    }
    generation += 1;
    const mine = generation;
    clearTimers();
    closeSource();
    if (!isOnline()) {
      fail();
      return;
    }
    try {
      if (needSnapshot || lastEventId === null) {
        const snapshot = await loadSnapshot();
        if (stopped || mine !== generation) {
          return;
        }
        lastEventId = snapshot.lastEventId;
        needSnapshot = false;
        options.onSnapshot?.(snapshot);
      } else if (failures > 0) {
        await checkSession();
        if (stopped || mine !== generation) {
          return;
        }
      }
    } catch (error) {
      if (!stopped && mine === generation) {
        if (error instanceof SignedOutError) {
          signedOut();
        } else {
          fail();
        }
      }
      return;
    }

    const es = createEventSource(`${base}/events?after=${encodeURIComponent(lastEventId!)}`);
    source = es;
    lastHeardAt = now();
    es.onopen = () => {
      if (mine !== generation) {
        return;
      }
      failures = 0;
      lastHeardAt = now();
      setStatus("connected");
      armWatchdog();
    };
    es.onerror = () => {
      if (mine === generation) {
        fail();
      }
    };
    const touch = (): void => {
      lastHeardAt = now();
      armWatchdog();
    };
    es.addEventListener("heartbeat", () => {
      if (mine === generation) {
        touch();
      }
    });
    es.addEventListener("resync", () => {
      if (mine !== generation) {
        return;
      }
      // The server cannot replay from our id (restart or buffer overflow).
      needSnapshot = true;
      void connect();
    });
    for (const type of LIVE_EVENT_TYPES) {
      es.addEventListener(type, (event) => {
        if (mine !== generation) {
          return;
        }
        touch();
        if (event.lastEventId) {
          lastEventId = event.lastEventId;
        }
        let data: LiveEventData = {};
        try {
          data = LiveEventDataSchema.parse(JSON.parse(String(event.data)));
        } catch {
          // Unknown payload shape: still tell the app something changed.
        }
        options.onEvent?.(type, data);
      });
    }
  }

  return {
    start: () => {
      if (!stopped) {
        return;
      }
      stopped = false;
      failures = 0;
      needSnapshot = true;
      lastEventId = null;
      setStatus(isOnline() ? "reconnecting" : "offline");
      void connect();
    },
    stop: () => {
      stopped = true;
      generation += 1;
      clearTimers();
      closeSource();
    },
    checkNow: () => {
      if (stopped) {
        return;
      }
      if (!isOnline()) {
        closeSource();
        clearTimers();
        setStatus("offline");
        return;
      }
      if (status !== "connected" || now() - lastHeardAt > UNLOCK_CHECK_AFTER_MS) {
        if (status === "connected") {
          setStatus("reconnecting");
        }
        failures = 0;
        void connect();
      }
    },
  };
}
