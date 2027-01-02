import type { LiveStatus } from "./liveConnection";

const LABELS: Record<LiveStatus, string> = {
  connected: "Connected",
  reconnecting: "Reconnecting…",
  offline: "Offline — results are not saved",
  signed_out: "Signed out — scan your QR code",
};

/** SPEC.md 6.4 connection indicator: connected / reconnecting / offline, or signed out. */
export function ConnectionIndicator({ status }: { status: LiveStatus }) {
  return (
    <div
      className={`connection-indicator connection-indicator--${status}`}
      role="status"
      aria-live="polite"
      data-testid="connection-indicator"
      data-status={status}
    >
      <span className="connection-indicator__dot" aria-hidden="true" />
      {LABELS[status]}
    </div>
  );
}
