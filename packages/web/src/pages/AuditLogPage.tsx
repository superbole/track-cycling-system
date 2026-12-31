import { FormError } from "../components/FormError";
import {
  ApiErrorResponseSchema,
  AuditListResponseSchema,
  type AuditEntry,
  type AuditListResponse,
} from "@tcs/shared";
import { useEffect, useState } from "react";

type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; data: AuditListResponse }
  | { kind: "denied"; status: 401 | 403; message: string }
  | { kind: "error"; message: string };

function formatState(value: unknown): string {
  if (value === null || value === undefined) {
    return "—";
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function AuditRow({ entry }: { entry: AuditEntry }) {
  return (
    <tr>
      <td>{entry.at}</td>
      <td>
        {entry.actorRole}
        {entry.actorName ? ` · ${entry.actorName}` : ""}
      </td>
      <td>{entry.action}</td>
      <td>
        {entry.entity}/{entry.entityId}
      </td>
      <td className="audit-table__mono">{formatState(entry.before)}</td>
      <td className="audit-table__mono">{formatState(entry.after)}</td>
      <td>{entry.reason ?? "—"}</td>
    </tr>
  );
}

export function AuditLogPage() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const response = await fetch("/api/v1/admin/audit?limit=100");
        if (response.status === 401 || response.status === 403) {
          let message = "Access denied";
          try {
            message = ApiErrorResponseSchema.parse(await response.json()).error.message;
          } catch {
            // Keep the default message when the body is not a structured error.
          }
          if (!cancelled) {
            setState({
              kind: "denied",
              status: response.status,
              message,
            });
          }
          return;
        }
        if (!response.ok) {
          throw new Error(`Audit request failed (${response.status})`);
        }
        const data = AuditListResponseSchema.parse(await response.json());
        if (!cancelled) {
          setState({ kind: "ok", data });
        }
      } catch (error) {
        if (!cancelled) {
          setState({
            kind: "error",
            message: error instanceof Error ? error.message : "Unable to load audit log",
          });
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="shell shell--wide">
      <header className="shell__header">
        <p className="shell__eyebrow">System Admin</p>
        <h1 className="shell__title">Audit log</h1>
        <p className="shell__lede">
          Append-only record of who changed what and when. Visible only to System Admin.
        </p>
        <p className="shell__nav">
          <a href="/admin">Admin home</a>
          {" · "}
          <a href="/admin/login">Sign in</a>
          {" · "}
          <a href="/">Home</a>
        </p>
      </header>

      {state.kind === "loading" ? <p className="status__body">Loading audit entries…</p> : null}

      {state.kind === "denied" ? (
        <section className="status" aria-live="polite">
          <h2 className="status__heading">
            {state.status === 401 ? "Sign in required" : "Not allowed"}
          </h2>
          <p className="status__body status__body--error" data-testid="audit-denied">
            {state.message}
          </p>
          {state.status === 401 ? (
            <p className="shell__nav">
              <a href="/admin/login">System Admin sign in</a>
            </p>
          ) : null}
        </section>
      ) : null}

      {state.kind === "error" ? (
        <section className="status">
          <FormError message={state.message} testId="audit-error" />
        </section>
      ) : null}

      {state.kind === "ok" ? (
        <section className="status" aria-live="polite">
          <h2 className="status__heading">
            {state.data.total === 0
              ? "No audit entries yet"
              : `${state.data.entries.length} of ${state.data.total} entries`}
          </h2>
          {state.data.entries.length > 0 ? (
            <div className="audit-table-wrap">
              <table className="audit-table" data-testid="audit-table">
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Action</th>
                    <th scope="col">Entity</th>
                    <th scope="col">Before</th>
                    <th scope="col">After</th>
                    <th scope="col">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {state.data.entries.map((entry) => (
                    <AuditRow key={entry.id} entry={entry} />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="status__body">
              Entries appear here as officials and admins make changes.
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
