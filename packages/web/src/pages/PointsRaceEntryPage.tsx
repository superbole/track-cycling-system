import {
  canPerform,
  type AuthMeResponse,
  type PointsRaceEntryResponse,
  type RaceResponse,
  type RaceResultsResponse,
  type StartListResponse,
} from "@tcs/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createLapEvent,
  fetchAuthMe,
  fetchPointsRace,
  fetchRace,
  fetchRaceResults,
  fetchStartList,
  isApiError,
  putFinalLapOrder,
  putSprint,
  updateRaceStatus,
  voidLapEvent,
} from "../api";
import {
  CORRECTION_REASON_MISSING,
  CorrectionReasonField,
  focusCorrectionReason,
} from "../components/CorrectionReasonField";
import { PointsRaceList } from "../components/PointsRaceList";
import { OfflineNotice } from "../components/OfflineNotice";
import { useLiveStatus, useLiveUpdates } from "../live/liveContext";
import { DraftConflictPanel, NotConfirmedPanel, NotSavedBadge } from "../components/DraftPanels";
import { TableScroll } from "../components/TableScroll";
import {
  changedByMessage,
  deleteDraft,
  draftKey,
  isNoAnswerError,
  loadDraft,
  saveDraft,
  withSaveTimeout,
} from "../lib/drafts";
import { disciplineLabel } from "../lib/disciplineLabel";
import { effectiveOfficialRoles } from "../lib/entryPermissions";
import { newIdempotencyKey } from "../lib/idempotency";
import { isStillInRace } from "../lib/pointsRaceRiders";
import { dropIndexFromPointer, dropLineForRow } from "../lib/programmeReorder";
import {
  appendToOrder,
  canEnterSprintsAndFinalLap,
  canRecordLapEvents,
  firstEmptySlot,
  isPointsRaceOpenForResults,
  nudgeInOrder,
  placeInOrder,
  removeFromOrder,
  sameList,
  setSprintSlot,
  type SprintSlots,
} from "../lib/pointsRaceEntry";

export type PointsRaceEntryPageProps = { meetingId: string; raceId: string };

type Loaded = {
  auth: AuthMeResponse;
  race: RaceResponse;
  startList: StartListResponse;
  points: PointsRaceEntryResponse;
  results: RaceResultsResponse;
};

type PageState =
  | { kind: "loading" }
  | ({ kind: "ok" } & Loaded)
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

const EMPTY_SLOTS: SprintSlots = [null, null, null, null];
const PLACE_LABELS = ["1st", "2nd", "3rd", "4th"];

function omitKey<T>(record: Record<number, T>, key: number): Record<number, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

function errorText(error: unknown, fallback: string): string {
  return isApiError(error) ? error.message : fallback;
}

type PendingLap = { entryId: string; delta: 1 | -1; key: string; reason?: string };

/**
 * Judge / Judge Referee / PC phone screen for Points Race entry (SPEC.md 6.5 B, 4.2):
 * intermediate sprints, lap gains and losses, and the full final-lap order.
 */
