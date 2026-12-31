import type { LiveEventData, LiveEventType, LiveSnapshotResponse } from "@tcs/shared";
import { createContext, useContext, useEffect, useRef } from "react";
import type { LiveStatus } from "./liveConnection";

export type LiveUpdate =
  | { kind: "event"; type: LiveEventType; data: LiveEventData }
  | { kind: "snapshot"; snapshot: LiveSnapshotResponse };

export type LiveContextValue = {
  /** `null` when live updates are not running (no meeting, or no EventSource). */
  status: LiveStatus | null;
  /** True while saving must be blocked: the phone is offline (SPEC.md 6.4). */
  writesBlocked: boolean;
  subscribe: (listener: (update: LiveUpdate) => void) => () => void;
};

export const LiveContext = createContext<LiveContextValue>({
  status: null,
  writesBlocked: false,
  subscribe: () => () => undefined,
});

export const OFFLINE_NOT_SAVED_MESSAGE = "Offline — not saved";

export function useLiveStatus(): LiveContextValue {
  return useContext(LiveContext);
}

/**
 * Call `onUpdate` for each live event and each snapshot reload. The handler should
 * refetch server data but must never overwrite an unsaved draft (SPEC.md 6.4).
 */
export function useLiveUpdates(onUpdate: (update: LiveUpdate) => void): void {
  const { subscribe } = useLiveStatus();
  const ref = useRef(onUpdate);
  useEffect(() => {
    ref.current = onUpdate;
  });
  useEffect(() => subscribe((update) => ref.current(update)), [subscribe]);
}
