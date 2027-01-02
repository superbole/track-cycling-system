import type { LiveDisplayResponse, LiveDisplayRow } from "@tcs/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchLiveDisplay, isApiError } from "../api";
import { LiveBrandHeader, LiveSponsorStrip } from "../components/LiveBranding";
import { useLiveStatus, useLiveUpdates } from "../live/liveContext";
import { disciplineLabel, raceStatusLabel } from "../lib/disciplineLabel";
import {
  distanceLabel,
  liveBanner,
  positionLabel,
  recordRow,
  winnerTimeMs,
} from "../lib/liveDisplay";
import {
  NEXT_RACES_LINE_FROM_ROWS,
  PAGE_ROTATE_MS,
  paginateTables,
  useBigScreen,
  useFittedPageSize,
  useRotatingPage,
} from "../lib/livePaging";
import { formatWinnerTime, recordCell } from "../lib/recordLabels";

export type LiveScreenPageProps = {
  meetingId: string;
  /** Pin one race by programme number (default: the current race). */
  eventNo?: number | undefined;
};

/** Safety net when the stream is down: reload this often (SPEC.md 6.3 fallback). */
const POLL_MS = 15_000;

function RowsTable({
  rows,
  points,
  caption,
}: {
  rows: LiveDisplayRow[];
  points: boolean;
  caption: string;
}) {
  return (
    <table className="live-table" data-testid="live-table">
      <caption className="live-table__caption">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Pos</th>
          <th scope="col">No.</th>
          <th scope="col">Rider</th>
          <th scope="col" className="live-table__wide">
            Category
          </th>
          <th scope="col" className="live-table__wide">
            Province / club
          </th>
          {points ? (
            <>
              <th scope="col">Pts</th>
              <th scope="col" className="live-table__wide">
                Last sprint
              </th>
            </>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.raceNumber}-${row.name}`}>
            <td className="live-table__pos">{positionLabel(row)}</td>
            <td>{row.raceNumber}</td>
            <th scope="row" className="live-table__name">
              {row.name}
              <span className="live-table__sub">
                {[row.categoryName, row.provinceOrClub].filter(Boolean).join(" · ")}
              </span>
            </th>
            <td className="live-table__wide">{row.categoryName}</td>
            <td className="live-table__wide">{row.provinceOrClub}</td>
            {points ? (
              <>
                <td className="live-table__pts">{row.totalPoints ?? 0}</td>
                <td className="live-table__wide">
                  {row.lastSprintPoints === null ? "" : `+${row.lastSprintPoints}`}
                </td>
              </>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Combined live screen for the commentator and spectators (SPEC.md 6.5 D). Read-only. */
export function LiveScreenPage({ meetingId, eventNo }: LiveScreenPageProps) {
  const [data, setData] = useState<LiveDisplayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { status } = useLiveStatus();

  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    fetchLiveDisplay(meetingId, eventNo)
      .then((next) => {
        if (!cancelled) {
          setData(next);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(
            isApiError(e) && e.status === 401
              ? "Sign in with the live-screen link or QR to view results."
              : "Could not load results. Retrying…",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [meetingId, eventNo, reloads]);

  // Any event or reload means something changed: refetch (never keep stale tables).
  useLiveUpdates(reload);

  // Poll only while the stream is not connected.
  useEffect(() => {
    if (status === "connected") {
      return;
    }
    const timer = window.setInterval(reload, POLL_MS);
    return () => window.clearInterval(timer);
  }, [status, reload]);

  const race = data?.race ?? null;
  const banner = race ? liveBanner(race.status, race.cancelReason) : null;
  const isPoints = race?.discipline === "points";
  const time = race && !isPoints ? winnerTimeMs(race.overall) : null;
  const record = race ? recordRow(race.overall) : undefined;

  // Big screen: rotate through pages so every rider shows without scrolling. Phones scroll.
  const bigScreen = useBigScreen();
  const tables =
    race && race.status !== "cancelled" && race.overall.length > 0
      ? race.categoryGroups
        ? race.categoryGroups.map((g) => ({ key: g.categoryId, caption: g.name, rows: g.rows }))
        : [
            {
              key: "overall",
              caption: race.categories.length > 1 ? "Overall order" : "Order",
              rows: race.overall,
            },
          ]
      : [];
  const screenRef = useRef<HTMLElement>(null);
  const pageSize = useFittedPageSize(
    screenRef,
    bigScreen,
    data,
    tables.length === 1 ? tables[0]!.rows.length : null,
  );
  const pages = paginateTables(tables, bigScreen ? pageSize : Number.MAX_SAFE_INTEGER);
  const pageIndex = useRotatingPage(pages.length, bigScreen, PAGE_ROTATE_MS);
  const paged = bigScreen && pages.length > 1;
  const visible = paged ? [pages[pageIndex]!] : pages;

  // Long results leave room for one line of next races on a 1080p screen (#526).
  const nextOnOneLine =
    bigScreen && pages.some((page) => page.rows.length >= NEXT_RACES_LINE_FROM_ROWS);

  const sponsors = data?.branding.sponsors ?? [];

  return (
    <main
      ref={screenRef}
      className={sponsors.length > 0 ? "live live--sponsored" : "live"}
      data-testid="live-screen"
    >
      <LiveBrandHeader
        branding={data?.branding}
        meetingName={data?.meetingName ?? "Live results"}
      />
      <header className="live__header">
        {race ? (
          <>
            <h1 className="live__race" data-testid="live-race-title">
              {disciplineLabel(race.discipline)} · {race.raceGroup}
            </h1>
            <p className="live__meta" data-testid="live-race-meta">
              Event {race.eventNo} · {distanceLabel(race)}
              {race.round ? ` · ${race.round}` : ""} · {raceStatusLabel(race.status)}
            </p>
          </>
        ) : (
          <h1 className="live__race">No race to show yet</h1>
        )}
      </header>

      {banner ? (
        <p
          className={`live__banner live__banner--${banner.tone}`}
          role="status"
          data-testid="live-banner"
        >
          {banner.text}
        </p>
      ) : null}

      {error ? (
        <p className="live__notice" role="alert" data-testid="live-error">
          {error}
        </p>
      ) : null}

      {record ? (
        <p className="live__record" role="note" data-testid="live-record">
          {recordCell(record)}
          {record.winnerTimeMs !== null ? ` · ${formatWinnerTime(record.winnerTimeMs)}` : ""}
        </p>
      ) : null}

      {race?.recordCheckMessage ? (
        <p className="live__note" data-testid="live-record-check">
          {race.recordCheckMessage}
        </p>
      ) : null}

      {race ? (
        <section className="live__panel" aria-label="Results">
          {isPoints ? (
            <p className="live__sprint" data-testid="live-sprint">
              {race.sprintNo !== null
                ? `After sprint ${race.sprintNo}${race.sprintCount ? ` of ${race.sprintCount}` : ""}`
                : "No sprint scored yet"}
            </p>
          ) : null}
          {time !== null ? (
            <p className="live__time" data-testid="live-winner-time">
              Winner’s time {formatWinnerTime(time)}
            </p>
          ) : null}
          {race.status === "cancelled" ? null : race.overall.length === 0 ? (
            <p className="live__empty" data-testid="live-empty">
              Results will appear here as soon as they are entered.
            </p>
          ) : (
            <>
              {visible.map((page) => (
                <RowsTable
                  key={page.key}
                  rows={page.rows}
                  points={isPoints}
                  caption={page.caption}
                />
              ))}
              {paged ? (
                <p className="live__page" data-testid="live-page-indicator" aria-live="off">
                  Page {pageIndex + 1} of {pages.length}
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      <section
        className={`live__panel${nextOnOneLine ? " live__panel--line" : ""}`}
        aria-label="Next races"
      >
        <h2 className="live__heading">Next races</h2>
        {data && data.nextRaces.length > 0 ? (
          <ol className="live__next" data-testid="live-next">
            {data.nextRaces.map((next) => (
              <li key={next.eventNo}>
                <strong>Event {next.eventNo}</strong> {disciplineLabel(next.discipline)} ·{" "}
                {next.raceGroup}
                {next.round ? ` · ${next.round}` : ""}
                {next.startTime ? ` · ${next.startTime}` : ""}
              </li>
            ))}
          </ol>
        ) : (
          <p className="live__empty" data-testid="live-next-empty">
            No more races scheduled.
          </p>
        )}
      </section>

      <LiveSponsorStrip sponsors={sponsors} />
    </main>
  );
}
