import { randomUUID } from "node:crypto";
import type { LiveEventData, LiveEventType } from "@tcs/shared";

export type LiveEvent = {
  /** `<serverId>-<seq>`; the prefix changes on every server start (issue #19 rule 1). */
  id: string;
  seq: number;
  type: LiveEventType;
  meetingId: string;
  data: LiveEventData;
};

export type LiveSubscriber = {
  meetingId: string;
  sessionId: string;
  /** QR token behind the session; null for System Admin sessions. */
  tokenId: string | null;
  send: (event: LiveEvent) => void;
  close: () => void;
};

export type ReplayResult = { kind: "replay"; events: LiveEvent[] } | { kind: "resync" };

export type LiveHubOptions = {
  /** Events kept for replay. Older ids force a snapshot reload. */
  bufferSize?: number;
  serverId?: string;
};

export function parseEventId(id: string): { serverId: string; seq: number } | null {
  const index = id.lastIndexOf("-");
  if (index <= 0) {
    return null;
  }
  const seq = Number(id.slice(index + 1));
  if (!Number.isInteger(seq) || seq < 0) {
    return null;
  }
  return { serverId: id.slice(0, index), seq };
}

/**
 * In-memory fan-out and replay buffer for live updates (SPEC.md 6.3).
 * Ids are increasing within one server start; the prefix tells a phone that
 * the server restarted and its remembered id means nothing now.
 */
export class LiveHub {
  readonly serverId: string;
  private seq = 0;
  private readonly bufferSize: number;
  private buffer: LiveEvent[] = [];
  private readonly subscribers = new Set<LiveSubscriber>();

  constructor(options: LiveHubOptions = {}) {
    this.serverId = options.serverId ?? randomUUID().slice(0, 8);
    this.bufferSize = options.bufferSize ?? 500;
  }

  /** Id of the most recent event; `<serverId>-0` before any event. */
  get lastEventId(): string {
    return `${this.serverId}-${this.seq}`;
  }

  publish(meetingId: string, type: LiveEventType, data: LiveEventData = {}): LiveEvent {
    this.seq += 1;
    const event: LiveEvent = {
      id: `${this.serverId}-${this.seq}`,
      seq: this.seq,
      type,
      meetingId,
      data,
    };
    this.buffer.push(event);
    if (this.buffer.length > this.bufferSize) {
      this.buffer.splice(0, this.buffer.length - this.bufferSize);
    }
    for (const subscriber of [...this.subscribers]) {
      if (subscriber.meetingId === meetingId) {
        try {
          subscriber.send(event);
        } catch {
          this.subscribers.delete(subscriber);
          subscriber.close();
        }
      }
    }
    return event;
  }

  /** Events for `meetingId` after `afterId`, or `resync` when replay is impossible. */
  replayAfter(meetingId: string, afterId: string): ReplayResult {
    const parsed = parseEventId(afterId);
    if (!parsed || parsed.serverId !== this.serverId || parsed.seq > this.seq) {
      return { kind: "resync" };
    }
    const oldestKept = this.buffer[0]?.seq ?? this.seq + 1;
    // Events between `after` and the oldest kept one were dropped.
    if (parsed.seq + 1 < oldestKept) {
      return { kind: "resync" };
    }
    return {
      kind: "replay",
      events: this.buffer.filter((e) => e.seq > parsed.seq && e.meetingId === meetingId),
    };
  }

  subscribe(subscriber: LiveSubscriber): () => void {
    this.subscribers.add(subscriber);
    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  /** Close open streams of a revoked token at once (SPEC.md 5.1, issue #19 rule 5). */
  closeForToken(tokenId: string): number {
    return this.closeWhere((s) => s.tokenId === tokenId);
  }

  closeForSession(sessionId: string): number {
    return this.closeWhere((s) => s.sessionId === sessionId);
  }

  closeAll(): void {
    this.closeWhere(() => true);
  }

  get subscriberCount(): number {
    return this.subscribers.size;
  }

  /** Snapshot of subscribers, for periodic revalidation. */
  listSubscribers(): LiveSubscriber[] {
    return [...this.subscribers];
  }

  private closeWhere(predicate: (s: LiveSubscriber) => boolean): number {
    let closed = 0;
    for (const subscriber of [...this.subscribers]) {
      if (predicate(subscriber)) {
        this.subscribers.delete(subscriber);
        subscriber.close();
        closed += 1;
      }
    }
    return closed;
  }
}
