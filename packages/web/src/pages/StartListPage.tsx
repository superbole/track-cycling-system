import {
  RIDER_STATUS_CODES,
  type AuthMeResponse,
  type RaceResponse,
  type StartListEntryOfficial,
  type StartListResponse,
  type StartSide,
} from "@tcs/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  closeStartList,
  fetchAuthMe,
  fetchRace,
  fetchStartList,
  isApiError,
  isStartListVersionConflict,
  openStartList,
  putStartList,
  updateStartListRiderStatus,
} from "../api";
import { DemoRoleBanner } from "../components/DemoRoleBanner";
import {
  canChangeRiderStatus,
  canCloseOrOpenStartList,
  canEditStartListRows,
  canManageStartList,
} from "../lib/startListPermissions";
import { effectiveOfficialRoles } from "../lib/entryPermissions";
import {
  clearIdempotentWriteBinding,
  resolveIdempotencyKey,
  type IdempotentWriteBinding,
} from "../lib/idempotentWrite";

export type StartListPageProps = {
  meetingId: string;
  raceId: string;
};

type PageState =
  | { kind: "loading" }
  | {
      kind: "ok";
      auth: AuthMeResponse;
      race: RaceResponse;
      startList: StartListResponse;
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

function riderLabel(row: StartListEntryOfficial): string {
  return `#${row.entry.raceNumber} ${row.entry.firstName} ${row.entry.lastName}`;
}

function draftFromStartList(startList: StartListResponse): {
  positions: Record<string, number>;
  sides: Record<string, StartSide | null>;
} {
  const positions: Record<string, number> = {};
  const sides: Record<string, StartSide | null> = {};
  for (const row of startList.entries) {
    if ("csaId" in row.entry) {
      positions[row.entryId] = row.startPosition;
      sides[row.entryId] = row.startSide;
    }
  }
  return { positions, sides };
}

const STATUS_VERSION_CONFLICT_MESSAGE =
  "This start list was updated elsewhere (for example after a reorder). Reload the list below and try your status change again.";

export function StartListPage({ meetingId, raceId }: StartListPageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [draftPositions, setDraftPositions] = useState<Record<string, number>>({});
  const [draftSides, setDraftSides] = useState<Record<string, StartSide | null>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const idempotencyBindingRef = useRef<IdempotentWriteBinding | null>(null);

  const load = useCallback(async () => {
    setPage({ kind: "loading" });
    try {
      const auth = await fetchAuthMe();
      const scopedId = resolveMeetingId(auth, meetingId);
      if (!scopedId) {
        setPage({ kind: "denied", message: "This meeting is outside your session scope." });
        return;
      }
      const [race, startList] = await Promise.all([fetchRace(raceId), fetchStartList(raceId)]);
      if (race.meetingId !== scopedId) {
        setPage({ kind: "denied", message: "This race is outside your meeting scope." });
        return;
      }
      const draft = draftFromStartList(startList);
      setDraftPositions(draft.positions);
      setDraftSides(draft.sides);
      setPage({ kind: "ok", auth, race, startList });
    } catch (error) {
      setPage({
        kind: "error",
        message: isApiError(error) ? error.message : "Unable to load start list",
      });
    }
  }, [meetingId, raceId]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setPage({ kind: "loading" });
      try {
        const auth = await fetchAuthMe();
        if (cancelled) {
          return;
        }
        const scopedId = resolveMeetingId(auth, meetingId);
        if (!scopedId) {
          setPage({ kind: "denied", message: "This meeting is outside your session scope." });
          return;
        }
        const [race, startList] = await Promise.all([fetchRace(raceId), fetchStartList(raceId)]);
        if (cancelled) {
          return;
        }
        if (race.meetingId !== scopedId) {
          setPage({ kind: "denied", message: "This race is outside your meeting scope." });
          return;
        }
        const draft = draftFromStartList(startList);
        setDraftPositions(draft.positions);
        setDraftSides(draft.sides);
        setPage({ kind: "ok", auth, race, startList });
      } catch (error) {
        if (!cancelled) {
          setPage({
            kind: "error",
            message: isApiError(error) ? error.message : "Unable to load start list",
          });
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [meetingId, raceId]);

  const roles = useMemo(
    () => (page.kind === "ok" ? effectiveOfficialRoles(page.auth) : []),
    [page],
  );

  const canManage = canManageStartList(roles);
  const canEditRows =
    page.kind === "ok" &&
    canEditStartListRows(roles, page.startList.startListClosedAt, page.race.status);
  const canCloseOpen = page.kind === "ok" && canCloseOrOpenStartList(roles, page.race.status);

  const saveList = async (seed: boolean) => {
    if (page.kind !== "ok" || !canEditRows) {
      return;
    }
    setPending(true);
    setFormError(null);
    const fingerprint = `start-list-put-${raceId}-${JSON.stringify({ draftPositions, draftSides })}`;
    const binding = resolveIdempotencyKey(idempotencyBindingRef.current, fingerprint);
    idempotencyBindingRef.current = binding;
    try {
      const entries = page.startList.entries
        .filter((row): row is StartListEntryOfficial => "csaId" in row.entry)
        .map((row) => ({
          entryId: row.entryId,
          startPosition: draftPositions[row.entryId] ?? row.startPosition,
          startSide: draftSides[row.entryId] ?? row.startSide,
          version: row.version,
        }));
      const startList = await putStartList(
        raceId,
        { entries, seed },
        binding.key,
        page.race.version,
      );
      const race = await fetchRace(raceId);
      idempotencyBindingRef.current = clearIdempotentWriteBinding();
      setPage({ kind: "ok", auth: page.auth, race, startList });
    } catch (error) {
      if (isStartListVersionConflict(error)) {
        setFormError(error.message);
        setPage({ kind: "ok", auth: page.auth, race: page.race, startList: error.current });
      } else {
        setFormError(isApiError(error) ? error.message : "Save failed");
      }
    } finally {
      setPending(false);
    }
  };

  const toggleClose = async (close: boolean) => {
    if (page.kind !== "ok" || !canCloseOpen) {
      return;
    }
    setPending(true);
    setFormError(null);
    const binding = resolveIdempotencyKey(
      idempotencyBindingRef.current,
      `start-list-${close ? "close" : "open"}-${raceId}-${page.race.version}`,
    );
    idempotencyBindingRef.current = binding;
    try {
      const race = close
        ? await closeStartList(raceId, binding.key, page.race.version)
        : await openStartList(raceId, binding.key, page.race.version);
      const startList = await fetchStartList(raceId);
      setPage({ kind: "ok", auth: page.auth, race, startList });
    } catch (error) {
      setFormError(isApiError(error) ? error.message : "Update failed");
    } finally {
      setPending(false);
    }
  };

  const setStatus = async (
    row: StartListEntryOfficial,
    status: (typeof RIDER_STATUS_CODES)[number] | "",
  ) => {
    if (page.kind !== "ok") {
      return;
    }
    const nextStatus = status === "" ? null : status;
    if (!canChangeRiderStatus(roles, row.status, nextStatus, page.race.status)) {
      return;
    }
    setPending(true);
    setFormError(null);
    const binding = resolveIdempotencyKey(
      idempotencyBindingRef.current,
      `status-${row.entryId}-${status || "clear"}-${row.version}`,
    );
    try {
      const startList = await updateStartListRiderStatus(
        raceId,
        row.entryId,
        { status: nextStatus },
        binding.key,
        row.version,
      );
      setPage({ kind: "ok", auth: page.auth, race: page.race, startList });
    } catch (error) {
      if (isStartListVersionConflict(error)) {
        const draft = draftFromStartList(error.current);
        setDraftPositions(draft.positions);
        setDraftSides(draft.sides);
        setFormError(STATUS_VERSION_CONFLICT_MESSAGE);
        setPage({ kind: "ok", auth: page.auth, race: page.race, startList: error.current });
      } else {
        setFormError(isApiError(error) ? error.message : "Status update failed");
      }
    } finally {
      setPending(false);
    }
  };

  const moveRow = (entryId: string, direction: -1 | 1) => {
    if (!canEditRows || page.kind !== "ok") {
      return;
    }
    const ordered = [...page.startList.entries]
      .filter((row): row is StartListEntryOfficial => "csaId" in row.entry)
      .sort(
        (a, b) =>
          (draftPositions[a.entryId] ?? a.startPosition) -
          (draftPositions[b.entryId] ?? b.startPosition),
      );
    const index = ordered.findIndex((row) => row.entryId === entryId);
    const swapIndex = index + direction;
    if (index < 0 || swapIndex < 0 || swapIndex >= ordered.length) {
      return;
    }
    const next = { ...draftPositions };
    const currentPos = next[entryId] ?? ordered[index]!.startPosition;
    const swapId = ordered[swapIndex]!.entryId;
    const swapPos = next[swapId] ?? ordered[swapIndex]!.startPosition;
    next[entryId] = swapPos;
    next[swapId] = currentPos;
    setDraftPositions(next);
  };

  if (page.kind === "loading") {
    return (
      <div className="shell shell--wide" data-testid="start-list-page">
        <p className="status__body">Loading start list…</p>
      </div>
    );
  }

  if (page.kind === "denied" || page.kind === "error") {
    return (
      <div className="shell shell--wide" data-testid="start-list-page">
        <p className="status__body status__body--error">{page.message}</p>
      </div>
    );
  }

  const demoBanner =
    page.auth.kind === "system_admin" && page.auth.demoMode ? (
      <DemoRoleBanner
        demoRole={page.auth.demoRole}
        onChanged={() => {
          void load();
        }}
      />
    ) : null;

  const closed = page.startList.startListClosedAt != null;

  return (
    <div className="shell shell--wide" data-testid="start-list-page">
      {demoBanner}
      <header className="shell__header">
        <p className="shell__eyebrow">Race Secretary</p>
        <h1 className="shell__title">
          Start list — event {page.race.eventNo} ({page.race.raceGroup})
        </h1>
        <p className="shell__nav">
          <a href={`/meetings/${meetingId}/programme`}>Programme</a>
          {" · "}
          <a href={`/meetings/${meetingId}/entries`}>Entries</a>
        </p>
        <p className="status__body">
          Race status: <strong>{page.race.status}</strong>
          {closed ? (
            <>
              {" "}
              · Start list <strong>closed</strong> at {page.startList.startListClosedAt}
            </>
          ) : (
            <> · Start list open</>
          )}{" "}
          · {page.startList.eligibleEntryCount} eligible entries
        </p>
      </header>

      {formError ? (
        <p className="status__body status__body--error" role="alert">
          {formError}
        </p>
      ) : null}

      {canManage ? (
        <section className="status">
          <div className="entries-toolbar">
            {canEditRows ? (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={pending}
                  onClick={() => void saveList(true)}
                >
                  Seed &amp; save
                </button>
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={pending}
                  onClick={() => void saveList(false)}
                >
                  Save order
                </button>
              </>
            ) : null}
            {canCloseOpen ? (
              closed ? (
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={pending}
                  onClick={() => void toggleClose(false)}
                >
                  Reopen start list
                </button>
              ) : (
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={pending}
                  onClick={() => void toggleClose(true)}
                >
                  Close start list
                </button>
              )
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="status">
        {page.startList.entries.length === 0 ? (
          <p className="status__body">
            No riders on the list yet.
            {canEditRows ? " Use Seed & save to add eligible entries." : null}
          </p>
        ) : (
          <div className="entries-table-wrap">
            <table className="entries-table start-list-table">
              <thead>
                <tr>
                  <th>Pos</th>
                  <th>Side</th>
                  <th>Rider</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {page.startList.entries
                  .filter((row): row is StartListEntryOfficial => "csaId" in row.entry)
                  .sort(
                    (a, b) =>
                      (draftPositions[a.entryId] ?? a.startPosition) -
                      (draftPositions[b.entryId] ?? b.startPosition),
                  )
                  .map((row) => (
                    <tr key={row.id}>
                      <td>
                        {canEditRows ? (
                          <input
                            className="input input--narrow"
                            inputMode="numeric"
                            aria-label={`Start position for ${riderLabel(row)}`}
                            value={String(draftPositions[row.entryId] ?? row.startPosition)}
                            onChange={(event) => {
                              const value = Number.parseInt(event.target.value, 10);
                              if (Number.isFinite(value) && value > 0) {
                                setDraftPositions({
                                  ...draftPositions,
                                  [row.entryId]: value,
                                });
                              }
                            }}
                          />
                        ) : (
                          row.startPosition
                        )}
                      </td>
                      <td>
                        {canEditRows ? (
                          <select
                            className="input input--side"
                            value={
                              (draftSides[row.entryId] !== undefined
                                ? draftSides[row.entryId]
                                : row.startSide) ?? ""
                            }
                            aria-label={`Start side for ${riderLabel(row)}`}
                            onChange={(event) => {
                              const raw = event.target.value;
                              const side: StartSide | null = raw === "" ? null : (raw as StartSide);
                              setDraftSides({ ...draftSides, [row.entryId]: side });
                            }}
                          >
                            <option value="">—</option>
                            <option value="rail">Rail</option>
                            <option value="blue_band">Blue</option>
                          </select>
                        ) : (
                          (draftSides[row.entryId] ?? row.startSide ?? "—")
                        )}
                      </td>
                      <td>{riderLabel(row)}</td>
                      <td>
                        <select
                          className="input"
                          value={row.status ?? ""}
                          disabled={
                            pending ||
                            (!canChangeRiderStatus(roles, row.status, null, page.race.status) &&
                              !RIDER_STATUS_CODES.some(
                                (code) =>
                                  code !== row.status &&
                                  canChangeRiderStatus(roles, row.status, code, page.race.status),
                              ))
                          }
                          onChange={(event) =>
                            void setStatus(
                              row,
                              event.target.value as (typeof RIDER_STATUS_CODES)[number] | "",
                            )
                          }
                          aria-label={`Status for ${riderLabel(row)}`}
                        >
                          <option
                            value=""
                            disabled={
                              !canChangeRiderStatus(roles, row.status, null, page.race.status)
                            }
                          >
                            —
                          </option>
                          {RIDER_STATUS_CODES.map((code) => (
                            <option
                              key={code}
                              value={code}
                              disabled={
                                !canChangeRiderStatus(roles, row.status, code, page.race.status)
                              }
                            >
                              {code}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {canEditRows ? (
                          <span className="button-row">
                            <button
                              type="button"
                              className="button button--ghost"
                              aria-label={`Move ${riderLabel(row)} up`}
                              onClick={() => moveRow(row.entryId, -1)}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="button button--ghost"
                              aria-label={`Move ${riderLabel(row)} down`}
                              onClick={() => moveRow(row.entryId, 1)}
                            >
                              ↓
                            </button>
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
