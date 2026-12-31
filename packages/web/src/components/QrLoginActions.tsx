import { useEffect, useRef, useState } from "react";

export type QrLoginActionsProps = {
  loginUrl: string;
  /** Who the link signs in, used in the warning text. */
  who: string;
  /** Set false when the caller shows the sign-in warning once for a group of cards. */
  showWarning?: boolean;
};

/**
 * "Copy link" and "Open on this device" actions shown next to a login QR code.
 * Hidden when printing (buttons are print-hidden by the global print styles).
 */
export function QrLoginActions({ loginUrl, who, showWarning = true }: QrLoginActionsProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  const onCopy = async () => {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(loginUrl);
      setCopied(true);
      if (timer.current) {
        clearTimeout(timer.current);
      }
      timer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  return (
    <div className="qr-actions" data-testid="qr-login-actions">
      <div className="qr-actions__buttons">
        <button
          className="button button--secondary"
          type="button"
          onClick={() => void onCopy()}
          aria-label={`Copy login link for ${who}`}
          data-testid="qr-copy-link"
        >
          Copy link
        </button>
        <a
          className="button button--secondary"
          href={loginUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open login link for ${who} on this device (new tab)`}
          data-testid="qr-open-here"
        >
          Open on this device
        </a>
      </div>
      <p className="status__body qr-actions__status" role="status" data-testid="qr-copy-status">
        {copied ? "Copied" : copyFailed ? "Could not copy. Select the link above instead." : ""}
      </p>
      {showWarning ? (
        <p className="status__body qr-actions__warning" data-testid="qr-sign-in-warning">
          Opening the link signs this browser in as {who}. Use a private window if you want to stay
          signed in as yourself.
        </p>
      ) : null}
    </div>
  );
}
