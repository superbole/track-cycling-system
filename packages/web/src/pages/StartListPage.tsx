import {
  type AuthMeResponse,
  type MeetingResponse,
  type RaceResponse,
  RIDER_STATUS_CODES,
  type RiderStatusCode,
  type UpdateStartListRiderStatusInput,
  type StartListEntryOfficial,
  type StartListResponse,
} from "@tcs/shared";
import { OfflineNotice } from "../components/OfflineNotice";
import { useLiveStatus } from "../live/liveContext";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  closeStartList,
  fetchAuthMe,
  fetchMeeting,
  fetchRace,
  fetchStartList,
  isApiError,
  isStartListVersionConflict,
  openStartList,
  putStartList,
  updateStartListRiderStatus,
} from "../api";
import {
  CORRECTION_REASON_MISSING,
  CorrectionReasonField,
  focusCorrectionReason,
} from "../components/CorrectionReasonField";
import { DemoRoleBanner } from "../components/DemoRoleBanner";
import { InlineError } from "../components/InlineError";
import { focusFirstError } from "../lib/formErrors";
import { StartListRiderRow } from "../components/start-list/StartListRiderRow";
import { disciplineLabel } from "../lib/disciplineLabel";
import { roleDisplayLabel } from "../lib/officialRoleLabels";
import { RiderStatusLegend } from "../components/RiderStatusLegend";
import { RiderStatusPanel } from "../components/RiderStatusPanel";
import { effectiveOfficialRoles } from "../lib/entryPermissions";
import {
  clearIdempotentWriteBinding,
  resolveIdempotencyKey,
  type IdempotentWriteBinding,
} from "../lib/idempotentWrite";
import {
  applyServerListToDraft,
  buildPutEntries,
  countMissingEligible,
  draftEquals,
  initDraft,
  moveActiveEntry,
  nudgeActiveEntry,
  officialRows,
  orderedActiveIds,
  type DraftState,
} from "../lib/startListDraft";
import {
  canChangeRiderStatus,
  canSetRiderStatus,
  canCloseOrOpenStartList,
  canEditStartListRows,
  canManageStartList,
  isRaceBeforeStart,
  isRaceStatusLockedForStatusChanges,
  isReadOnlyLineStatus,
  swipeActionsForRoles,
  type SwipeAction,
} from "../lib/startListPermissions";
import {
  dropIndicatorForRow,
  dropzoneInsertActive,
  placementForDrop,
  resolvePointerDropTarget,
  type ListSection,
  type PointerDropHit,
} from "../lib/startListDropTarget.js";

export type StartListPageProps = {
  meetingId: string;
  raceId: string;
};

