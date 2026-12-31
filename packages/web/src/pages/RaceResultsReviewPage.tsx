import {
  type AuthMeResponse,
  type Role,
  type RaceResponse,
  type RaceResultRow,
  type RaceResultsResponse,
} from "@tcs/shared";
import { useCallback, useEffect, useState } from "react";
import { fetchAuthMe, fetchRace, fetchRaceResults, isApiError } from "../api";
import { SignOffPanel } from "../components/SignOffPanel";
import { TableScroll } from "../components/TableScroll";
import { effectiveOfficialRoles } from "../lib/entryPermissions";
import { formatWinnerTime, recordCell } from "../lib/recordLabels";
import { disciplineLabel } from "../lib/disciplineLabel";

export type RaceResultsReviewPageProps = {
  meetingId: string;
  raceId: string;
};

type PageState =
  | { kind: "loading" }
  | {
      kind: "ok";
      race: RaceResponse;
      results: RaceResultsResponse;
      roles: Role[];
      notice: string | null;
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

function inScope(auth: AuthMeResponse, meetingId: string): boolean {
  return auth.kind !== "official" || auth.meetingId === meetingId;
}

function place(value: number | null): string {
  return value === null ? "–" : String(value);
}

type ResultsTableProps = {
  testId: string;
  rows: RaceResultRow[];
  showPoints: boolean;
  showRecords: boolean;
  placeColumn: "overall" | "category" | "sub";
};

function ResultsTable({ testId, rows, showPoints, showRecords, placeColumn }: ResultsTableProps) {
  const placeOf = (row: RaceResultRow): number | null =>
    placeColumn === "overall"
      ? row.overallPlace
      : placeColumn === "category"
        ? row.categoryPlace
        : row.subClassificationPlace;
  return (
    <TableScroll>
      <table className="programme-table" data-testid={testId}>
        <thead>
          <tr>
            <th>Place</th>
            <th>No.</th>
            <th>Rider</th>
            {showPoints ? <th>Points</th> : null}
            {showRecords ? <th>Time</th> : null}
            {showRecords ? <th>Record</th> : null}
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td data-label="Place">{place(placeOf(row))}</td>
              <td data-label="No.">{row.raceNumber}</td>
              <td data-label="Rider">
                {row.firstName} {row.lastName}
              </td>
              {showPoints ? <td data-label="Points">{row.totalPoints ?? "–"}</td> : null}
              {showRecords ? <td data-label="Time">{formatWinnerTime(row.winnerTimeMs)}</td> : null}
              {showRecords ? <td data-label="Record">{recordCell(row)}</td> : null}
              <td data-label="Status">{row.status ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** PC review: overall result as ridden plus the split by original category (SPEC.md 6.5 C, 4.6). */
export function RaceResultsReviewPage({ meetingId, raceId }: RaceResultsReviewPageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });

  const load = useCallback(async () => {
    try {
      const auth = await fetchAuthMe();
      if (!inScope(auth, meetingId)) {
        setPage({ kind: "denied", message: "This meeting is outside your session scope." });
        return;
      }
      const [race, results] = await Promise.all([fetchRace(raceId), fetchRaceResults(raceId)]);
      if (race.meetingId !== meetingId) {
        setPage({ kind: "denied", message: "This race is outside your meeting scope." });
        return;
      }
      const roles = effectiveOfficialRoles(auth);
      setPage({ kind: "ok", race, results, roles, notice: null });
    } catch (error) {
      setPage({
        kind: "error",
        message: isApiError(error) ? error.message : "Unable to load results",
      });
    }
  }, [meetingId, raceId]);

  useEffect(() => {
    const run = async () => {
      await load();
    };
    void run();
  }, [load]);

  if (page.kind === "loading") {
    return (
      <div className="shell shell--wide" data-testid="results-review-page">
        <p className="status__body" role="status">
          Loading results…
        </p>
      </div>
    );
  }
  if (page.kind === "denied" || page.kind === "error") {
    return (
      <div className="shell shell--wide" data-testid="results-review-page">
        <p className="status__body status__body--error" role="alert">
          {page.message}
        </p>
      </div>
    );
  }

  const { race, results, roles, notice } = page;
  const showPoints = race.discipline === "points";
  const showRecords = race.discipline === "1500m";
  const { recordCheck } = results;
  const combined = results.categories.length > 1 || race.categories.length > 1;

  return (
    <div className="shell shell--wide" data-testid="results-review-page">
      <header className="shell__header shell__header--compact">
        <h1>
          {race.eventNo} · {disciplineLabel(race.discipline)} · {race.raceGroup}
        </h1>
        <p className="shell__nav shell__nav--compact">
          <a href={`/meetings/${meetingId}/programme`}>Programme</a>
          <span aria-hidden> · </span>
          <a href={`/meetings/${meetingId}/races/${raceId}/start-list`}>Start list</a>
        </p>
      </header>

      {notice ? (
        <p className="status__body status__body--error" role="alert" data-testid="results-notice">
          {notice}
        </p>
      ) : null}

      <SignOffPanel
        race={race}
        results={results}
        roles={roles}
        onChanged={(next) => {
          if (next) {
            setPage({ ...page, results: next.results, notice: next.notice });
          } else {
            void load();
          }
        }}
      />

      {recordCheck.message ? (
        <p className="status__body" role="note" data-testid="record-check-note">
          {recordCheck.message}
        </p>
      ) : null}
      {recordCheck.pendingSignOff ? (
        <p className="status__body" role="status" data-testid="record-pending">
          Record? — awaiting sign-off by the PC or Judge Referee.
        </p>
      ) : null}

      {results.overall.length === 0 ? (
        <p className="status__body" data-testid="results-empty">
          No results yet for this race.
        </p>
      ) : (
        <>
          <section aria-labelledby="results-overall-heading" data-testid="results-overall">
            <h2 id="results-overall-heading">
              {combined ? "Overall (whole field)" : "Overall result"}
            </h2>
            <ResultsTable
              testId="results-overall-table"
              rows={results.overall}
              showPoints={showPoints}
              showRecords={showRecords}
              placeColumn="overall"
            />
          </section>

          {results.categories.map((group) => (
            <section
              key={group.categoryId}
              aria-labelledby={`results-cat-${group.categoryId}`}
              data-testid={`results-category-${group.categoryId}`}
            >
              <h2 id={`results-cat-${group.categoryId}`}>{group.name}</h2>
              <ResultsTable
                testId={`results-category-table-${group.categoryId}`}
                rows={group.results}
                showPoints={showPoints}
                showRecords={showRecords}
                placeColumn="category"
              />
              {group.subClassifications.map((sub) => (
                <div
                  key={sub.categoryId}
                  data-testid={`results-sub-${sub.categoryId}`}
                  aria-labelledby={`results-sub-${sub.categoryId}-heading`}
                  role="group"
                >
                  <h3 id={`results-sub-${sub.categoryId}-heading`}>
                    {sub.name} (sub-classification)
                  </h3>
                  <ResultsTable
                    testId={`results-sub-table-${sub.categoryId}`}
                    rows={sub.results}
                    showPoints={showPoints}
                    showRecords={showRecords}
                    placeColumn="sub"
                  />
                </div>
              ))}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
