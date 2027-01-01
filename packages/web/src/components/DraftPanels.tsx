import type { ReactNode } from "react";

/** Small "Not saved" marker shown beside anything held only as a phone draft (SPEC.md 6.4). */
export function NotSavedBadge({ testId }: { testId?: string }) {
  return (
    <p className="status__body" role="status" data-testid={testId ?? "draft-not-saved"}>
      <strong>Not saved</strong>
    </p>
  );
}

/**
 * Shown when the server copy moved under a draft (409, reload or live update): the official's
 * draft and the new server copy side by side, and the official chooses which to keep.
 */
export function DraftConflictPanel({
  testId,
  message,
  draft,
  server,
  onKeepDraft,
  onUseServer,
  disabled,
}: {
  testId: string;
  message: string;
  draft: ReactNode;
  server: ReactNode;
  onKeepDraft: () => void;
  onUseServer: () => void;
  disabled?: boolean;
}) {
  return (
    <section className="conflict" data-testid={testId} role="alert">
      <h3 className="status__heading">Changed on the server</h3>
      <p className="status__body">{message}</p>
      <div className="draft-compare">
        <div data-testid={`${testId}-draft`}>
          <h4>Your draft (Not saved)</h4>
          {draft}
        </div>
        <div data-testid={`${testId}-server`}>
          <h4>Server copy</h4>
          {server}
        </div>
      </div>
      <div className="conflict__actions">
        <button
          type="button"
          className="button"
          disabled={disabled}
          data-testid={`${testId}-keep-draft`}
          onClick={onKeepDraft}
        >
          Keep my draft
        </button>{" "}
        <button
          type="button"
          className="button button--secondary"
          disabled={disabled}
          data-testid={`${testId}-use-server`}
          onClick={onUseServer}
        >
          Use server copy
        </button>
      </div>
    </section>
  );
}

/** A save got no answer: the draft is kept and a retry reuses the same idempotency key. */
export function NotConfirmedPanel({
  testId,
  onRetry,
  disabled,
}: {
  testId: string;
  onRetry: () => void;
  disabled?: boolean;
}) {
  return (
    <section className="conflict" data-testid={testId} role="alert">
      <h3 className="status__heading">Not confirmed</h3>
      <p className="status__body">
        No answer from the server, so we do not know if this saved. Your draft is kept. Retrying
        uses the same key, so it cannot save twice.
      </p>
      <button
        type="button"
        className="button"
        disabled={disabled}
        data-testid={`${testId}-retry`}
        onClick={onRetry}
      >
        Retry save
      </button>
    </section>
  );
}
