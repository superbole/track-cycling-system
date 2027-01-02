import type { LiveEventData, LiveEventType, LiveSnapshotResponse } from "@tcs/shared";
import { createContext, useContext, useEffect, useRef } from "react";
import type { LiveStatus } from "./liveConnection";

export type LiveUpdate =
  | { kind: "event"; type: LiveEventType; data: LiveEventData }
  | { kind: "snapshot"; snapshot: LiveSnapshotResponse };

export type LiveContextValue = {
  /** `null` when live updates are not running (no meeting, or no EventSource). */
  status: LiveStatus | null;
  /** True while saving cannot work: the phone is offline (SPEC.md 6.4) or signed out (6.3). */
  writesBlocked: boolean;
  subscribe: (listener: (update: LiveUpdate) => void) => () => void;
};

export const LiveContext = createContext<LiveContextValue>({
  status: null,
  writesBlocked: false,
  subscribe: () => () => undefined,
});

export const OFFLINE_NOT_SAVED_MESSAGE = "Offline — not saved";
export const SIGNED_OUT_NOT_SAVED_MESSAGE = "Signed out — not saved";

/** Why saving is blocked and what to do about it. */
export function blockedWriteMessage(status: LiveStatus | null): string {
  return status === "signed_out"
    ? `${SIGNED_OUT_NOT_SAVED_MESSAGE}. What you entered stays on this screen. Ask the Race Secretary for a new QR code and scan it on this phone.`
    : `${OFFLINE_NOT_SAVED_MESSAGE}. What you entered stays on this screen. Save again once the connection is back.`;
}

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
