import type {
  BackupStatusResponse,
  MeetingResponse,
  OfficialRole,
  WipeResponse,
} from "@tcs/shared";
import { useEffect, useState } from "react";
import {
  fetchAuthMe,
  fetchBackupStatus,
  fetchMeetings,
  fetchSetupStatus,
  isApiError,
  logout,
} from "../api";
import { BackupPanel } from "../components/BackupPanel";
import { DemoRoleBanner } from "../components/DemoRoleBanner";
import { InterruptedRestoreWarning } from "../components/InterruptedRestoreWarning";
import { WipePanel, WipeResult } from "../components/WipePanel";

type State =
  | { kind: "loading" }
  | {
      kind: "ok";
      demoMode: boolean;
      demoRole: OfficialRole | null;
      empty: boolean;
      restoreInterrupted: boolean;
      meetings: Pick<MeetingResponse, "id" | "name">[];
      backup: BackupStatusResponse;
    }
  | { kind: "wiped"; result: WipeResponse }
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
        const backup = await fetchBackupStatus().catch((): BackupStatusResponse => ({
          warnings: [
            {
              code: "backup_failed",
              message:
                "Could not read backup status. Check that backups are reaching the second disk.",
            },
          ],
          lastBackupAt: null,
          lastSecondaryCopyAt: null,
        }));
        // Only for the branding links; the page works without them.
        const meetings = await fetchMeetings().catch(() => []);
        if (!cancelled) {
          setState({
            kind: "ok",
            meetings,
            demoMode: me.demoMode,
            demoRole: me.demoRole,
            empty: status.empty,
            restoreInterrupted: status.restoreInterrupted,
            backup,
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
          First setup, backups, audit log, laptop wipe, and demo role switching (when enabled).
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

      {state.kind === "ok" && state.restoreInterrupted ? <InterruptedRestoreWarning /> : null}

      {state.kind === "ok" ? (
        <BackupPanel
          backup={state.backup}
          onChanged={(backup) =>
            setState((current) => (current.kind === "ok" ? { ...current, backup } : current))
          }
        />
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
            {state.meetings.map((meeting) => (
              <li key={meeting.id}>
                <a href={`/meetings/${meeting.id}/branding`}>Branding: {meeting.name}</a>
              </li>
            ))}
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

      {state.kind === "ok" ? (
        <WipePanel onWiped={(result) => setState({ kind: "wiped", result })} />
      ) : null}

      {state.kind === "wiped" ? <WipeResult result={state.result} /> : null}
    </div>
  );
}
