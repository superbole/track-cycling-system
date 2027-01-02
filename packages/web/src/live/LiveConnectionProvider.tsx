import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConnectionIndicator } from "./ConnectionIndicator";
import { createLiveConnection, type LiveStatus } from "./liveConnection";
import { LiveContext, type LiveContextValue, type LiveUpdate } from "./liveContext";

export function LiveConnectionProvider({
  meetingId,
  children,
}: {
  meetingId: string | null;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const listeners = useRef(new Set<(update: LiveUpdate) => void>());

  useEffect(() => {
    if (!meetingId || typeof EventSource === "undefined") {
      return;
    }
    const emit = (update: LiveUpdate): void => {
      for (const listener of [...listeners.current]) {
        listener(update);
      }
    };
    const connection = createLiveConnection({
      meetingId,
      onStatus: setStatus,
      onEvent: (type, data) => emit({ kind: "event", type, data }),
      onSnapshot: (snapshot) => emit({ kind: "snapshot", snapshot }),
    });
    connection.start();
    const onVisible = (): void => {
      if (document.visibilityState === "visible") {
        connection.checkNow();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", connection.checkNow);
    window.addEventListener("offline", connection.checkNow);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", connection.checkNow);
      window.removeEventListener("offline", connection.checkNow);
      connection.stop();
    };
  }, [meetingId]);

  const value = useMemo<LiveContextValue>(
    () => ({
      status,
      writesBlocked: status === "offline" || status === "signed_out",
      subscribe: (listener) => {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    }),
    [status],
  );

  return (
    <LiveContext.Provider value={value}>
      {status ? <ConnectionIndicator status={status} /> : null}
      {children}
    </LiveContext.Provider>
  );
}
