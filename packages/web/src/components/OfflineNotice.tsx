import { blockedWriteMessage, useLiveStatus } from "../live/liveContext";

/**
 * SPEC.md 6.4: while the phone is offline or signed out, saving is blocked and the screen says so, rather
 * than queueing the write silently. Drafts stay on the screen.
 */
export function OfflineNotice() {
  const { writesBlocked, status } = useLiveStatus();
  if (!writesBlocked) {
    return null;
  }
  return (
    <p className="offline-banner" role="alert" data-testid="offline-not-saved">
      {blockedWriteMessage(status)}
    </p>
  );
}
