import type { HealthResponse } from "@tcs/shared";
import { useEffect, useState } from "react";
import { fetchHealth } from "./api";
import { AdminHomePage } from "./pages/AdminHomePage";
import { AdminLoginPage } from "./pages/AdminLoginPage";
import { AdminSetupPage } from "./pages/AdminSetupPage";
import { AuditLogPage } from "./pages/AuditLogPage";
import { EntriesImportPage } from "./pages/EntriesImportPage";
import { LoginPage } from "./pages/LoginPage";

type ConnectionState =
  { kind: "loading" } | { kind: "ok"; health: HealthResponse } | { kind: "error"; message: string };

function HomePage() {
  const [connection, setConnection] = useState<ConnectionState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      try {
        const health = await fetchHealth();
        if (!cancelled) {
          setConnection({ kind: "ok", health });
        }
      } catch (error) {
        if (!cancelled) {
          setConnection({
            kind: "error",
            message: error instanceof Error ? error.message : "Unable to reach the server",
          });
        }
      }
    };

    void check();
    const timer = window.setInterval(() => {
      void check();
    }, 15_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <div className="shell">
      <header className="shell__header">
        <p className="shell__eyebrow">Officials' App</p>
        <h1 className="shell__title">Track Cycling System</h1>
        <p className="shell__lede">Venue results entry and live display for track officials.</p>
        <p className="shell__nav">
          <a href="/admin/login">System Admin sign in</a>
          {" · "}
          <a href="/admin">Admin home</a>
          {" · "}
          <a href="/admin/audit">Audit log</a>
        </p>
      </header>

      <section className="status" aria-live="polite">
        <h2 className="status__heading">Server connection</h2>
        {connection.kind === "loading" ? (
          <p className="status__body">Checking API health…</p>
        ) : null}
        {connection.kind === "ok" ? (
          <dl className="status__grid">
            <div>
              <dt>Status</dt>
              <dd data-testid="health-status">{connection.health.status}</dd>
            </div>
            <div>
              <dt>Version</dt>
              <dd data-testid="health-version">{connection.health.version}</dd>
            </div>
            <div>
              <dt>Uptime</dt>
              <dd data-testid="health-uptime">{connection.health.uptime.toFixed(1)}s</dd>
            </div>
          </dl>
        ) : null}
        {connection.kind === "error" ? (
          <p className="status__body status__body--error" data-testid="health-error">
            {connection.message}
          </p>
        ) : null}
      </section>
    </div>
  );
}

function currentPathname(): string {
  if (typeof window === "undefined") {
    return "/";
  }
  return window.location.pathname;
}

export function App() {
  const pathname = currentPathname();
  if (pathname === "/login" || pathname.startsWith("/login/")) {
    return <LoginPage />;
  }
  if (pathname === "/entries/import" || pathname.startsWith("/entries/import/")) {
    return <EntriesImportPage />;
  }
  if (pathname === "/admin/login" || pathname.startsWith("/admin/login/")) {
    return <AdminLoginPage />;
  }
  if (pathname === "/admin/setup" || pathname.startsWith("/admin/setup/")) {
    return <AdminSetupPage />;
  }
  if (pathname === "/admin/audit" || pathname.startsWith("/admin/audit/")) {
    return <AuditLogPage />;
  }
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return <AdminHomePage />;
  }
  return <HomePage />;
}
