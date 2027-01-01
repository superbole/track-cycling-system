import {
  canPerform,
  type AuthMeResponse,
  type EntryPublicResponse,
  type FinishOrderResponse,
  type RaceResponse,
} from "@tcs/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchAuthMe,
  fetchFinishOrder,
  fetchRace,
  fetchStartList,
  isApiError,
  isFinishOrderVersionConflict,
  putFinishOrder,
  putWinnerTime,
  updateRaceStatus,
} from "../api";
import { InlineError } from "../components/InlineError";
import { disciplineLabel } from "../lib/disciplineLabel";
import { effectiveOfficialRoles } from "../lib/entryPermissions";
import {
  addRider,
  formatWinnerTimeInput,
  moveRider,
  parseWinnerTime,
  positionsOf,
  removeRider,
  rowsEqual,
  rowsFromServer,
  toggleDraw,
  toPutEntries,
  type FinishRow,
} from "../lib/finishOrderDraft";
import { resolveIdempotencyKey, type IdempotentWriteBinding } from "../lib/idempotentWrite";

export type RaceFinishOrderPageProps = {
  meetingId: string;
  raceId: string;
};

type Rider = Pick<EntryPublicResponse, "id" | "firstName" | "lastName" | "raceNumber">;

type PageState =
  | { kind: "loading" }
  | {
      kind: "ok";
      auth: AuthMeResponse;
      race: RaceResponse;
      riders: Rider[];
      /** Rider ids that cannot be placed (DNS, WD, DNF and so on). */
      unavailable: Set<string>;
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

const CONFLICT_MESSAGE = "This was changed by another official; reload and check.";

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

function timeFieldsFrom(server: FinishOrderResponse): {
  overall: string;
  categories: Record<string, string>;
} {
  const categories: Record<string, string> = {};
  for (const category of server.winnerTime.categories) {
    categories[category.categoryId] =
      category.timeMs === null ? "" : formatWinnerTimeInput(category.timeMs);
  }
  const overall = server.winnerTime.overall.timeMs;
  return { overall: overall === null ? "" : formatWinnerTimeInput(overall), categories };
}

/**
 * Judge phone screen for Scratch Race and 1500m: tap riders in finishing order,
 * mark draws, enter the winner's time (SPEC.md 6.5 B, 4.3, 4.4, 8.6 examples 3 and 4).
 */
export function RaceFinishOrderPage({ meetingId, raceId }: RaceFinishOrderPageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [server, setServer] = useState<FinishOrderResponse | null>(null);
  const [rows, setRows] = useState<FinishRow[]>([]);
  const [overallText, setOverallText] = useState("");
  const [categoryText, setCategoryText] = useState<Record<string, string>>({});
  const [orderError, setOrderError] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [offerAcknowledge, setOfferAcknowledge] = useState(false);
  const orderBinding = useRef<IdempotentWriteBinding | null>(null);
  const timeBinding = useRef<IdempotentWriteBinding | null>(null);

  const applyServer = useCallback((next: FinishOrderResponse) => {
    setServer(next);
    setRows(rowsFromServer(next.entries));
    const fields = timeFieldsFrom(next);
    setOverallText(fields.overall);
    setCategoryText(fields.categories);
  }, []);

  const load = useCallback(async () => {
    setPage({ kind: "loading" });
    try {
      const auth = await fetchAuthMe();
      const scopedId = resolveMeetingId(auth, meetingId);
      if (!scopedId) {
        setPage({ kind: "denied", message: "This meeting is outside your session scope." });
        return;
      }
      const [race, startList, finishOrder] = await Promise.all([
        fetchRace(raceId),
        fetchStartList(raceId),
        fetchFinishOrder(raceId),
      ]);
      if (race.meetingId !== scopedId) {
        setPage({ kind: "denied", message: "This race is outside your meeting scope." });
        return;
      }
      const unavailable = new Set(
        startList.entries.filter((row) => row.status !== null).map((row) => row.entryId),
      );
      const riders = startList.entries
        .map((row) => row.entry)
        .sort((a, b) => a.raceNumber.localeCompare(b.raceNumber, undefined, { numeric: true }));
      applyServer(finishOrder);
      setPage({ kind: "ok", auth, race, riders, unavailable });
    } catch (error) {
      setPage({
        kind: "error",
        message: isApiError(error) ? error.message : "Unable to load results entry",
      });
    }
  }, [meetingId, raceId, applyServer]);

  useEffect(() => {
    const run = async () => {
      await load();
    };
    void run();
  }, [load]);

  const roles = useMemo(
    () => (page.kind === "ok" ? effectiveOfficialRoles(page.auth) : []),
    [page],
  );

  if (page.kind === "loading") {
    return (
      <div className="shell finish-order" data-testid="finish-order-page">
        <p className="status__body">Loading results entry…</p>
      </div>
    );
  }
  if (page.kind === "denied" || page.kind === "error") {
    return (
      <div className="shell finish-order" data-testid="finish-order-page">
        <p className="status__body status__body--error">{page.message}</p>
      </div>
    );
  }

  const { race, riders, unavailable } = page;
  const supported = race.discipline === "scratch" || race.discipline === "1500m";
  const is1500 = race.discipline === "1500m";
  const combined = race.categories.length > 1;
  const raceLocked = !(race.status === "racing" || race.status === "provisional");
  const canEditOrder = canPerform(roles, "enter_finishing_order");
  const canEditTime = canPerform(
    roles,
    is1500 ? "enter_manual_1500m_times" : "enter_finishing_order",
  );
  const canMoveStatus = canPerform(roles, "move_race_to_racing_or_provisional");
  const riderById = new Map(riders.map((rider) => [rider.id, rider] as const));
  const placed = new Set(rows.map((row) => row.entryId));
  const unplaced = riders.filter((rider) => !placed.has(rider.id) && !unavailable.has(rider.id));
  const positions = positionsOf(rows);
  const serverRows = server ? rowsFromServer(server.entries) : [];
  const orderDirty = !rowsEqual(rows, serverRows);
  const serverFields = server ? timeFieldsFrom(server) : { overall: "", categories: {} };
  const timeDirty =
    overallText !== serverFields.overall ||
    Object.entries(categoryText).some(([id, text]) => text !== (serverFields.categories[id] ?? ""));
  const nameOf = (id: string): string => {
    const rider = riderById.get(id);
    return rider ? `${rider.raceNumber} ${rider.firstName} ${rider.lastName}` : id;
  };

  const handleConflict = (error: unknown, setError: (message: string | null) => void): boolean => {
    if (isFinishOrderVersionConflict(error)) {
      applyServer(error.current);
      setError(CONFLICT_MESSAGE);
      return true;
    }
    return false;
  };

  const saveOrder = async () => {
    if (!server) {
      return;
    }
    setOrderError(null);
    setNotice(null);
    setOfferAcknowledge(false);
    setPending(true);
    try {
      const input = { entries: toPutEntries(rows) };
      const binding = resolveIdempotencyKey(
        orderBinding.current,
        JSON.stringify([input, server.finishOrderVersion]),
      );
      orderBinding.current = binding;
      const saved = await putFinishOrder(raceId, input, binding.key, server.finishOrderVersion);
      orderBinding.current = null;
      applyServer(saved);
      setNotice("Finishing order saved.");
    } catch (error) {
      if (!handleConflict(error, setOrderError)) {
        setOrderError(isApiError(error) ? error.message : "Unable to save finishing order");
      }
    } finally {
      setPending(false);
    }
  };

  const saveTime = async () => {
    if (!server) {
      return;
    }
    setTimeError(null);
    setNotice(null);
    const overallMs = overallText.trim() === "" ? null : parseWinnerTime(overallText);
    if (overallText.trim() !== "" && overallMs === null) {
      setTimeError("Enter the time as m:ss.fff, for example 1:58.420.");
      return;
    }
    const categoryWinners: { categoryId: string; timeMs: number }[] = [];
    for (const [categoryId, text] of Object.entries(categoryText)) {
      if (text.trim() === "") {
        continue;
      }
      const timeMs = parseWinnerTime(text);
      if (timeMs === null) {
        setTimeError("Enter each category time as m:ss.fff, for example 1:58.420.");
        return;
      }
      categoryWinners.push({ categoryId, timeMs });
    }
    setPending(true);
    try {
      const input = { overallMs, ...(combined ? { categoryWinners } : {}) };
      const binding = resolveIdempotencyKey(
        timeBinding.current,
        JSON.stringify([input, server.winnerTimeVersion]),
      );
      timeBinding.current = binding;
      const saved = await putWinnerTime(raceId, input, binding.key, server.winnerTimeVersion);
      timeBinding.current = null;
      applyServer(saved);
      setNotice("Winner's time saved.");
    } catch (error) {
      if (!handleConflict(error, setTimeError)) {
        setTimeError(isApiError(error) ? error.message : "Unable to save winner's time");
      }
    } finally {
      setPending(false);
    }
  };

  const moveToProvisional = async (acknowledgeWarnings: boolean) => {
    setStatusError(null);
    setNotice(null);
    setPending(true);
    try {
      const updated = await updateRaceStatus(
        raceId,
        { status: "provisional", ...(acknowledgeWarnings ? { acknowledgeWarnings: true } : {}) },
        resolveIdempotencyKey(null, `${raceId}-provisional-${race.version}-${acknowledgeWarnings}`)
          .key,
        race.version,
      );
      setPage({ ...page, race: updated });
      setOfferAcknowledge(false);
      setNotice("Race moved to provisional.");
    } catch (error) {
      if (isApiError(error)) {
        setStatusError(error.message);
        setOfferAcknowledge(error.code === "results_incomplete");
      } else {
        setStatusError("Unable to change race status");
      }
    } finally {
      setPending(false);
    }
  };

  const issues = server ? [...server.errors, ...server.warnings] : [];
  const unsaved = orderDirty || timeDirty;

  return (
    <div className="shell finish-order" data-testid="finish-order-page">
      <header className="shell__header shell__header--compact">
        <h1>
          {race.eventNo} · {disciplineLabel(race.discipline)} · {race.raceGroup}
        </h1>
        <p className="shell__nav shell__nav--compact">
          <a href={`/meetings/${meetingId}/programme`}>Programme</a>
          <span aria-hidden> · </span>
          <a href={`/meetings/${meetingId}/races/${raceId}/start-list`}>Start list</a>
          <span aria-hidden> · </span>
          <a href={`/meetings/${meetingId}/races/${raceId}/results`}>Results</a>
        </p>
        <p className="status__body" data-testid="finish-order-race-status">
          Race status: {race.status}
        </p>
      </header>

      {!supported ? (
        <p className="status__body status__body--error" data-testid="finish-order-unsupported">
          This screen is for Scratch Race and 1500 only.
        </p>
      ) : (
        <>
          {raceLocked ? (
            <p className="status__body" data-testid="finish-order-locked">
              Results can be entered once the race is racing, and until it is official.
            </p>
          ) : null}
          {notice ? (
            <p
              className="status__body finish-order__notice"
              role="status"
              data-testid="finish-order-notice"
            >
              {notice}
            </p>
          ) : null}
          {unsaved ? (
            <p className="status__body" data-testid="finish-order-unsaved">
              Not saved yet.
            </p>
          ) : null}

          <section aria-labelledby="finish-order-time-heading" className="finish-order__section">
            <h2 id="finish-order-time-heading">Winner&apos;s time</h2>
            <p className="status__body">
              {is1500
                ? "Required for the 1500 before the race can go to provisional."
                : "Optional for a Scratch Race."}{" "}
              Stopwatch time as m:ss.fff.
            </p>
            <label className="finish-order__field">
              <span>{combined ? "Overall winner" : "Winner"}</span>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="1:58.420"
                value={overallText}
                disabled={!canEditTime || raceLocked || pending}
                onChange={(event) => setOverallText(event.target.value)}
                aria-describedby="finish-order-time-error"
                data-testid="winner-time-input"
              />
            </label>
            {server && server.winnerTime.overall.entryIds.length > 1 ? (
              <p className="status__body" data-testid="winner-time-draw-note">
                Draw for first: both riders get this time.
              </p>
            ) : null}
            {combined && is1500
              ? server?.winnerTime.categories.map((category) => (
                  <label key={category.categoryId} className="finish-order__field">
                    <span>{category.categoryId} winner (optional, information only)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="1:58.420"
                      value={categoryText[category.categoryId] ?? ""}
                      disabled={!canEditTime || raceLocked || pending}
                      onChange={(event) =>
                        setCategoryText({
                          ...categoryText,
                          [category.categoryId]: event.target.value,
                        })
                      }
                      data-testid={`winner-time-category-${category.categoryId}`}
                    />
                  </label>
                ))
              : null}
            <InlineError
              id="finish-order-time-error"
              message={timeError}
              testId="winner-time-error"
            />
            {canEditTime && !raceLocked ? (
              <button
                type="button"
                className="button"
                disabled={pending || !timeDirty}
                onClick={() => void saveTime()}
                data-testid="winner-time-save"
              >
                Save winner&apos;s time
              </button>
            ) : null}
          </section>

          <section aria-labelledby="finish-order-heading" className="finish-order__section">
            <h2 id="finish-order-heading">Finishing order</h2>
            <p className="status__body">
              Tap riders as they finish. Top 3 are needed
              {combined ? "; in a combined race every finisher needs a place" : ""}. Use
              &ldquo;Draw&rdquo; when a rider shares the place above.
            </p>
            {rows.length === 0 ? (
              <p className="status__body" data-testid="finish-order-empty">
                No riders placed yet.
              </p>
            ) : (
              <ol className="finish-order__list" data-testid="finish-order-list">
                {rows.map((row, index) => (
                  <li
                    key={row.entryId}
                    className="finish-order__row"
                    data-testid={`finish-order-row-${row.entryId}`}
                  >
                    <span className="finish-order__place" data-testid="finish-order-place">
                      {positions[index]}
                      {row.tiedWithPrevious || positions[index + 1] === positions[index] ? "=" : ""}
                    </span>
                    <span className="finish-order__name">{nameOf(row.entryId)}</span>
                    {canEditOrder && !raceLocked ? (
                      <span className="finish-order__actions">
                        <button
                          type="button"
                          className="button button--secondary button--small"
                          aria-label={`Move ${nameOf(row.entryId)} up`}
                          disabled={pending || index === 0}
                          onClick={() => setRows(moveRider(rows, row.entryId, -1))}
                        >
                          Up
                        </button>
                        <button
                          type="button"
                          className="button button--secondary button--small"
                          aria-label={`Move ${nameOf(row.entryId)} down`}
                          disabled={pending || index === rows.length - 1}
                          onClick={() => setRows(moveRider(rows, row.entryId, 1))}
                        >
                          Down
                        </button>
                        <button
                          type="button"
                          className="button button--secondary button--small"
                          aria-pressed={row.tiedWithPrevious}
                          aria-label={`Draw with rider above: ${nameOf(row.entryId)}`}
                          disabled={pending || index === 0}
                          onClick={() => setRows(toggleDraw(rows, row.entryId))}
                          data-testid={`finish-order-draw-${row.entryId}`}
                        >
                          Draw
                        </button>
                        <button
                          type="button"
                          className="button button--secondary button--small"
                          aria-label={`Remove ${nameOf(row.entryId)}`}
                          disabled={pending}
                          onClick={() => setRows(removeRider(rows, row.entryId))}
                        >
                          Remove
                        </button>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
            <InlineError id="finish-order-error" message={orderError} testId="finish-order-error" />
            {canEditOrder && !raceLocked ? (
              <button
                type="button"
                className="button"
                disabled={pending || !orderDirty}
                onClick={() => void saveOrder()}
                data-testid="finish-order-save"
              >
                Save finishing order
              </button>
            ) : null}
            {!canEditOrder ? (
              <p className="status__body" data-testid="finish-order-readonly">
                Your role cannot change the finishing order.
              </p>
            ) : null}
          </section>

          {canEditOrder && !raceLocked ? (
            <section aria-labelledby="finish-order-pick-heading" className="finish-order__section">
              <h2 id="finish-order-pick-heading">Riders not placed</h2>
              {unplaced.length === 0 ? (
                <p className="status__body">Every rider is placed.</p>
              ) : (
                <ul className="finish-order__pick" data-testid="finish-order-unplaced">
                  {unplaced.map((rider) => (
                    <li key={rider.id}>
                      <button
                        type="button"
                        className="button button--secondary finish-order__pick-button"
                        disabled={pending}
                        onClick={() => setRows(addRider(rows, rider.id))}
                        data-testid={`finish-order-add-${rider.id}`}
                      >
                        {rider.raceNumber} {rider.firstName} {rider.lastName}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {issues.length > 0 ? (
            <section
              className="status--warning"
              aria-labelledby="finish-order-issues-heading"
              data-testid="finish-order-issues"
            >
              <h2 id="finish-order-issues-heading">Before provisional</h2>
              <ul>
                {server?.errors.map((issue) => (
                  <li key={`e-${issue.code}`}>
                    <strong>Blocks provisional:</strong> {issue.message}
                  </li>
                ))}
                {server?.warnings.map((issue) => (
                  <li key={`w-${issue.code}`}>
                    <strong>Warning:</strong> {issue.message}
                    {issue.entryIds.length > 0
                      ? ` Missing: ${issue.entryIds.map(nameOf).join(", ")}.`
                      : ""}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {canMoveStatus && race.status === "racing" ? (
            <section className="finish-order__section" aria-label="Move to provisional">
              <button
                type="button"
                className="button"
                disabled={pending || unsaved}
                onClick={() => void moveToProvisional(false)}
                data-testid="finish-order-provisional"
              >
                Move to provisional
              </button>
              {unsaved ? <p className="status__body">Save your changes first.</p> : null}
              <InlineError
                id="finish-order-status-error"
                message={statusError}
                testId="finish-order-status-error"
              />
              {offerAcknowledge ? (
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={pending}
                  onClick={() => void moveToProvisional(true)}
                  data-testid="finish-order-provisional-anyway"
                >
                  Move to provisional anyway
                </button>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
