import type { BackupWarning, OfficialRole } from "@tcs/shared";
import { useEffect, useState } from "react";
import { fetchAuthMe, fetchBackupStatus, fetchSetupStatus, isApiError, logout } from "../api";
import { DemoRoleBanner } from "../components/DemoRoleBanner";

type State =
  | { kind: "loading" }
  | {
      kind: "ok";
      demoMode: boolean;
      demoRole: OfficialRole | null;
      empty: boolean;
      backupWarnings: BackupWarning[];
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

export function AdminHomePage() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const me = await fetchAuthMe();
        if (me.kind !== "system_admin") {
          if (!cancelled) {
            setState({ kind: "denied", message: "System Admin access required" });
          }
          return;
        }
        const status = await fetchSetupStatus();
        // A failed status read must not hide the admin actions; show a warning instead.
        const backupWarnings = await fetchBackupStatus().then(
          (backup) => backup.warnings,
          (): BackupWarning[] => [
            {
              code: "backup_failed",
              message:
                "Could not read backup status. Check that backups are reaching the second disk.",
            },
          ],
        );
        if (!cancelled) {
          setState({
            kind: "ok",
            demoMode: me.demoMode,
            demoRole: me.demoRole,
            empty: status.empty,
            backupWarnings,
          });
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        if (isApiError(error) && (error.status === 401 || error.status === 403)) {
          setState({ kind: "denied", message: error.message });
          return;
        }
        setState({
          kind: "error",
          message: isApiError(error) ? error.message : "Unable to load admin session",
        });
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const onLogout = async () => {
    try {
      await logout();
    } finally {
      window.location.assign("/admin/login");
    }
  };

  return (
    <div className="shell">
      {state.kind === "ok" && state.demoMode ? (
        <DemoRoleBanner
          demoRole={state.demoRole}
          onChanged={(demoRole) => setState({ ...state, demoRole })}
        />
      ) : null}

      <header className="shell__header">
        <p className="shell__eyebrow">System Admin</p>
        <h1 className="shell__title">Admin home</h1>
        <p className="shell__lede">
          First setup, audit log, and demo role switching (when enabled).
        </p>
      </header>

      {state.kind === "loading" ? <p className="status__body">Checking session…</p> : null}

      {state.kind === "denied" ? (
        <section className="status">
          <p className="status__body status__body--error" data-testid="admin-home-denied">
            {state.message}
          </p>
          <p className="shell__nav">
            <a href="/admin/login">Sign in</a>
          </p>
        </section>
      ) : null}

      {state.kind === "error" ? (
        <p className="status__body status__body--error" data-testid="admin-home-error">
          {state.message}
        </p>
      ) : null}

      {state.kind === "ok" && state.backupWarnings.length > 0 ? (
        <section className="status status--warning" role="alert" data-testid="backup-warning">
          <h2 className="status__heading">Backup warning</h2>
          <ul>
            {state.backupWarnings.map((warning) => (
              <li key={warning.code}>{warning.message}</li>
            ))}
          </ul>
          <p>See the System Admin guide: restore drill and backups.</p>
        </section>
      ) : null}

      {state.kind === "ok" ? (
        <section className="status">
          <h2 className="status__heading">Actions</h2>
          <ul className="admin-links">
            <li>
              <a href="/admin/setup">
                {state.empty ? "First-run setup (empty system)" : "Meeting & official setup"}
              </a>
            </li>
            <li>
              <a href="/admin/audit">Audit log</a>
            </li>
          </ul>
          <button
            className="button button--secondary"
            type="button"
            onClick={() => void onLogout()}
          >
            Sign out
          </button>
        </section>
      ) : null}
    </div>
  );
}
