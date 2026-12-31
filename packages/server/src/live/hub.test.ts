import { describe, expect, it } from "vitest";
import { LiveHub, parseEventId } from "./hub.js";

describe("LiveHub", () => {
  it("issues increasing ids prefixed with the server id", () => {
    const hub = new LiveHub({ serverId: "abc" });
    expect(hub.lastEventId).toBe("abc-0");
    const a = hub.publish("m1", "race.updated");
    const b = hub.publish("m1", "status.updated", { eventNo: 2 });
    expect([a.id, b.id]).toEqual(["abc-1", "abc-2"]);
    expect(hub.lastEventId).toBe("abc-2");
    expect(parseEventId("abc-2")).toEqual({ serverId: "abc", seq: 2 });
    expect(parseEventId("nonsense")).toBeNull();
  });

  it("replays only later events of the same meeting", () => {
    const hub = new LiveHub({ serverId: "s" });
    hub.publish("m1", "race.updated");
    hub.publish("m2", "race.updated");
    hub.publish("m1", "meeting.updated");
    const result = hub.replayAfter("m1", "s-1");
    expect(result.kind).toBe("replay");
    if (result.kind === "replay") {
      expect(result.events.map((e) => e.id)).toEqual(["s-3"]);
    }
  });

  it("asks for a snapshot when the prefix is unknown (server restarted)", () => {
    const hub = new LiveHub({ serverId: "new" });
    expect(hub.replayAfter("m1", "old-500")).toEqual({ kind: "resync" });
  });

  it("asks for a snapshot when the id is ahead of the server or malformed", () => {
    const hub = new LiveHub({ serverId: "s" });
    hub.publish("m1", "race.updated");
    expect(hub.replayAfter("m1", "s-9")).toEqual({ kind: "resync" });
    expect(hub.replayAfter("m1", "garbage")).toEqual({ kind: "resync" });
  });

  it("asks for a snapshot when the buffer no longer holds the gap", () => {
    const hub = new LiveHub({ serverId: "s", bufferSize: 2 });
    for (let i = 0; i < 5; i += 1) {
      hub.publish("m1", "race.updated");
    }
    expect(hub.replayAfter("m1", "s-1")).toEqual({ kind: "resync" });
    expect(hub.replayAfter("m1", "s-3").kind).toBe("replay");
    expect(hub.replayAfter("m1", "s-5")).toEqual({ kind: "replay", events: [] });
  });

  it("closes streams by token and by session", () => {
    const hub = new LiveHub({ serverId: "s" });
    const closed: string[] = [];
    const sub = (name: string, sessionId: string, tokenId: string | null) =>
      hub.subscribe({
        meetingId: "m1",
        sessionId,
        tokenId,
        send: () => undefined,
        close: () => closed.push(name),
      });
    sub("a1", "sa1", "ta");
    sub("a2", "sa2", "ta");
    sub("b", "sb", "tb");
    expect(hub.closeForToken("ta")).toBe(2);
    expect(closed).toEqual(["a1", "a2"]);
    expect(hub.subscriberCount).toBe(1);
    expect(hub.closeForSession("sb")).toBe(1);
    expect(hub.subscriberCount).toBe(0);
  });
});
