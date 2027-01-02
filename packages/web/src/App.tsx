import type { AuthMeResponse, HealthResponse } from "@tcs/shared";
import { canPerform } from "@tcs/shared";
import { useEffect, useState } from "react";
import { fetchAuthMe, fetchHealth, isApiError } from "./api";
import { AdminHomePage } from "./pages/AdminHomePage";
import { AdminLoginPage } from "./pages/AdminLoginPage";
import { AdminSetupPage } from "./pages/AdminSetupPage";
import { AuditLogPage } from "./pages/AuditLogPage";
import { BrandingPage } from "./pages/BrandingPage";
import { EntriesImportPage } from "./pages/EntriesImportPage";
import { EntriesPage } from "./pages/EntriesPage";
import { LiveScreenPage } from "./pages/LiveScreenPage";
import { OfficialLoginPage } from "./pages/OfficialLoginPage";
import { OfficialsPage } from "./pages/OfficialsPage";
import { PointsRaceEntryPage } from "./pages/PointsRaceEntryPage";
import { ProgrammeImportPage } from "./pages/ProgrammeImportPage";
import { ProgrammePage } from "./pages/ProgrammePage";
import { RaceFinishOrderPage } from "./pages/RaceFinishOrderPage";
import { RaceResultsReviewPage } from "./pages/RaceResultsReviewPage";
import { StartListPage } from "./pages/StartListPage";
import { WorkflowChecklist } from "./components/WorkflowChecklist";
import { loadMeetingWorkflow } from "./lib/meetingWorkflowData";
import { roleDisplayLabel } from "./lib/officialRoleLabels";
import { canBuildProgramme } from "./lib/racePermissions";
import { canManageStartList } from "./lib/startListPermissions";
import type { WorkflowData } from "./lib/workflowGuidance";
import { LiveConnectionProvider } from "./live/LiveConnectionProvider";
import { tryRecordsRoute } from "./recordsAppRoutes";

type ConnectionState =
  { kind: "loading" } | { kind: "ok"; health: HealthResponse } | { kind: "error"; message: string };

function HomePage() {
  const [connection, setConnection] = useState<ConnectionState>({ kind: "loading" });
  const [session, setSession] = useState<AuthMeResponse | null>(null);
  const [workflow, setWorkflow] = useState<WorkflowData | null>(null);

  const workflowMeetingId =
    session?.kind === "official" &&
    (canBuildProgramme(session.roles) || canManageStartList(session.roles))
      ? session.meetingId
      : null;

  useEffect(() => {
    if (!workflowMeetingId) {
      return;
    }
    let cancelled = false;
    loadMeetingWorkflow(workflowMeetingId).then(
      (data) => {
        if (!cancelled) {
          setWorkflow(data);
        }
      },
      () => {
        if (!cancelled) {
          setWorkflow(null);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [workflowMeetingId]);

  const [sessionUnconfirmed, setSessionUnconfirmed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Generation counter: a slow recheck that lands after a newer one started must not overwrite it.
    let generation = 0;

    const check = async () => {
      generation += 1;
      const mine = generation;
      const isCurrent = () => !cancelled && mine === generation;
      try {
        const health = await fetchHealth();
        if (isCurrent()) {
          setConnection({ kind: "ok", health });
        }
        try {
          const me = await fetchAuthMe();
          if (isCurrent()) {
            setSession(me);
            setSessionUnconfirmed(false);
          }
        } catch (error) {
          if (isCurrent()) {
            if (isApiError(error) && error.status === 401) {
              setSession(null);
              setSessionUnconfirmed(false);
            } else {
              setSessionUnconfirmed(true);
            }
          }
        }
      } catch (error) {
        if (isCurrent()) {
          setSessionUnconfirmed(true);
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

  const showImportLink =
    session?.kind === "official" && canPerform(session.roles, "import_entries_or_records");
  const showBrandingLink =
    session?.kind === "official" && canPerform(session.roles, "manage_meeting_branding");
  const showOfficialsLink =
    session?.kind === "official" && canPerform(session.roles, "manage_officials_and_qr");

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

      {session?.kind === "official" ? (
        <section className="status">
          <h2 className="status__heading">Your session</h2>
          {sessionUnconfirmed ? (
            <p
              className="status__body status__body--error"
              role="alert"
              data-testid="session-unconfirmed"
            >
              Offline or session not confirmed. Showing your last known session; it could not be
              rechecked with the server.
            </p>
          ) : null}
          <p className="status__body">
            Signed in to <strong>{session.name ?? "Official"}</strong> (
            {session.roles.map(roleDisplayLabel).join(", ")})
          </p>
          <p className="shell__nav">
            <a href={`/meetings/${session.meetingId}/entries`}>Entries</a>
            {" · "}
            <a href={`/meetings/${session.meetingId}/programme`}>Programme</a>
            {showOfficialsLink ? (
              <>
                {" · "}
                <a href={`/meetings/${session.meetingId}/officials`}>Officials &amp; QR</a>
              </>
            ) : null}
            {showBrandingLink ? (
              <>
                {" · "}
                <a href={`/meetings/${session.meetingId}/branding`}>Branding</a>
              </>
            ) : null}
            {showImportLink ? (
              <>
                {" · "}
                <a href={`/meetings/${session.meetingId}/entries/import`}>Import CSV</a>
                {" · "}
                <a href={`/meetings/${session.meetingId}/records`}>Records</a>
              </>
            ) : null}
          </p>
        </section>
      ) : null}

      {workflowMeetingId && workflow ? <WorkflowChecklist data={workflow} /> : null}
    </div>
  );
}

function currentPathname(): string {
  if (typeof window === "undefined") {
    return "/";
  }
  return window.location.pathname;
}

function matchEntriesImportMeetingId(pathname: string): string | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/entries\/import\/?$/);
  return match?.[1] ?? null;
}

function matchEntriesMeetingId(pathname: string): string | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/entries\/?$/);
  return match?.[1] ?? null;
}

function matchProgrammeMeetingId(pathname: string): string | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/programme\/?$/);
  return match?.[1] ?? null;
}

function matchProgrammeImportMeetingId(pathname: string): string | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/programme\/import\/?$/);
  return match?.[1] ?? null;
}

