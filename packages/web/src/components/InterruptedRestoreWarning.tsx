/**
 * Shown to the System Admin while a restore that stopped halfway has left an empty database (#577).
 * Nobody else can be signed in then: every official belongs to a meeting, and there is none.
 */
export function InterruptedRestoreWarning() {
  return (
    <section
      className="status status--warning"
      role="alert"
      data-testid="interrupted-restore-warning"
    >
      <h2 className="status__heading">A restore was interrupted</h2>
      <p>
        The database is empty, but the earlier data is still on this laptop. Do not create a meeting
        or enter anything yet.
      </p>
      <p>
        Run the restore again on the laptop. The server log (<code>docker compose logs tcs</code>)
        names the backup to use, and the System Admin guide explains it under &ldquo;Backup and
        restore&rdquo;. This warning goes away once the data is back.
      </p>
    </section>
  );
}
