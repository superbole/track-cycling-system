import type { Role } from "@tcs/shared";
import { useRef, useState, type ReactNode } from "react";
import { isApiError } from "../../api";
import {
  changedByMessage,
  deleteDraft,
  draftKey,
  isNoAnswerError,
  loadDraft,
  saveDraft,
  withSaveTimeout,
} from "../../lib/drafts";
import { resolveIdempotencyKey, type IdempotentWriteBinding } from "../../lib/idempotentWrite";
import { DraftConflictPanel, NotConfirmedPanel, NotSavedBadge } from "../DraftPanels";

/** What every correction on the review screen needs from the page. */
export type CorrectionContext = {
  raceId: string;
  /** PC, and the race still takes result changes. */
  canCorrect: boolean;
  /** Offline: saving is blocked, the draft stays (SPEC.md 6.4). */
  writesBlocked: boolean;
  /** A save started or ended, so the page can tell its own changes from someone else's. */
  onSaving: (saving: boolean) => void;
  /** Reload the page's server copy. */
  onSaved: () => Promise<void>;
};

type Draft<T> = { values: T; reason: string; binding: IdempotentWriteBinding | null };

export type CorrectionFormProps<T> = CorrectionContext & {
  /** Used for the draft key and test ids. */
  id: string;
  buttonLabel: string;
  /** Values to start from: the current server copy. */
  initial: () => T;
  /** The saved resource these values edit (one sprint, one rider, the whole list). */
  resource: {
    key: (values: T) => string;
    /** Server version now; 0 when the resource has none. */
    version: (values: T) => number;
    /** The server copy of the same resource, for the conflict choice. */
    server: (values: T) => T;
    /** Role that saved the server copy, when the server sends it. */
    changedBy?: (values: T) => Role | null | undefined;
  };
  describe: (values: T) => ReactNode;
  /** A message when the values cannot be saved yet. */
  problem: (values: T) => string | null;
  save: (values: T, version: number, reason: string, key: string) => Promise<unknown>;
  children: (values: T, set: (values: T) => void, disabled: boolean) => ReactNode;
};

/**
 * One correction from the PC review screen: the fields, a required reason (audited), and the
 * same draft, conflict and retry rules as the entry screens (SPEC.md 6.4, 6.5 C).
 */
export function CorrectionForm<T>(props: CorrectionFormProps<T>) {
  const { id, raceId, resource, canCorrect, writesBlocked } = props;
  const storageKey = draftKey("correction", id, raceId);
  const [draft, setDraft] = useState<Draft<T> | null>(
    () => loadDraft<Draft<T>>(storageKey)?.values ?? null,
  );
  const [base, setBase] = useState(() => loadDraft<Draft<T>>(storageKey)?.baseVersion ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [notConfirmed, setNotConfirmed] = useState(false);
  const binding = useRef<IdempotentWriteBinding | null>(draft?.binding ?? null);

  if (!canCorrect) {
    return null;
  }

  const store = (next: Draft<T>, version: number) => {
    saveDraft(storageKey, next, version);
    setDraft(next);
    setBase(version);
  };
  const close = () => {
    deleteDraft(storageKey);
    binding.current = null;
    setDraft(null);
    setError(null);
    setConflictMessage(null);
    setNotConfirmed(false);
  };

  if (!draft) {
    return (
      <button
        type="button"
        className="button button--secondary correction__open"
        data-testid={`correct-${id}`}
        onClick={() => {
          const values = props.initial();
          store({ values, reason: "", binding: null }, resource.version(values));
        }}
      >
        {props.buttonLabel}
      </button>
    );
  }

  const { values, reason } = draft;
  const edit = (next: Draft<T>) => {
    setError(null);
    setNotConfirmed(false);
    // Another sprint or rider is another resource, with its own version.
    const moved = resource.key(next.values) !== resource.key(values);
    store(next, moved ? resource.version(next.values) : base);
  };
  const conflict = base !== resource.version(values);
  const problem = props.problem(values);

  const submit = async () => {
    if (writesBlocked) return;
    setBusy(true);
    setError(null);
    setNotConfirmed(false);
    props.onSaving(true);
    try {
      const trimmed = reason.trim();
      binding.current = resolveIdempotencyKey(
        binding.current,
        JSON.stringify([values, trimmed, base]),
      );
      // Kept with the draft: a retry after a reload reuses the key and cannot save twice.
      store({ ...draft, binding: binding.current }, base);
      await withSaveTimeout(props.save(values, base, trimmed, binding.current.key));
      close();
      await props.onSaved();
    } catch (caught) {
      if (isNoAnswerError(caught)) {
        setNotConfirmed(true);
      } else {
        setError(isApiError(caught) ? caught.message : "Could not save. Nothing was changed.");
        if (isApiError(caught) && caught.status === 409) {
          setConflictMessage(caught.message);
          await props.onSaved();
        }
      }
    } finally {
      props.onSaving(false);
      setBusy(false);
    }
  };

  return (
    <form
      className="correction"
      data-testid={`correction-${id}`}
      aria-label={props.buttonLabel}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <NotSavedBadge testId={`correction-${id}-not-saved`} />
      {props.children(values, (next) => edit({ ...draft, values: next }), busy)}
      <label className="correction__field">
        <span>Reason for the correction (kept in the audit log)</span>
        <textarea
          className="form-field__input"
          rows={2}
          maxLength={500}
          value={reason}
          disabled={busy}
          onChange={(event) => edit({ ...draft, reason: event.target.value })}
          data-testid={`correction-${id}-reason`}
        />
      </label>
      {problem ? <p className="status__body">{problem}</p> : null}
      {conflict ? (
        <DraftConflictPanel
          testId={`correction-${id}-conflict`}
          message={changedByMessage(resource.changedBy?.(values), conflictMessage)}
          disabled={busy}
          draft={props.describe(values)}
          server={props.describe(resource.server(values))}
          onKeepDraft={() => {
            setConflictMessage(null);
            setError(null);
            store(draft, resource.version(values));
          }}
          onUseServer={close}
        />
      ) : null}
      {error && !conflict ? (
        <p
          className="status__body status__body--error"
          role="alert"
          data-testid={`correction-${id}-error`}
        >
          {error}
        </p>
      ) : null}
      {notConfirmed ? (
        <NotConfirmedPanel
          testId={`correction-${id}-not-confirmed`}
          disabled={busy || writesBlocked}
          onRetry={() => void submit()}
        />
      ) : null}
      <div className="correction__actions">
        <button
          type="submit"
          className="button"
          disabled={
            busy || writesBlocked || conflict || problem !== null || reason.trim().length === 0
          }
          data-testid={`correction-${id}-save`}
        >
          Save correction
        </button>
        <button
          type="button"
          className="button button--secondary"
          disabled={busy}
          onClick={close}
          data-testid={`correction-${id}-cancel`}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