function matchOfficialsMeetingId(pathname: string): string | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/officials\/?$/);
  return match?.[1] ?? null;
}

function matchBrandingMeetingId(pathname: string): string | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/branding\/?$/);
  return match?.[1] ?? null;
}

function matchStartListRoute(pathname: string): { meetingId: string; raceId: string } | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/races\/([^/]+)\/start-list\/?$/);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return { meetingId: match[1], raceId: match[2] };
}

function matchLiveMeetingId(pathname: string): string | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/live\/?$/);
  return match?.[1] ?? null;
}

function liveEventNo(): number | undefined {
  const raw = new URLSearchParams(window.location.search).get("event");
  const n = raw === null ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

function matchResultsRoute(pathname: string): { meetingId: string; raceId: string } | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/races\/([^/]+)\/results\/?$/);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return { meetingId: match[1], raceId: match[2] };
}

function matchFinishOrderRoute(pathname: string): { meetingId: string; raceId: string } | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/races\/([^/]+)\/finish-order\/?$/);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return { meetingId: match[1], raceId: match[2] };
}

function matchPointsEntryRoute(pathname: string): { meetingId: string; raceId: string } | null {
  const match = pathname.match(/^\/meetings\/([^/]+)\/races\/([^/]+)\/points-entry\/?$/);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return { meetingId: match[1], raceId: match[2] };
}

function AppRoutes() {
  const pathname = currentPathname();
  const recordsPage = tryRecordsRoute(pathname);
  if (recordsPage) {
    return recordsPage;
  }
  const liveMeetingId = matchLiveMeetingId(pathname);
  if (liveMeetingId) {
    return <LiveScreenPage meetingId={liveMeetingId} eventNo={liveEventNo()} />;
  }
  const importMeetingId = matchEntriesImportMeetingId(pathname);
  if (importMeetingId) {
    return <EntriesImportPage meetingId={importMeetingId} />;
  }
  const entriesMeetingId = matchEntriesMeetingId(pathname);
  if (entriesMeetingId) {
    return <EntriesPage meetingId={entriesMeetingId} />;
  }
  const programmeImportMeetingId = matchProgrammeImportMeetingId(pathname);
  if (programmeImportMeetingId) {
    return <ProgrammeImportPage meetingId={programmeImportMeetingId} />;
  }
  const programmeMeetingId = matchProgrammeMeetingId(pathname);
  if (programmeMeetingId) {
    return <ProgrammePage meetingId={programmeMeetingId} />;
  }
  const officialsMeetingId = matchOfficialsMeetingId(pathname);
  if (officialsMeetingId) {
    return <OfficialsPage meetingId={officialsMeetingId} />;
  }
  const brandingMeetingId = matchBrandingMeetingId(pathname);
  if (brandingMeetingId) {
    return <BrandingPage meetingId={brandingMeetingId} />;
  }
  const startListRoute = matchStartListRoute(pathname);
  if (startListRoute) {
    return <StartListPage meetingId={startListRoute.meetingId} raceId={startListRoute.raceId} />;
  }
  const finishOrderRoute = matchFinishOrderRoute(pathname);
  if (finishOrderRoute) {
    return (
      <RaceFinishOrderPage
        meetingId={finishOrderRoute.meetingId}
        raceId={finishOrderRoute.raceId}
      />
    );
  }
  const pointsEntryRoute = matchPointsEntryRoute(pathname);
  if (pointsEntryRoute) {
    return (
      <PointsRaceEntryPage
        meetingId={pointsEntryRoute.meetingId}
        raceId={pointsEntryRoute.raceId}
      />
    );
  }
  const resultsRoute = matchResultsRoute(pathname);
  if (resultsRoute) {
    return (
      <RaceResultsReviewPage meetingId={resultsRoute.meetingId} raceId={resultsRoute.raceId} />
    );
  }
  if (pathname === "/login" || pathname.startsWith("/login/")) {
    return <OfficialLoginPage />;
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

function matchMeetingId(pathname: string): string | null {
  const match = /^\/meetings\/([^/]+)(?:\/|$)/.exec(pathname);
  return match?.[1] ?? null;
}

/** Meeting pages share one live connection and the SPEC.md 6.4 indicator. */
export function App() {
  const meetingId = matchMeetingId(currentPathname());
  return (
    <LiveConnectionProvider key={meetingId} meetingId={meetingId}>
      <AppRoutes />
    </LiveConnectionProvider>
  );
}