type PageState =
  | { kind: "loading" }
  | {
      kind: "ok";
      auth: AuthMeResponse;
      meeting: MeetingResponse;
      race: RaceResponse;
      startList: StartListResponse;
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

const STATUS_VERSION_CONFLICT_MESSAGE =
  "This start list was updated elsewhere (for example after a reorder). Your status change was not saved. Check the list below and try again.";

/** The reloaded row names the role that changed it; without one the generic wording stays (#576). */
function statusConflictMessage(row: StartListEntryOfficial | undefined): string {
  return row?.changedByRole
    ? `This rider was changed by ${roleDisplayLabel(row.changedByRole)}. Your status change was not saved. Check the list below and try again.`
    : STATUS_VERSION_CONFLICT_MESSAGE;
}

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

function contextualNote(startList: StartListResponse, raceStatus: string): string | null {
  if (startList.startListClosedAt) {
    return "Start list closed";
  }
  if (!isRaceBeforeStart(raceStatus)) {
    return `Race is ${raceStatus}`;
  }
  return null;
}

function statusFromSwipe(action: SwipeAction): RiderStatusCode {
  return action === "dns" ? "DNS" : "WD";
}

export function StartListPage({ meetingId, raceId }: StartListPageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [baseline, setBaseline] = useState<DraftState | null>(null);
  const [toolbarError, setToolbarError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ entryId: string; message: string } | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState("");
  const { writesBlocked } = useLiveStatus();
  const [draggingEntryId, setDraggingEntryId] = useState<string | null>(null);
  const [dropPreview, setDropPreview] = useState<PointerDropHit | null>(null);
  const idempotencyBindingRef = useRef<IdempotentWriteBinding | null>(null);

  const syncDraftFromList = useCallback((list: StartListResponse, useRailSides: boolean) => {
    const next = initDraft(list, useRailSides);
    setDraft(next);
    setBaseline(next);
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
      const [meeting, race, startList] = await Promise.all([
        fetchMeeting(scopedId),
        fetchRace(raceId),
        fetchStartList(raceId),
      ]);
      if (race.meetingId !== scopedId) {
        setPage({ kind: "denied", message: "This race is outside your meeting scope." });
        return;
      }
      syncDraftFromList(startList, meeting.startListUseRailSides);
      setPage({ kind: "ok", auth, meeting, race, startList });
    } catch (error) {
      setPage({
        kind: "error",
        message: isApiError(error) ? error.message : "Unable to load start list",
      });
    }
  }, [meetingId, raceId, syncDraftFromList]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await load();
      if (cancelled) {
        return;
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [load]);

  const roles = useMemo(
    () => (page.kind === "ok" ? effectiveOfficialRoles(page.auth) : []),
    [page],
  );

  const useRailSides = page.kind === "ok" ? page.meeting.startListUseRailSides : false;
  const canManage = canManageStartList(roles);
  const canEditRows =
    page.kind === "ok" &&
    draft != null &&
    canEditStartListRows(roles, page.startList.startListClosedAt, page.race.status);
  const canCloseOpen = page.kind === "ok" && canCloseOrOpenStartList(roles, page.race.status);
  const dirty =
    page.kind === "ok" && draft != null && baseline != null
      ? !draftEquals(draft, baseline, useRailSides)
      : false;
  const raceStatus = page.kind === "ok" ? page.race.status : "scheduled";
  const statusLocked = isRaceStatusLockedForStatusChanges(raceStatus);
  const swipe =
    page.kind === "ok" && !statusLocked ? swipeActionsForRoles(roles, page.race.status) : {};
  const canSwipeStatuses = Object.keys(swipe).length > 0;

  const rowById = useMemo(() => {
    if (page.kind !== "ok") {
      return new Map<string, StartListEntryOfficial>();
    }
    return new Map(officialRows(page.startList).map((row) => [row.entryId, row] as const));
  }, [page]);

  const positionById = useMemo(() => {
    if (!draft) {
      return new Map<string, number>();
    }
    const map = new Map<string, number>();
    orderedActiveIds(draft, useRailSides).forEach((id, index) => {
      map.set(id, index + 1);
    });
    return map;
  }, [draft, useRailSides]);

  const canSetAnyStatus =
    page.kind === "ok" &&
    !statusLocked &&
    RIDER_STATUS_CODES.some((code) => canSetRiderStatus(roles, code, raceStatus));

  const scratchRows = useMemo(() => {
    if (page.kind !== "ok") {
      return [];
    }
    return officialRows(page.startList)
      .filter((row) => row.status === "DNS" || row.status === "WD")
      .sort((a, b) => a.startPosition - b.startPosition);
  }, [page]);

  useEffect(() => {
    if (focusTick > 0) {
      focusFirstError(document.querySelector('[data-testid="start-list-page"]'));
    }
  }, [focusTick]);

  const clearErrors = () => {
    setToolbarError(null);
    setRowError(null);
  };
  const showToolbarError = (message: string) => {
    setToolbarError(message);
    setFocusTick((tick) => tick + 1);
  };

  /** Goes into every change while the race is reopened; the server refuses it otherwise. */
  const needsReason = raceStatus === "corrected";
  const correction: { reason?: string } = needsReason ? { reason: reason.trim() } : {};
  const reasonMissing = needsReason && reason.trim() === "";
  const refreshIfReopened = async (error: unknown) => {
    if (!isApiError(error) || error.code !== "correction_reason_required") return;
    await fetchRace(raceId).then(
      (race) => setPage((prev) => (prev.kind === "ok" ? { ...prev, race } : prev)),
      () => undefined,
    );
  };

  const saveList = async (seed: boolean) => {
    if (page.kind !== "ok" || !draft || !canEditRows) {
      return;
    }
    if (writesBlocked) {
      showToolbarError("Offline — not saved. Nothing was sent.");
      return;
    }
    if (reasonMissing) {
      setToolbarError(CORRECTION_REASON_MISSING);
      focusCorrectionReason();
      return;
    }
    setPending(true);
    clearErrors();
    const entries = buildPutEntries(page.startList, draft, useRailSides);
    const fingerprint = `start-list-put-${raceId}-${JSON.stringify([entries, correction])}-${seed}`;
    const binding = resolveIdempotencyKey(idempotencyBindingRef.current, fingerprint);
    idempotencyBindingRef.current = binding;
    try {
      const startList = await putStartList(
        raceId,
        { entries, seed, ...correction },
        binding.key,
        page.race.version,
      );
      const race = await fetchRace(raceId);
      idempotencyBindingRef.current = clearIdempotentWriteBinding();
      syncDraftFromList(startList, useRailSides);
      setPage({ kind: "ok", auth: page.auth, meeting: page.meeting, race, startList });
    } catch (error) {
      if (isStartListVersionConflict(error)) {
        showToolbarError(error.message);
        syncDraftFromList(error.current, useRailSides);
        const race = await fetchRace(raceId);
        setPage({
          kind: "ok",
          auth: page.auth,
          meeting: page.meeting,
          race,
          startList: error.current,
        });
      } else {
        showToolbarError(isApiError(error) ? error.message : "Save failed");
        await refreshIfReopened(error);
      }
    } finally {
      setPending(false);
    }
  };

  const toggleClose = async (close: boolean) => {
    if (page.kind !== "ok" || !canCloseOpen) {
      return;
    }
    if (writesBlocked) {
      showToolbarError("Offline — not saved. Nothing was sent.");
      return;
    }
    if (close && dirty) {
      const ok = window.confirm(
        "You have unsaved order changes. Close the start list anyway? Unsaved changes will be lost.",
      );
      if (!ok) {
        return;
      }
    }
    setPending(true);
    clearErrors();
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
      syncDraftFromList(startList, useRailSides);
      setPage({ kind: "ok", auth: page.auth, meeting: page.meeting, race, startList });
    } catch (error) {
      showToolbarError(isApiError(error) ? error.message : "Update failed");
    } finally {
      setPending(false);
    }
  };

  const applyStatusResponse = (startList: StartListResponse) => {
    if (page.kind !== "ok" || !draft || !baseline) {
      return;
    }
    if (!dirty) {
      syncDraftFromList(startList, useRailSides);
    } else {
      setDraft(applyServerListToDraft(draft, startList, useRailSides));
      setBaseline(applyServerListToDraft(baseline, startList, useRailSides));
    }
    setPage({ kind: "ok", auth: page.auth, meeting: page.meeting, race: page.race, startList });
  };

  const setStatus = async (
    row: StartListEntryOfficial,
    nextStatus: RiderStatusCode | null,
    fields?: Omit<UpdateStartListRiderStatusInput, "status" | "version" | "reason">,
  ) => {
    if (page.kind !== "ok") {
      return;
    }
    if (!canChangeRiderStatus(roles, row.status, nextStatus, page.race.status)) {
      return;
    }
    if (writesBlocked) {
      setRowError({ entryId: row.entryId, message: "Offline — not saved. Nothing was sent." });
      return;
    }
    if (reasonMissing) {
      setRowError({ entryId: row.entryId, message: CORRECTION_REASON_MISSING });
      focusCorrectionReason();
      return;
    }
    const extra = { ...fields, ...correction };
    setPending(true);
    clearErrors();
    const binding = resolveIdempotencyKey(
      idempotencyBindingRef.current,
      `status-${row.entryId}-${nextStatus ?? "clear"}-${row.version}-${JSON.stringify(extra)}`,
    );
    try {
      const startList = await updateStartListRiderStatus(
        raceId,
        row.entryId,
        { ...extra, status: nextStatus },
        binding.key,
        row.version,
      );
      applyStatusResponse(startList);
    } catch (error) {
      if (isStartListVersionConflict(error)) {
        const serverRow = officialRows(error.current).find((r) => r.entryId === row.entryId);
        const message = statusConflictMessage(serverRow);
        if (serverRow) {
          setRowError({ entryId: row.entryId, message });
          setFocusTick((tick) => tick + 1);
        } else {
          // The rider is no longer on the list, so there is no row to show it under.
          showToolbarError(message);
        }
        const race = await fetchRace(raceId);
        setPage((prev) => (prev.kind === "ok" ? { ...prev, race } : prev));
        applyStatusResponse(error.current);
      } else {
        setRowError({
          entryId: row.entryId,
          message: isApiError(error) ? error.message : "Status update failed",
        });
        await refreshIfReopened(error);
        setFocusTick((tick) => tick + 1);
      }
    } finally {
      setPending(false);
    }
  };

  const onSwipeAction = (row: StartListEntryOfficial, action: SwipeAction) => {
    void setStatus(row, statusFromSwipe(action));
  };

  const completePointerDrop = useCallback(
    (clientX: number, clientY: number) => {
      const movingId = draggingEntryId;
      if (!draft || !movingId || !canEditRows) {
        setDraggingEntryId(null);
        setDropPreview(null);
        return;
      }
      const target = resolvePointerDropTarget(clientX, clientY);
      setDraggingEntryId(null);
      setDropPreview(null);
      if (!target || target.entryId === movingId) {
        return;
      }
      const placement = placementForDrop(target);
      setDraft(
        moveActiveEntry(draft, movingId, target.section, target.entryId, useRailSides, placement),
      );
    },
    [canEditRows, draft, draggingEntryId, useRailSides],
  );

  const updateDropPreview = useCallback(
    (clientX: number, clientY: number) => {
      if (!draggingEntryId) {
        return;
      }
      setDropPreview(resolvePointerDropTarget(clientX, clientY));
    },
    [draggingEntryId],
  );

  const renderActiveList = (section: ListSection, entryIds: string[], title?: string) => {
    if (page.kind !== "ok" || !draft) {
      return null;
    }
    return (
      <div key={section} className="start-list-section">
        {title ? <h2 className="start-list-section__title">{title}</h2> : null}
        <ul className="start-list-ul" data-drop-section={section}>
          {entryIds.length === 0 ? (
            <li
              className={`start-list-dropzone${
                dropzoneInsertActive(dropPreview, draggingEntryId, section)
                  ? " start-list-dropzone--active"
                  : ""
              }`}
              data-drop-section={section}
              data-testid={`start-list-dropzone-${section}`}
            >
              Drop riders here
            </li>
          ) : null}
          {entryIds.map((entryId) => {
            const row = rowById.get(entryId);
            if (!row) {
              return null;
            }
            const readOnly = isReadOnlyLineStatus(row.status);
            const editableRow = canEditRows && !readOnly;
            const reorderHandle = editableRow
              ? {
                  onGrab: () => {
                    setDraggingEntryId(entryId);
                    setDropPreview(null);
                  },
                  onPointerMove: updateDropPreview,
                  onCompleteDrop: (clientX: number, clientY: number) =>
                    completePointerDrop(clientX, clientY),
                  onCancelDrag: () => {
                    setDraggingEntryId(null);
                    setDropPreview(null);
                  },
                  onKeyDown: (event: KeyboardEvent) => {
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setDraft(nudgeActiveEntry(draft, entryId, -1, useRailSides));
                    }
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setDraft(nudgeActiveEntry(draft, entryId, 1, useRailSides));
                    }
                  },
                  tabIndex: 0,
                  "aria-label": `Reorder rider ${row.entry.raceNumber}`,
                  dragging: draggingEntryId === entryId,
                }
              : undefined;
            const canSwipeRow = Boolean(
              canSwipeStatuses &&
              !readOnly &&
              ((swipe.right && canChangeRiderStatus(roles, row.status, "DNS", raceStatus)) ||
                (swipe.left && canChangeRiderStatus(roles, row.status, "WD", raceStatus))),
            );
            const statusRowFocus = canSwipeRow && !editableRow;
            return (
              <StartListRiderRow
                key={entryId}
                row={row}
                position={positionById.get(entryId) ?? row.startPosition}
                canReorder={Boolean(editableRow)}
                canSwipe={canSwipeRow}
                statusPending={pending}
                statusRowFocus={statusRowFocus}
                swipe={swipe}
                onSwipeAction={(action) => onSwipeAction(row, action)}
                {...(rowError?.entryId === entryId ? { errorMessage: rowError.message } : {})}
                readOnlyStatus={readOnly ? row.status : null}
                dropTargetProps={{
                  "data-drop-section": section,
                }}
                dropIndicator={dropIndicatorForRow(dropPreview, draggingEntryId, section, entryId)}
                {...(reorderHandle ? { reorderHandle } : {})}
              />
            );
          })}
        </ul>
      </div>
    );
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

  if (!draft) {
    return null;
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
  const note = contextualNote(page.startList, page.race.status);
  const missingCount = countMissingEligible(page.startList);

  return (
    <div className="shell shell--wide" data-testid="start-list-page">
      {demoBanner}
      <header className="shell__header shell__header--compact">
        <h1 className="start-list-heading">
          <span className="start-list-heading__main">
            {page.race.eventNo} · {disciplineLabel(page.race.discipline)}
          </span>
          <span className="start-list-heading__group">{page.race.raceGroup}</span>
        </h1>
        <p className="shell__nav shell__nav--compact">
          <a href={`/meetings/${meetingId}/programme`}>Programme</a>
          <span aria-hidden> · </span>
          <a href={`/meetings/${meetingId}/entries`}>Entries</a>
        </p>
        {note ? <p className="start-list-note">{note}</p> : null}
      </header>
      <OfflineNotice />
      {needsReason && (canEditRows || canSetAnyStatus) ? (
        <CorrectionReasonField value={reason} onChange={setReason} disabled={pending} />
      ) : null}

      {canManage ? (
        <div className="start-list-toolbar">
          {canEditRows && missingCount > 0 ? (
            <button
              type="button"
              className="button button--small"
              disabled={pending || writesBlocked}
              onClick={() => void saveList(true)}
            >
              Add {missingCount} rider{missingCount === 1 ? "" : "s"}
            </button>
          ) : null}
          {canEditRows ? (
            <button
              type="button"
              className="button button--small"
              disabled={pending || writesBlocked || !dirty}
              onClick={() => void saveList(false)}
            >
              Save
            </button>
          ) : null}
          {canCloseOpen ? (
            <button
              type="button"
              className="button button--small button--secondary"
              disabled={pending || writesBlocked}
              onClick={() => void toggleClose(!closed)}
            >
              {closed ? "Reopen" : "Close"}
            </button>
          ) : null}
        </div>
      ) : null}
      <InlineError id="start-list-toolbar-error" message={toolbarError} testId="start-list-error" />

      <section className="start-list-body">
        {orderedActiveIds(draft, useRailSides).length === 0 && scratchRows.length === 0 ? (
          <div className="status__body" data-testid="start-list-empty">
            <p>No riders on the list yet.</p>
            {page.startList.eligibleEntryCount > 0 ? (
              <p data-testid="start-list-empty-eligible">
                {page.startList.eligibleEntryCount} entr
                {page.startList.eligibleEntryCount === 1 ? "y is" : "ies are"} eligible: riders in{" "}
                {page.race.raceGroup} who entered {disciplineLabel(page.race.discipline)}.
                {canEditRows && missingCount > 0
                  ? ` Tap Add ${missingCount} rider${missingCount === 1 ? "" : "s"} to put them on the list in race-number order.`
                  : null}
              </p>
            ) : (
              <p data-testid="start-list-empty-none">
                No entries are eligible for this race yet. A rider is eligible when their category
                is one of this race&apos;s categories ({page.race.raceGroup}) and their events
                include {disciplineLabel(page.race.discipline)}.{" "}
                <a href={`/meetings/${meetingId}/entries`}>Go to Entries</a> to add riders or fix
                their category or events.
              </p>
            )}
          </div>
        ) : (
          <>
            {useRailSides ? (
              <>
                {renderActiveList("rail", draft.railOrder, "Rail")}
                {renderActiveList("blue", draft.blueOrder, "Blue band")}
              </>
            ) : (
              renderActiveList("plain", draft.plainOrder)
            )}
            {scratchRows.length > 0 ? (
              <div className="start-list-section start-list-section--scratch">
                <h2 className="start-list-section__title">Withdrawn / DNS</h2>
                <ul className="start-list-ul">
                  {scratchRows.map((row) => {
                    const canClear = canChangeRiderStatus(
                      roles,
                      row.status,
                      null,
                      page.race.status,
                    );
                    return (
                      <StartListRiderRow
                        key={row.entryId}
                        row={row}
                        canReorder={false}
                        canSwipe={false}
                        statusPending={pending}
                        swipe={{}}
                        onSwipeAction={() => {}}
                        {...(row.status === "DNS" || row.status === "WD"
                          ? { scratchStatusLabel: row.status }
                          : {})}
                        {...(rowError?.entryId === row.entryId
                          ? { errorMessage: rowError.message }
                          : {})}
                        {...(canClear ? { onClearScratch: () => void setStatus(row, null) } : {})}
                      />
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </section>

      {canSetAnyStatus ? (
        <RiderStatusPanel
          rows={officialRows(page.startList)}
          pending={pending}
          canChange={(from, to) => canChangeRiderStatus(roles, from, to, page.race.status)}
          onApply={(row, input) => {
            const { status, ...extra } = input;
            void setStatus(row, status, extra);
          }}
        />
      ) : null}
      <RiderStatusLegend />
    </div>
  );
}
