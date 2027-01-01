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
import { PointsRaceList } from "../components/PointsRaceList";
import { TableScroll } from "../components/TableScroll";
import { disciplineLabel } from "../lib/disciplineLabel";
import { effectiveOfficialRoles } from "../lib/entryPermissions";
import { newIdempotencyKey } from "../lib/idempotency";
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

function errorText(error: unknown, fallback: string): string {
  return isApiError(error) ? error.message : fallback;
}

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
  const [dragId, setDragId] = useState<string | null>(null);
  const [offerAcknowledge, setOfferAcknowledge] = useState(false);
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
      setDrafts({});
      setOrderDraft(null);
    } catch (error) {
      setPage({ kind: "error", message: errorText(error, "Unable to load Points Race entry") });
    }
  }, [meetingId, refresh]);

  useEffect(() => {
    const run = async () => {
      await load();
    };
    void run();
  }, [load]);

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
  const onTrack = riders.filter((r) => r.status === null);
  const missing = onTrack.filter((r) => !finalOrder.includes(r.entryId));

  const moveToProvisional = async (acknowledge: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      const payload = {
        status: "provisional" as const,
        ...(acknowledge ? { acknowledgeWarnings: true } : {}),
      };
      await updateRaceStatus(
        raceId,
        payload,
        keyFor(`provisional-${race.version}`, payload),
        race.version,
      );
      setOfferAcknowledge(false);
      const data = await refresh();
      setPage({ kind: "ok", auth, ...data });
      setNotice({ kind: "ok", text: "Race moved to provisional." });
    } catch (error) {
      if (isApiError(error) && error.code === "results_incomplete") {
        setOfferAcknowledge(true);
      }
      setNotice({ kind: "error", text: errorText(error, "Could not change the race status.") });
    } finally {
      setBusy(false);
    }
  };

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await action();
      const data = await refresh();
      setPage({ kind: "ok", auth, ...data });
      setNotice({ kind: "ok", text: success });
      return true;
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        try {
          const data = await refresh();
          setPage({ kind: "ok", auth, ...data });
        } catch {
          /* keep the current view; the message below still tells the official */
        }
        setNotice({
          kind: "error",
          text: "Someone else changed this. The latest values are shown; check and save again.",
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

  const tapSprintRider = (sprintNo: number, entryId: string) => {
    const slots = slotsFor(sprintNo);
    const index =
      activeSlot?.sprintNo === sprintNo ? activeSlot.index : (firstEmptySlot(slots) ?? null);
    if (index === null) return;
    const next = setSprintSlot(slots, index, entryId);
    setDrafts({ ...drafts, [sprintNo]: next });
    const nextEmpty = firstEmptySlot(next);
    setActiveSlot(nextEmpty === null ? null : { sprintNo, index: nextEmpty });
  };

  const saveSprint = (sprintNo: number) => {
    const slots = slotsFor(sprintNo);
    const version = points.sprints.find((s) => s.sprintNo === sprintNo)?.version ?? 0;
    const body = {
      firstEntryId: slots[0],
      secondEntryId: slots[1],
      thirdEntryId: slots[2],
      fourthEntryId: slots[3],
      version,
    };
    void run(
      () => putSprint(raceId, sprintNo, body, keyFor(`sprint-${sprintNo}`, body)),
      `Sprint ${sprintNo} saved.`,
    );
  };

  const saveOrder = () => {
    const version = points.finalLapOrder.version;
    void run(
      () =>
        putFinalLapOrder(
          raceId,
          finalOrder,
          version,
          keyFor("final-order", { finalOrder, version }),
        ),
      "Final-lap order saved. The final sprint points are now included.",
    );
  };

  const addLap = (delta: 1 | -1) => {
    if (!lapRider) return;
    const body = { entryId: lapRider, delta } as const;
    const count = points.lapEvents.length;
    void run(
      () => createLapEvent(raceId, body, keyFor("lap", { ...body, count })),
      `${delta === 1 ? "Lap gain" : "Lap loss"} recorded for ${label(lapRider)}.`,
    );
  };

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
      {riders.map((r) => (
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
                    disabled={busy || !dirty}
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
                      setDrafts({ ...drafts, [sprintNo]: EMPTY_SLOTS });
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
          the final sprint. To fix the order, drag a row (big screens), use ↑ / ↓, or type a place.
        </p>
        {missing.length > 0 ? (
          <p className="status__body status__body--error" role="status" data-testid="final-missing">
            Not in the order yet: {missing.map((r) => `#${r.number}`).join(", ")}
          </p>
        ) : null}
        <ol className="points-order" data-testid="final-order-list">
          {finalOrder.map((id, index) => (
            <li
              key={id}
              className="points-order__row"
              draggable={editable && !busy}
              data-testid={`final-row-${index + 1}`}
              onDragStart={() => setDragId(id)}
              onDragOver={(event) => {
                if (dragId) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragId && dragId !== id) {
                  setOrderDraft(placeInOrder(finalOrder, dragId, index + 1));
                }
                setDragId(null);
              }}
              onDragEnd={() => setDragId(null)}
            >
              <span className="points-order__place">{index + 1}.</span>
              <span className="points-order__rider">
                {label(id)} {byId.get(id)?.name}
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
                          setOrderDraft(placeInOrder(finalOrder, id, place));
                        }
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy || index === 0}
                    aria-label={`Move ${label(id)} up`}
                    onClick={() => setOrderDraft(nudgeInOrder(finalOrder, id, -1))}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy || index === finalOrder.length - 1}
                    aria-label={`Move ${label(id)} down`}
                    onClick={() => setOrderDraft(nudgeInOrder(finalOrder, id, 1))}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy}
                    aria-label={`Remove ${label(id)} from the order`}
                    onClick={() => setOrderDraft(removeFromOrder(finalOrder, id))}
                  >
                    ✕
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ol>
        {editable ? (
          <>
            {riderPad({
              testId: "final-pad",
              disabledIds: finalOrder,
              onPick: (id) => setOrderDraft(appendToOrder(finalOrder, id)),
            })}
            <p>
              <button
                type="button"
                className="button"
                disabled={busy || !orderDirty}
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
              disabled={busy || orderDirty}
              data-testid="points-provisional"
              onClick={() => void moveToProvisional(false)}
            >
              Move to provisional
            </button>
          </p>
          {orderDirty ? <p className="status__body">Save the final-lap order first.</p> : null}
          {offerAcknowledge ? (
            <p>
              <button
                type="button"
                className="button button--secondary"
                disabled={busy}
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
              disabled={busy || !lapRider || !open}
              data-testid="lap-gain"
              onClick={() => addLap(1)}
            >
              Lap gain +1
            </button>{" "}
            <button
              type="button"
              className="button button--secondary"
              disabled={busy || !lapRider || !open}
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
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () => voidLapEvent(raceId, event.id, keyFor("void", event.id)),
                            "Lap event voided.",
                          )
                        }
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
