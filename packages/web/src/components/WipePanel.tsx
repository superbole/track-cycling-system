import { WIPE_CONFIRMATION_PHRASE, type WipeResponse } from "@tcs/shared";
import { useState, type FormEvent } from "react";
import { isApiError, wipeLaptop } from "../api";
import { InlineError } from "./InlineError";

const REMOVED_LABELS: Record<string, string> = {
  database: "All meetings, riders, entries and results",
  audit_log: "The audit log (a new one starts with this wipe)",
  backups: "The backups on this laptop",
  sessions: "Every login, including yours",
  signing_keys: "The signing keys, so every QR code handed out stops working",
};

/** A refusal changed nothing. Any other failure may have come after data was removed. */
function wipeFailure(error: unknown): string {
  if (isApiError(error) && (error.status < 500 || error.code === "wipe_unavailable")) {
    return error.message;
  }
  return "The wipe was not confirmed. Some or all data may already be gone. Reload this page to see what is left before you try again.";
}

/** Laptop wipe for the System Admin: typed phrase and password again (SPEC.md 5.6, 8.3). */
export function WipePanel({ onWiped }: { onWiped: (result: WipeResponse) => void }) {
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setPhrase("");
    setPassword("");
    setError(null);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (phrase !== WIPE_CONFIRMATION_PHRASE) {
      setError(`Type ${WIPE_CONFIRMATION_PHRASE} exactly, in capitals. Nothing was wiped.`);
      return;
    }
    if (!password) {
      setError("Enter the System Admin password. Nothing was wiped.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onWiped(await wipeLaptop({ confirm: phrase, password }));
    } catch (caught) {
      setPassword("");
      setError(wipeFailure(caught));
      setBusy(false);
    }
  };

  return (
    <section className="status" data-testid="wipe-panel">
      <h2 className="status__heading">Wipe this laptop</h2>
      <p className="status__body">
        Removes every meeting, rider, result and audit entry, the backups on this laptop, and all
        logins. It cannot be undone. Export the results first.
      </p>
      {open ? (
        <form className="form" noValidate onSubmit={(event) => void onSubmit(event)}>
          <label className="form__label" htmlFor="wipe-phrase">
            Type {WIPE_CONFIRMATION_PHRASE}
          </label>
          <input
            id="wipe-phrase"
            className="form__input"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={phrase}
            disabled={busy}
            aria-describedby={error ? "wipe-error" : undefined}
            onChange={(event) => setPhrase(event.target.value)}
          />
          <label className="form__label" htmlFor="wipe-password">
            System Admin password
          </label>
          <input
            id="wipe-password"
            className="form__input"
            type="password"
            autoComplete="off"
            value={password}
            disabled={busy}
            aria-describedby={error ? "wipe-error" : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
          <InlineError id="wipe-error" testId="wipe-error" message={error} />
          <div className="form__row">
            <button
              className="button button--danger"
              type="submit"
              disabled={busy}
              data-testid="wipe-confirm"
            >
              {busy ? "Wiping…" : "Wipe everything"}
            </button>
            <button
              className="button button--secondary"
              type="button"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          className="button button--danger"
          type="button"
          data-testid="wipe-open"
          onClick={() => setOpen(true)}
        >
          Wipe this laptop…
        </button>
      )}
    </section>
  );
}

/** Shown instead of the admin home after a wipe: this session no longer exists. */
export function WipeResult({ result }: { result: WipeResponse }) {
  return (
    <section className="status" role="status" data-testid="wipe-result">
      <h2 className="status__heading">This laptop was wiped</h2>
      <p className="status__body">{new Date(result.wipedAt).toLocaleString()}</p>
      <h3>Removed</h3>
      <ul>
        {result.removed.map((item) => (
          <li key={item}>{REMOVED_LABELS[item] ?? item}</li>
        ))}
      </ul>
      <h3>Not removed: wipe these yourself</h3>
      <ul data-testid="wipe-cannot-reach">
        {result.cannotReach.map((copy) => (
          <li key={copy.kind}>{copy.message}</li>
        ))}
      </ul>
      <p className="status__body">
        Phones and other browsers may still hold unsaved drafts until they are signed out.
      </p>
      {result.restartRequired ? (
        <p className="status__body">
          The server is now shutting down. With Docker Compose it starts again by itself in a few
          seconds. If you started it by hand, start it again.
        </p>
      ) : null}
      <p className="shell__nav">
        <a href="/admin/login">Sign in again</a>
      </p>
    </section>
  );
}
