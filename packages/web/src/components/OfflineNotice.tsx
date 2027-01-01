import { OFFLINE_NOT_SAVED_MESSAGE, useLiveStatus } from "../live/liveContext";

/**
 * SPEC.md 6.4: while the phone is offline, saving is blocked and the screen says so, rather
 * than queueing the write silently. Drafts stay on the screen.
 */
export function OfflineNotice() {
  const { writesBlocked } = useLiveStatus();
  if (!writesBlocked) {
    return null;
  }
  return (
    <p className="offline-banner" role="alert" data-testid="offline-not-saved">
      {OFFLINE_NOT_SAVED_MESSAGE}. What you entered stays on this screen. Save again once the
      connection is back.
    </p>
  );
}