export function PointsRaceEntryPage({ meetingId, raceId }: PointsRaceEntryPageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, SprintSlots>>({});
  const [activeSlot, setActiveSlot] = useState<{ sprintNo: number; index: number } | null>(null);
  const [orderDraft, setOrderDraft] = useState<string[] | null>(null);
  const [lapRider, setLapRider] = useState<string | null>(null);
  // The final-lap row being dragged by its handle, and where it would land.
  const [drag, setDrag] = useState<{ id: string; from: number; to: number } | null>(null);
  const finalListRef = useRef<HTMLOListElement>(null);
  const [offerAcknowledge, setOfferAcknowledge] = useState(false);
  /** Server version each phone draft was started from (SPEC.md 6.4). */
  const [sprintBase, setSprintBase] = useState<Record<number, number>>({});
  const [orderBase, setOrderBase] = useState<number | null>(null);
  /** A save that got no answer: shown as "Not confirmed" with a retry on the same key. */
  const [notConfirmed, setNotConfirmed] = useState<{ retry: () => void } | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  /** A lap gain or loss sent but not confirmed; kept across a reload with its key (issue #463). */
  const [pendingLap, setPendingLap] = useState<PendingLap | null>(null);
  const [reason, setReason] = useState("");
  const { writesBlocked } = useLiveStatus();
  /** One idempotency key per distinct payload, so a retry after a dropped reply is safe. */
  const keys = useRef(new Map<string, string>());

  const keyFor = (name: string, payload: unknown): string => {
    const id = `${name}:${JSON.stringify(payload)}`;
    let key = keys.current.get(id);
    if (!key) {
      key = newIdempotencyKey();
      keys.current.set(id, key);
    }
    return key;
  };

  const refresh = useCallback(async () => {
    const [race, startList, points, results] = await Promise.all([
      fetchRace(raceId),
      fetchStartList(raceId),
      fetchPointsRace(raceId),
      fetchRaceResults(raceId),
    ]);
    return { race, startList, points, results };
  }, [raceId]);

  const load = useCallback(async () => {
    try {
      const auth = await fetchAuthMe();
      if (auth.kind === "official" && auth.meetingId !== meetingId) {
        setPage({ kind: "denied", message: "This meeting is outside your session scope." });
        return;
      }
      const data = await refresh();
      if (data.race.meetingId !== meetingId) {
        setPage({ kind: "denied", message: "This race is outside your meeting scope." });
        return;
      }
      if (data.race.discipline !== "points") {
        setPage({ kind: "denied", message: "This is not a Points Race." });
        return;
      }
      setPage({ kind: "ok", auth, ...data });
      // Drafts kept on this phone come back as "Not saved" after a reload.
      const restored: Record<number, SprintSlots> = {};
      const bases: Record<number, number> = {};
      for (let n = 1; n < data.points.sprintLaps.length; n += 1) {
        const stored = loadDraft<SprintSlots>(draftKey("points-sprint", raceId, String(n)));
        if (stored) {
          restored[n] = stored.values;
          bases[n] = stored.baseVersion;
        }
      }
      setDrafts(restored);
      setSprintBase(bases);
      const storedOrder = loadDraft<string[]>(draftKey("points-order", raceId));
      setOrderDraft(storedOrder ? storedOrder.values : null);
      setOrderBase(storedOrder ? storedOrder.baseVersion : null);
      setPendingLap(loadDraft<PendingLap>(draftKey("points-lap-pending", raceId))?.values ?? null);
    } catch (error) {
      setPage({ kind: "error", message: errorText(error, "Unable to load Points Race entry") });
    }
  }, [meetingId, raceId, refresh]);

  useEffect(() => {
    const run = async () => {
      await load();
    };
    void run();
  }, [load]);

  // A live update reloads the server copy only. Drafts live in their own state and storage, so
  // they are never overwritten; a moved server copy shows beside the draft (SPEC.md 6.4).
  useLiveUpdates(() => {
    if (page.kind !== "ok" || busy) return;
    void refresh().then(
      (data) => setPage((current) => (current.kind === "ok" ? { ...current, ...data } : current)),
      () => undefined,
    );
  });

  const riders = useMemo(() => {
    if (page.kind !== "ok") return [];
    return [...page.startList.entries]
      .sort((a, b) => a.startPosition - b.startPosition)
      .map((row) => ({
        entryId: row.entryId,
        number: row.entry.raceNumber,
        name: `${row.entry.firstName} ${row.entry.lastName}`,
        status: row.status,
      }));
  }, [page]);
  const byId = useMemo(() => new Map(riders.map((r) => [r.entryId, r])), [riders]);
  const label = (id: string | null): string => (id ? `#${byId.get(id)?.number ?? "?"}` : "–");

  if (page.kind === "loading") {
    return (
      <div className="shell shell--wide" data-testid="points-entry-page">
        <p className="status__body">Loading Points Race…</p>
      </div>
    );
  }
  if (page.kind === "denied" || page.kind === "error") {
    return (
      <div className="shell shell--wide" data-testid="points-entry-page">
        <p className="status__body status__body--error" role="alert">
          {page.message}
        </p>
      </div>
    );
  }

  const { auth, race, points, results } = page;
  const roles = effectiveOfficialRoles(
    auth.kind === "official"
      ? { kind: "official", roles: auth.roles }
      : { kind: "system_admin", demoRole: auth.kind === "system_admin" ? auth.demoRole : null },
  );
  const canEnter = canEnterSprintsAndFinalLap(roles);
  const canLap = canRecordLapEvents(roles);
  const canMoveStatus = canPerform(roles, "move_race_to_racing_or_provisional");
  const open = isPointsRaceOpenForResults(race.status);
  const editable = open && canEnter;
  const intermediateLaps = points.sprintLaps.slice(0, -1);
  const finalOrder = orderDraft ?? points.finalLapOrder.entryIds;
  const orderDirty = !sameList(finalOrder, points.finalLapOrder.entryIds);
  const onTrack = riders.filter(isStillInRace);
  /** Status of a rider who left the race after being saved in the order; null while in it. */
  const outStatus = (id: string): string | null => {
    const rider = byId.get(id);
    return rider && !isStillInRace(rider) ? rider.status : null;
  };
  const orderConflict =
    orderDirty && orderDraft !== null && (orderBase ?? 0) !== points.finalLapOrder.version;
  const missing = onTrack.filter((r) => !finalOrder.includes(r.entryId));

  /** Goes into every change while the race is reopened; the server refuses it otherwise. */
  const needsReason = race.status === "corrected";
  const correction: { reason?: string } = needsReason ? { reason: reason.trim() } : {};
  const reasonMissing = (): boolean => {
    if (!needsReason || reason.trim()) return false;
    setNotice({ kind: "error", text: CORRECTION_REASON_MISSING });
    focusCorrectionReason();
    return true;
  };

  const moveToProvisional = async (acknowledge: boolean) => {
    if (writesBlocked) return;
    setBusy(true);
    setNotice(null);
    setNotConfirmed(null);
    try {
      const payload = {
        status: "provisional" as const,
        ...(acknowledge ? { acknowledgeWarnings: true } : {}),
      };
      await withSaveTimeout(
        updateRaceStatus(
          raceId,
          payload,
          keyFor(`provisional-${race.version}`, payload),
          race.version,
        ),
      );
      setOfferAcknowledge(false);
      const data = await refresh();
      setPage({ kind: "ok", auth, ...data });
      setNotice({ kind: "ok", text: "Race moved to provisional." });
    } catch (error) {
      setOfferAcknowledge(isApiError(error) && error.code === "results_incomplete");
      if (isNoAnswerError(error)) {
        setNotConfirmed({ retry: () => void moveToProvisional(acknowledge) });
        return;
      }
      if (isApiError(error) && error.status === 409) {
        // Someone else may have changed the race: show its state now.
        await refresh().then(
          (data) => setPage({ kind: "ok", auth, ...data }),
          () => undefined,
        );
      }
      setNotice({ kind: "error", text: errorText(error, "Could not change the race status.") });
    } finally {
      setBusy(false);
    }
  };

  const run = async (
    action: () => Promise<unknown>,
    success: string,
    onSaved?: () => void,
    onFailed?: () => void,
  ): Promise<boolean> => {
    if (writesBlocked) {
      setNotice({ kind: "error", text: "Offline — not saved. Nothing was sent." });
      return false;
    }
    setBusy(true);
    setNotice(null);
    setNotConfirmed(null);
    try {
      await withSaveTimeout(action());
      onSaved?.();
      setConflictMessage(null);
      const data = await refresh();
      setPage({ kind: "ok", auth, ...data });
      setNotice({ kind: "ok", text: success });
      return true;
    } catch (error) {
      if (isNoAnswerError(error)) {
        // Drafts stay; the retry reuses the same idempotency key (keyFor is payload-keyed).
        setNotConfirmed({ retry: () => void run(action, success, onSaved, onFailed) });
        return false;
      }
      onFailed?.();
      const reopened = isApiError(error) && error.code === "correction_reason_required";
      if (reopened) {
        // The race was reopened while this page was open: show the reason field.
        await refresh().then(
          (data) => setPage({ kind: "ok", auth, ...data }),
          () => undefined,
        );
      }
      if (isApiError(error) && error.status === 409) {
        try {
          const data = await refresh();
          setPage({ kind: "ok", auth, ...data });
        } catch {
          /* keep the current view; the message below still tells the official */
        }
        setConflictMessage(error.message);
        setNotice({
          kind: "error",
          text: `${error.message}. Your draft is kept; choose which copy to keep.`,
        });
      } else {
        setNotice({
          kind: "error",
          text: errorText(error, "Could not save. Nothing was changed."),
        });
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const slotsFor = (sprintNo: number): SprintSlots => {
    const saved = points.sprints.find((s) => s.sprintNo === sprintNo);
    return (
      drafts[sprintNo] ??
      (saved
        ? [saved.firstEntryId, saved.secondEntryId, saved.thirdEntryId, saved.fourthEntryId]
        : EMPTY_SLOTS)
    );
  };

  const serverVersionOf = (sprintNo: number): number =>
    points.sprints.find((s) => s.sprintNo === sprintNo)?.version ?? 0;

  const setSprintDraft = (sprintNo: number, slots: SprintSlots) => {
    const base = sprintBase[sprintNo] ?? serverVersionOf(sprintNo);
    saveDraft(draftKey("points-sprint", raceId, String(sprintNo)), slots, base);
    setSprintBase({ ...sprintBase, [sprintNo]: base });
    setDrafts({ ...drafts, [sprintNo]: slots });
    setNotConfirmed(null);
  };

  const dropSprintDraft = (sprintNo: number) => {
    deleteDraft(draftKey("points-sprint", raceId, String(sprintNo)));
    setDrafts((current) => omitKey(current, sprintNo));
    setSprintBase((current) => omitKey(current, sprintNo));
  };

  const setOrder = (order: string[]) => {
    const base = orderBase ?? points.finalLapOrder.version;
    saveDraft(draftKey("points-order", raceId), order, base);
    setOrderBase(base);
    setOrderDraft(order);
    setNotConfirmed(null);
  };

  const finalDropIndex = (from: number, clientY: number): number => {
    const rows = [...(finalListRef.current?.children ?? [])];
    return dropIndexFromPointer(
      rows.map((row) => row.getBoundingClientRect()),
      from,
      clientY,
    );
  };

  const dropOrderDraft = () => {
    deleteDraft(draftKey("points-order", raceId));
    setOrderDraft(null);
    setOrderBase(null);
  };

  const tapSprintRider = (sprintNo: number, entryId: string) => {
    const slots = slotsFor(sprintNo);
    const index =
      activeSlot?.sprintNo === sprintNo ? activeSlot.index : (firstEmptySlot(slots) ?? null);
    if (index === null) return;
    const next = setSprintSlot(slots, index, entryId);
    setSprintDraft(sprintNo, next);
    const nextEmpty = firstEmptySlot(next);
    setActiveSlot(nextEmpty === null ? null : { sprintNo, index: nextEmpty });
  };

  const saveSprint = (sprintNo: number) => {
    if (reasonMissing()) return;
    const slots = slotsFor(sprintNo);
    const version = points.sprints.find((s) => s.sprintNo === sprintNo)?.version ?? 0;
    const body = {
      firstEntryId: slots[0],
      secondEntryId: slots[1],
      thirdEntryId: slots[2],
      fourthEntryId: slots[3],
      version,
      ...correction,
    };
    void run(
      () => putSprint(raceId, sprintNo, body, keyFor(`sprint-${sprintNo}`, body)),
      `Sprint ${sprintNo} saved.`,
      () => dropSprintDraft(sprintNo),
    );
  };

  const saveOrder = () => {
    if (reasonMissing()) return;
    const version = points.finalLapOrder.version;
    void run(
      () =>
        putFinalLapOrder(
          raceId,
          finalOrder,
          version,
          keyFor("final-order", { finalOrder, version, ...correction }),
          correction.reason,
        ),
      "Final-lap order saved. The final sprint points are now included.",
      dropOrderDraft,
    );
  };

  const sendLap = (lap: PendingLap) => {
    void run(
      () =>
        createLapEvent(
          raceId,
          {
            entryId: lap.entryId,
            delta: lap.delta,
            ...(lap.reason ? { reason: lap.reason } : {}),
          },
          lap.key,
        ),
      `${lap.delta === 1 ? "Lap gain" : "Lap loss"} recorded for ${label(lap.entryId)}.`,
      clearPendingLap,
      clearPendingLap,
    );
  };

  const clearPendingLap = () => {
    deleteDraft(draftKey("points-lap-pending", raceId));
    setPendingLap(null);
  };

  const addLap = (delta: 1 | -1) => {
    if (!lapRider || pendingLap || writesBlocked || reasonMissing()) return;
    // Stored before sending: after a reload the retry reuses this key, so it cannot save twice.
    const lap: PendingLap = {
      entryId: lapRider,
      delta,
      key: newIdempotencyKey(),
      ...correction,
    };
    saveDraft(draftKey("points-lap-pending", raceId), lap, 0);
    setPendingLap(lap);
    sendLap(lap);
  };

  /** Work kept only on this phone would be missing from the provisional result. */
  const unsaved =
    orderDirty ||
    pendingLap !== null ||
    Object.entries(drafts).some(([sprintNo, slots]) => {
      const saved = points.sprints.find((s) => s.sprintNo === Number(sprintNo));
      const places = saved
        ? [saved.firstEntryId, saved.secondEntryId, saved.thirdEntryId, saved.fourthEntryId]
        : EMPTY_SLOTS;
      return !sameList(slots, places);
    });

  const riderPad = ({
    onPick,
    disabledIds,
    testId,
  }: {
    onPick: (id: string) => void;
    disabledIds: readonly string[];
    testId: string;
  }) => (
    <div className="points-pad" data-testid={testId}>
      {onTrack.map((r) => (
        <button
          key={r.entryId}
          type="button"
          className="button button--secondary points-pad__rider"
          disabled={busy || disabledIds.includes(r.entryId)}
          aria-label={`Rider ${r.number} ${r.name}`}
          onClick={() => onPick(r.entryId)}
        >
          {r.number}
        </button>
      ))}
    </div>
  );

  return (
    <div className="shell shell--wide" data-testid="points-entry-page">
      <header className="shell__header shell__header--compact">
        <h1>
          {race.eventNo} · {disciplineLabel(race.discipline)} · {race.raceGroup}
        </h1>
        <p className="status__body" data-testid="points-race-status">
          Status: <strong>{race.status}</strong>
        </p>
        <p className="shell__nav shell__nav--compact">
          <a href={`/meetings/${meetingId}/programme`}>Programme</a>
          <span aria-hidden> · </span>
          <a href={`/meetings/${meetingId}/races/${raceId}/results`}>Results</a>
        </p>
      </header>

      <div aria-live="polite">
        {notice ? (
          <p
            className={`status__body${notice.kind === "error" ? " status__body--error" : ""}`}
            role={notice.kind === "error" ? "alert" : "status"}
            data-testid="points-notice"
          >
            {notice.text}
          </p>
        ) : null}
      </div>
      <OfflineNotice />
      {notConfirmed ? (
        <NotConfirmedPanel
          testId="points-not-confirmed"
          disabled={busy || writesBlocked}
          onRetry={notConfirmed.retry}
        />
      ) : pendingLap && !busy ? (
        <NotConfirmedPanel
          testId="points-not-confirmed"
          disabled={writesBlocked}
          onRetry={() => sendLap(pendingLap)}
        />
      ) : null}
      {needsReason && (canEnter || canLap) ? (
        <CorrectionReasonField value={reason} onChange={setReason} disabled={busy} />
      ) : null}
      {!open ? (
        <p className="status__body status__body--error" data-testid="points-closed">
          Results can be entered while the race is racing, provisional or corrected.
        </p>
      ) : null}
      {!canEnter ? (
        <p className="status__body" data-testid="points-readonly">
          Your role can view this race but not enter sprint places or the final-lap order.
        </p>
      ) : null}

      <section aria-labelledby="points-table-heading" data-testid="points-table-section">
        <h2 id="points-table-heading">Running points</h2>
        {results.overall.length === 0 ? (
          <p className="status__body">No points yet.</p>
        ) : (
          <TableScroll>
            <table className="programme-table" data-testid="points-table">
              <thead>
                <tr>
                  <th>Place</th>
                  <th>No.</th>
                  <th>Rider</th>
                  <th>Points</th>
                </tr>
              </thead>
              <tbody>
                {results.overall.map((row) => (
                  <tr key={row.id}>
                    <td data-label="Place">{row.overallPlace ?? "–"}</td>
                    <td data-label="No.">{row.raceNumber}</td>
                    <td data-label="Rider">
                      {row.firstName} {row.lastName}
                    </td>
                    <td data-label="Points">{row.totalPoints ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </section>

      {intermediateLaps.map((lap, i) => {
        const sprintNo = i + 1;
        const slots = slotsFor(sprintNo);
        const saved = points.sprints.find((s) => s.sprintNo === sprintNo);
        const savedSlots = saved
          ? [saved.firstEntryId, saved.secondEntryId, saved.thirdEntryId, saved.fourthEntryId]
          : EMPTY_SLOTS;
        const dirty = !sameList(slots, savedSlots);
        const conflict =
          dirty &&
          drafts[sprintNo] !== undefined &&
          (sprintBase[sprintNo] ?? saved?.version ?? 0) !== (saved?.version ?? 0);
        return (
          <section
            key={sprintNo}
            aria-labelledby={`sprint-${sprintNo}-heading`}
            data-testid={`sprint-${sprintNo}`}
          >
            <h2 id={`sprint-${sprintNo}-heading`}>
              Sprint {sprintNo} (lap {lap})
            </h2>
            <div className="points-slots">
              {slots.map((id, index) => (
                <button
                  key={PLACE_LABELS[index]}
                  type="button"
                  className={`button button--secondary points-slot${
                    activeSlot?.sprintNo === sprintNo && activeSlot.index === index
                      ? " points-slot--active"
                      : ""
                  }`}
                  disabled={!editable || busy}
                  aria-pressed={activeSlot?.sprintNo === sprintNo && activeSlot.index === index}
                  data-testid={`sprint-${sprintNo}-slot-${index + 1}`}
                  onClick={() => setActiveSlot({ sprintNo, index })}
                >
                  {PLACE_LABELS[index]}: {label(id)}
                </button>
              ))}
            </div>
            {dirty ? <NotSavedBadge testId={`sprint-${sprintNo}-not-saved`} /> : null}
            {conflict ? (
              <DraftConflictPanel
                testId={`sprint-${sprintNo}-conflict`}
                message={changedByMessage(saved?.changedByRole, conflictMessage)}
                disabled={busy}
                draft={<p>{slots.map((id, k) => `${PLACE_LABELS[k]} ${label(id)}`).join(" · ")}</p>}
                server={
                  <p>{savedSlots.map((id, k) => `${PLACE_LABELS[k]} ${label(id)}`).join(" · ")}</p>
                }
                onKeepDraft={() => {
                  saveDraft(
                    draftKey("points-sprint", raceId, String(sprintNo)),
                    slots,
                    saved?.version ?? 0,
                  );
                  setSprintBase({ ...sprintBase, [sprintNo]: saved?.version ?? 0 });
                  setConflictMessage(null);
                }}
                onUseServer={() => dropSprintDraft(sprintNo)}
              />
            ) : null}
            {editable ? (
              <>
                {riderPad({
                  testId: `sprint-${sprintNo}-pad`,
                  disabledIds: [],
                  onPick: (id) => tapSprintRider(sprintNo, id),
                })}
                <p>
                  <button
                    type="button"
                    className="button"
                    disabled={busy || writesBlocked || !dirty || conflict}
                    data-testid={`sprint-${sprintNo}-save`}
                    onClick={() => saveSprint(sprintNo)}
                  >
                    Save sprint {sprintNo}
                  </button>{" "}
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy}
                    onClick={() => {
                      setSprintDraft(sprintNo, EMPTY_SLOTS);
                      setActiveSlot({ sprintNo, index: 0 });
                    }}
                  >
                    Clear places
                  </button>
                </p>
              </>
            ) : null}
          </section>
        );
      })}

      <section aria-labelledby="final-heading" data-testid="final-lap-section">
        <h2 id="final-heading">Final-lap order</h2>
        <p className="status__body">
          Tap riders in the order they cross the line on the final lap. The first four also score
          the final sprint. To fix the order, drag a rider by the ⠿ handle, use ↑ / ↓, or type a
          place.
        </p>
        {missing.length > 0 ? (
          <p className="status__body status__body--error" role="status" data-testid="final-missing">
            Not in the order yet: {missing.map((r) => `#${r.number}`).join(", ")}
          </p>
        ) : null}
        <ol className="points-order" data-testid="final-order-list" ref={finalListRef}>
          {finalOrder.map((id, index) => (
            <li
              key={id}
              className={`points-order__row${drag?.id === id ? " programme-row--dragging" : ""}`}
              data-testid={`final-row-${index + 1}`}
              data-drop-line={dropLineForRow(drag, index) ?? undefined}
            >
              {editable ? (
                <button
                  type="button"
                  className="programme-drag-handle"
                  aria-label={`Reorder ${label(id)}: drag, or use arrow up and down keys`}
                  data-testid={`final-drag-${index + 1}`}
                  disabled={busy}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setDrag({ id, from: index, to: index });
                  }}
                  onPointerMove={(event) => {
                    if (drag?.id === id) {
                      setDrag({ id, from: index, to: finalDropIndex(index, event.clientY) });
                    }
                  }}
                  onPointerUp={(event) => {
                    if (drag?.id !== id) return;
                    const to = finalDropIndex(index, event.clientY);
                    setDrag(null);
                    if (to !== index) setOrder(placeInOrder(finalOrder, id, to + 1));
                  }}
                  onPointerCancel={() => setDrag(null)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    setOrder(nudgeInOrder(finalOrder, id, event.key === "ArrowUp" ? -1 : 1));
                  }}
                >
                  ⠿
                </button>
              ) : null}
              <span className="points-order__place">{index + 1}.</span>
              <span className="points-order__rider">
                {label(id)} {byId.get(id)?.name}
                {outStatus(id) ? ` (${outStatus(id)}, no final sprint points)` : ""}
              </span>
              {editable ? (
                <span className="points-order__actions">
                  <label>
                    <span className="visually-hidden">Place for rider {label(id)}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={finalOrder.length}
                      className="points-order__input"
                      defaultValue={index + 1}
                      key={`${id}-${index}`}
                      disabled={busy}
                      onBlur={(event) => {
                        const place = Number(event.currentTarget.value);
                        if (Number.isFinite(place) && place !== index + 1) {
                          setOrder(placeInOrder(finalOrder, id, place));
                        }
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy || index === 0}
                    aria-label={`Move ${label(id)} up`}
                    onClick={() => setOrder(nudgeInOrder(finalOrder, id, -1))}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy || index === finalOrder.length - 1}
                    aria-label={`Move ${label(id)} down`}
                    onClick={() => setOrder(nudgeInOrder(finalOrder, id, 1))}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy}
                    aria-label={`Remove ${label(id)} from the order`}
                    onClick={() => setOrder(removeFromOrder(finalOrder, id))}
                  >
                    ✕
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ol>
        {orderDirty ? <NotSavedBadge testId="final-not-saved" /> : null}
        {orderConflict ? (
          <DraftConflictPanel
            testId="final-conflict"
            message={changedByMessage(points.finalLapOrder.changedByRole, conflictMessage)}
            disabled={busy}
            draft={<OrderList ids={finalOrder} label={label} />}
            server={<OrderList ids={points.finalLapOrder.entryIds} label={label} />}
            onKeepDraft={() => {
              saveDraft(draftKey("points-order", raceId), finalOrder, points.finalLapOrder.version);
              setOrderBase(points.finalLapOrder.version);
              setConflictMessage(null);
            }}
            onUseServer={dropOrderDraft}
          />
        ) : null}
        {editable ? (
          <>
            {riderPad({
              testId: "final-pad",
              disabledIds: finalOrder,
              onPick: (id) => setOrder(appendToOrder(finalOrder, id)),
            })}
            <p>
              <button
                type="button"
                className="button"
                disabled={busy || writesBlocked || !orderDirty || orderConflict}
                data-testid="final-save"
                onClick={saveOrder}
              >
                Save final-lap order
              </button>
            </p>
          </>
        ) : null}
      </section>

      {canMoveStatus && race.status === "racing" ? (
        <section aria-labelledby="provisional-heading" data-testid="provisional-section">
          <h2 id="provisional-heading">Finish the race</h2>
          {missing.length > 0 ? (
            <p className="status__body status__body--error" role="status">
              The final-lap order is missing {missing.map((r) => `#${r.number}`).join(", ")}.
            </p>
          ) : null}
          <p>
            <button
              type="button"
              className="button"
              disabled={busy || writesBlocked || unsaved}
              data-testid="points-provisional"
              onClick={() => void moveToProvisional(false)}
            >
              Move to provisional
            </button>
          </p>
          {unsaved ? (
            <p className="status__body">Save or clear your unsaved changes first.</p>
          ) : null}
          {offerAcknowledge ? (
            <p>
              <button
                type="button"
                className="button button--secondary"
                disabled={busy || writesBlocked || unsaved}
                data-testid="points-provisional-anyway"
                onClick={() => void moveToProvisional(true)}
              >
                Move to provisional anyway
              </button>
            </p>
          ) : null}
        </section>
      ) : null}

      <PointsRaceList meetingId={meetingId} currentRaceId={raceId} />

      {canLap ? (
        <section aria-labelledby="lap-heading" data-testid="lap-section">
          <h2 id="lap-heading">Lap gains and losses</h2>
          <p className="status__body">Choose the rider, then record a gain or loss.</p>
          {riderPad({ testId: "lap-pad", disabledIds: [], onPick: setLapRider })}
          <p data-testid="lap-selected">Selected: {label(lapRider)}</p>
          <p>
            <button
              type="button"
              className="button"
              disabled={busy || writesBlocked || Boolean(pendingLap) || !lapRider || !open}
              data-testid="lap-gain"
              onClick={() => addLap(1)}
            >
              Lap gain +1
            </button>{" "}
            <button
              type="button"
              className="button button--secondary"
              disabled={busy || writesBlocked || Boolean(pendingLap) || !lapRider || !open}
              data-testid="lap-loss"
              onClick={() => addLap(-1)}
            >
              Lap loss −1
            </button>
          </p>
          {points.lapEvents.length > 0 ? (
            <ul className="points-laps" data-testid="lap-events">
              {points.lapEvents.map((event) => (
                <li key={event.id}>
                  {label(event.entryId)} {event.delta > 0 ? "+1" : "−1"} lap
                  {event.voided ? " (voided)" : ""}
                  {!event.voided && open ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="button button--secondary"
                        disabled={busy || writesBlocked}
                        onClick={() => {
                          if (reasonMissing()) return;
                          const body = { id: event.id, ...correction };
                          void run(
                            () =>
                              voidLapEvent(
                                raceId,
                                event.id,
                                keyFor("void", body),
                                correction.reason,
                              ),
                            "Lap event voided.",
                          );
                        }}
                      >
                        Void
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function OrderList({ ids, label }: { ids: readonly string[]; label: (id: string) => string }) {
  if (ids.length === 0) {
    return <p>No riders placed.</p>;
  }
  return (
    <ol>
      {ids.map((id) => (
        <li key={id}>{label(id)}</li>
      ))}
    </ol>
  );
}
