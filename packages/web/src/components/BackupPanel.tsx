import type { BackupStatusResponse } from "@tcs/shared";
import { useState } from "react";
import { createBackupNow, isApiError } from "../api";
import { InlineError } from "./InlineError";

function localTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "none since the server started";
}

/** Backup health and "Back up now" for the System Admin (SPEC.md 2.4, #43). */
export function BackupPanel({
  backup,
  onChanged,
}: {
  backup: BackupStatusResponse;
  onChanged: (backup: BackupStatusResponse) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onBackup = async () => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await createBackupNow());
    } catch (e) {
      setError(
        isApiError(e) ? e.message : "No answer from the server. Nothing may have been saved.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {backup.warnings.length > 0 ? (
        <section className="status status--warning" role="alert" data-testid="backup-warning">
          <h2 className="status__heading">Backup warning</h2>
          <ul>
            {backup.warnings.map((warning) => (
              <li key={warning.code}>{warning.message}</li>
            ))}
          </ul>
          <p>See the System Admin guide: restore drill and backups.</p>
        </section>
      ) : null}
      <section className="status" data-testid="backup-panel">
        <h2 className="status__heading">Backups</h2>
        <p className="status__body">Last backup: {localTime(backup.lastBackupAt)}</p>
        <p className="status__body">
          Last copy on the second disk: {localTime(backup.lastSecondaryCopyAt)}
        </p>
        <button
          className="button"
          type="button"
          disabled={busy}
          data-testid="backup-now"
          aria-describedby={error ? "backup-error" : undefined}
          onClick={() => void onBackup()}
        >
          {busy ? "Backing up…" : "Back up now"}
        </button>
        <InlineError id="backup-error" message={error} />
      </section>
    </>
  );
}
