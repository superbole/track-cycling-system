import {
  RIDER_STATUS_CODES,
  type FinishOrderResponse,
  type PointsRaceEntryResponse,
  type RaceResponse,
  type RiderStatusCode,
  type Role,
  type StartListResponse,
} from "@tcs/shared";
import type { ReactNode } from "react";
import {
  createLapEvent,
  putFinalLapOrder,
  putFinishOrder,
  putSprint,
  putWinnerTime,
  updateStartListRiderStatus,
  voidLapEvent,
} from "../../api";
import {
  formatWinnerTimeInput,
  parseWinnerTime,
  positionsOf,
  rowsEqual,
  rowsFromServer,
  toPutEntries,
  type FinishRow,
} from "../../lib/finishOrderDraft";
import { canTakeSprintOrLap } from "../../lib/pointsRaceRiders";
import { formatWinnerTime } from "../../lib/recordLabels";
import { TableScroll } from "../TableScroll";
import { CorrectionForm, type CorrectionContext } from "./CorrectionForm";
import { OrderEditor } from "./OrderEditor";

export type ReviewSectionsProps = CorrectionContext & {
  race: RaceResponse;
  startList: StartListResponse;
  /** Points Race only. */
  points: PointsRaceEntryResponse | null;
  /** Scratch and 1500m only. */
  finish: FinishOrderResponse | null;
  categoryName: (categoryId: string) => string;
};

type Rider = StartListResponse["entries"][number];
type Labels = { riders: Rider[]; label: (entryId: string | null) => string };

const PLACES = ["1st", "2nd", "3rd", "4th"];
/** These riders take no place from an entered order (SPEC.md 4.5); REL riders still do. */
const placeable = (rider: Rider): boolean => rider.status === null || rider.status === "REL";

/**
 * Riders a sprint or lap correction offers: the same as the Points Race entry screen, plus any
 * already chosen here, so a saved place stays visible after the rider left the race.
 */
const offered = (riders: readonly Rider[], chosen: readonly (string | null)[]): Rider[] =>
  riders.filter((rider) => canTakeSprintOrLap(rider) || chosen.includes(rider.entryId));

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="review-section" aria-labelledby={`${id}-heading`} data-testid={id}>
      <h2 id={`${id}-heading`}>{title}</h2>
      {children}
    </section>
  );
}

function RiderSelect({
  label,
  value,
  riders,
  nameOf,
  onChange,
  disabled,
  emptyLabel,
  testId,
}: {
  label: string;
  value: string | null;
  riders: readonly Rider[];
  nameOf: (entryId: string) => string;
  onChange: (entryId: string | null) => void;
  disabled: boolean;
  emptyLabel: string;
  testId: string;
}) {
  return (
    <label className="correction__field">
      <span>{label}</span>
      <select
        className="form-field__input"
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || null)}
        data-testid={testId}
      >
        <option value="">{emptyLabel}</option>
        {riders.map((rider) => (
          <option key={rider.entryId} value={rider.entryId}>
            {nameOf(rider.entryId)}
          </option>
        ))}
      </select>
    </label>
  );
}

function OrderView({ rows, label }: { rows: readonly FinishRow[]; label: Labels["label"] }) {
  if (rows.length === 0) {
    return <p className="status__body">No riders placed.</p>;
  }
  const positions = positionsOf(rows);
  return (
    <ol className="review-order">
      {rows.map((row, index) => (
        <li key={row.entryId}>
          <strong>{positions[index]}.</strong> {label(row.entryId)}
          {row.tiedWithPrevious ? " (draw)" : ""}
        </li>
      ))}
    </ol>
  );
}

type StatusValues = {
  entryId: string | null;
  status: RiderStatusCode | null;
  relToPlace: string;
  note: string;
};

function EntriesSection({
  riders,
  label,
  categoryName,
  ...context
}: CorrectionContext & Labels & { categoryName: (id: string) => string }) {
  const rowOf = (entryId: string | null) => riders.find((rider) => rider.entryId === entryId);
  const valuesFor = (entryId: string | null): StatusValues => {
    const row = rowOf(entryId);
    return {
      entryId,
      status: row?.status ?? null,
      relToPlace: row?.relToPlace ? String(row.relToPlace) : "",
      note: row?.statusNote ?? "",
    };
  };
  return (
    <Section id="review-entries" title="Entries and statuses">
      {riders.length === 0 ? (
        <p className="status__body">No riders on the start list.</p>
      ) : (
        <TableScroll>
          <table className="programme-table">
            <thead>
              <tr>
                <th>Start</th>
                <th>No.</th>
                <th>Rider</th>
                <th>Category</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {riders.map((rider) => (
                <tr key={rider.entryId}>
                  <td data-label="Start">{rider.startPosition}</td>
                  <td data-label="No.">{rider.entry.raceNumber}</td>
                  <td data-label="Rider">
                    {rider.entry.firstName} {rider.entry.lastName}
                  </td>
                  <td data-label="Category">{categoryName(rider.entry.categoryId)}</td>
                  <td data-label="Status">
                    {rider.status ?? "–"}
                    {rider.relToPlace ? ` to place ${rider.relToPlace}` : ""}
                    {rider.statusNote ? ` (${rider.statusNote})` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <CorrectionForm<StatusValues>
        {...context}
        id="status"
        buttonLabel="Correct a rider status"
        initial={() => valuesFor(null)}
        resource={{
          key: (v) => v.entryId ?? "",
          version: (v) => rowOf(v.entryId)?.version ?? 0,
          server: (v) => valuesFor(v.entryId),
        }}
        describe={(v) => (
          <p>
            {label(v.entryId)}: {v.status ?? "No status"}
            {v.status === "REL" ? ` to place ${v.relToPlace}` : ""}
            {v.note ? ` (${v.note})` : ""}
          </p>
        )}
        problem={(v) => {
          const row = rowOf(v.entryId);
          if (!row) return "Choose a rider.";
          if (v.status === "REL" && !/^[1-9]\d*$/.test(v.relToPlace)) {
            return "Enter the place the rider is relegated to.";
          }
          return JSON.stringify(v) === JSON.stringify(valuesFor(v.entryId))
            ? "Nothing changed yet."
            : null;
        }}
        save={(v, version, reason, key) =>
          updateStartListRiderStatus(
            context.raceId,
            v.entryId!,
            {
              status: v.status,
              statusNote: v.status === null ? null : v.note.trim() || null,
              ...(v.status === "REL" ? { relToPlace: Number(v.relToPlace) } : {}),
              reason,
            },
            key,
            version,
          )
        }
      >
        {(v, set, disabled) => (
          <>
            <RiderSelect
              label="Rider"
              value={v.entryId}
              riders={riders}
              nameOf={label}
              onChange={(entryId) => set(valuesFor(entryId))}
              disabled={disabled}
              emptyLabel="Choose a rider"
              testId="correction-status-rider"
            />
            <label className="correction__field">
              <span>Status</span>
              <select
                className="form-field__input"
                value={v.status ?? ""}
                disabled={disabled || v.entryId === null}
                onChange={(event) =>
                  set({ ...v, status: (event.target.value || null) as RiderStatusCode | null })
                }
                data-testid="correction-status-code"
              >
                <option value="">No status</option>
                {RIDER_STATUS_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
            {v.status === "REL" ? (
              <label className="correction__field">
                <span>Relegated to place</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  className="form-field__input"
                  value={v.relToPlace}
                  disabled={disabled}
                  onChange={(event) => set({ ...v, relToPlace: event.target.value })}
                />
              </label>
            ) : null}
            {v.status !== null ? (
              <label className="correction__field">
                <span>Status note (optional)</span>
                <input
                  type="text"
                  maxLength={500}
                  className="form-field__input"
                  value={v.note}
                  disabled={disabled}
                  onChange={(event) => set({ ...v, note: event.target.value })}
                />
              </label>
            ) : null}
          </>
        )}
      </CorrectionForm>
    </Section>
  );
}

type SprintValues = { sprintNo: number; places: (string | null)[] };

function SprintsSection({
  riders,
  label,
  points,
  ...context
}: CorrectionContext & Labels & { points: PointsRaceEntryResponse }) {
  const intermediate = points.sprintLaps.slice(0, -1);
  const savedOf = (sprintNo: number) => points.sprints.find((s) => s.sprintNo === sprintNo);
  const valuesFor = (sprintNo: number): SprintValues => {
    const s = savedOf(sprintNo);
    return {
      sprintNo,
      places: s
        ? [s.firstEntryId, s.secondEntryId, s.thirdEntryId, s.fourthEntryId]
        : [null, null, null, null],
    };
  };
  const finalLap = points.sprintLaps.at(-1);
  const rows = [
    ...intermediate.map((lap, index) => ({
      name: String(index + 1),
      lap,
      places: valuesFor(index + 1).places,
    })),
    ...(finalLap === undefined
      ? []
      : [
          {
            name: "Final",
            lap: finalLap,
            places: PLACES.map((_, i) => points.finalLapOrder.finalSprintEntryIds[i] ?? null),
          },
        ]),
  ];
  return (
    <Section id="review-sprints" title="Sprints">
      <TableScroll>
        <table className="programme-table">
          <thead>
            <tr>
              <th>Sprint</th>
              <th>Lap</th>
              {PLACES.map((place) => (
                <th key={place}>{place}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <td data-label="Sprint">{row.name}</td>
                <td data-label="Lap">{row.lap}</td>
                {PLACES.map((place, i) => (
                  <td key={place} data-label={place}>
                    {label(row.places[i] ?? null)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <p className="status__body">The final sprint comes from the final-lap order.</p>
      {intermediate.length > 0 ? (
        <CorrectionForm<SprintValues>
          {...context}
          id="sprint"
          buttonLabel="Correct a sprint"
          initial={() => valuesFor(1)}
          resource={{
            key: (v) => String(v.sprintNo),
            version: (v) => savedOf(v.sprintNo)?.version ?? 0,
            server: (v) => valuesFor(v.sprintNo),
            changedBy: (v) => savedOf(v.sprintNo)?.changedByRole,
          }}
          describe={(v) => (
            <p>
              Sprint {v.sprintNo}:{" "}
              {PLACES.map((place, i) => `${place} ${label(v.places[i] ?? null)}`).join(", ")}
            </p>
          )}
          problem={(v) => {
            const chosen = v.places.filter((id) => id !== null);
            if (new Set(chosen).size !== chosen.length) {
              return "A rider cannot take two places in one sprint.";
            }
            return JSON.stringify(v) === JSON.stringify(valuesFor(v.sprintNo))
              ? "Nothing changed yet."
              : null;
          }}
          save={(v, version, reason, key) =>
            putSprint(
              context.raceId,
              v.sprintNo,
              {
                firstEntryId: v.places[0] ?? null,
                secondEntryId: v.places[1] ?? null,
                thirdEntryId: v.places[2] ?? null,
                fourthEntryId: v.places[3] ?? null,
                version,
                reason,
              },
              key,
            )
          }
        >
          {(v, set, disabled) => (
            <>
              <label className="correction__field">
                <span>Sprint</span>
                <select
                  className="form-field__input"
                  value={v.sprintNo}
                  disabled={disabled}
                  onChange={(event) => set(valuesFor(Number(event.target.value)))}
                  data-testid="correction-sprint-no"
                >
                  {intermediate.map((lap, index) => (
                    <option key={lap} value={index + 1}>
                      Sprint {index + 1} (lap {lap})
                    </option>
                  ))}
                </select>
              </label>
              {PLACES.map((place, i) => (
                <RiderSelect
                  key={place}
                  label={place}
                  value={v.places[i] ?? null}
                  riders={offered(riders, [...valuesFor(v.sprintNo).places, v.places[i] ?? null])}
                  nameOf={label}
                  onChange={(entryId) =>
                    set({ ...v, places: v.places.map((id, k) => (k === i ? entryId : id)) })
                  }
                  disabled={disabled}
                  emptyLabel="No rider"
                  testId={`correction-sprint-place-${i + 1}`}
                />
              ))}
            </>
          )}
        </CorrectionForm>
      ) : null}
    </Section>
  );
}

type LapValues =
  | { action: "gain" | "loss"; entryId: string | null; lapEventId: null }
  | { action: "void"; entryId: null; lapEventId: string | null };

function LapEventsSection({
  riders,
  label,
  points,
  ...context
}: CorrectionContext & Labels & { points: PointsRaceEntryResponse }) {
  const active = points.lapEvents.filter((event) => !event.voided);
  const eventText = (event: PointsRaceEntryResponse["lapEvents"][number]): string =>
    `${label(event.entryId)} ${event.delta > 0 ? "+1" : "−1"} lap`;
  return (
    <Section id="review-laps" title="Lap gains and losses">
      {points.lapEvents.length === 0 ? (
        <p className="status__body">No lap gains or losses.</p>
      ) : (
        <ul className="review-list">
          {points.lapEvents.map((event) => (
            <li key={event.id}>
              {eventText(event)}
              {event.lapNo ? ` at lap ${event.lapNo}` : ""}
              {event.voided ? " (voided)" : ""}
            </li>
          ))}
        </ul>
      )}
      <CorrectionForm<LapValues>
        {...context}
        id="lap"
        buttonLabel="Correct lap gains and losses"
        initial={() => ({ action: "gain", entryId: null, lapEventId: null })}
        // Lap events only add or void rows, so they have no version (SPEC.md 6.1).
        resource={{ key: () => "", version: () => 0, server: (v) => v }}
        describe={() => null}
        problem={(v) => {
          if (v.action === "void") {
            return active.some((event) => event.id === v.lapEventId)
              ? null
              : "Choose the lap event to void.";
          }
          return v.entryId ? null : "Choose a rider.";
        }}
        save={(v, _version, reason, key) =>
          v.action === "void"
            ? voidLapEvent(context.raceId, v.lapEventId!, key, reason)
            : createLapEvent(
                context.raceId,
                { entryId: v.entryId!, delta: v.action === "gain" ? 1 : -1, reason },
                key,
              )
        }
      >
        {(v, set, disabled) => (
          <>
            <label className="correction__field">
              <span>Correction</span>
              <select
                className="form-field__input"
                value={v.action}
                disabled={disabled}
                onChange={(event) => {
                  const action = event.target.value as LapValues["action"];
                  set(
                    action === "void"
                      ? { action, entryId: null, lapEventId: null }
                      : { action, entryId: v.entryId, lapEventId: null },
                  );
                }}
                data-testid="correction-lap-action"
              >
                <option value="gain">Add a lap gain (+1)</option>
                <option value="loss">Add a lap loss (−1)</option>
                <option value="void" disabled={active.length === 0}>
                  Void a recorded lap event
                </option>
              </select>
            </label>
            {v.action === "void" ? (
              <label className="correction__field">
                <span>Lap event</span>
                <select
                  className="form-field__input"
                  value={v.lapEventId ?? ""}
                  disabled={disabled}
                  onChange={(event) => set({ ...v, lapEventId: event.target.value || null })}
                  data-testid="correction-lap-event"
                >
                  <option value="">Choose a lap event</option>
                  {active.map((event) => (
                    <option key={event.id} value={event.id}>
                      {eventText(event)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <RiderSelect
                label="Rider"
                value={v.entryId}
                riders={offered(riders, [v.entryId])}
                nameOf={label}
                onChange={(entryId) => set({ ...v, entryId })}
                disabled={disabled}
                emptyLabel="Choose a rider"
                testId="correction-lap-rider"
              />
            )}
          </>
        )}
      </CorrectionForm>
    </Section>
  );
}

function OrderSection({
  id,
  title,
  buttonLabel,
  server,
  version,
  changedByRole,
  allowDraws,
  missing,
  save,
  riders,
  label,
  ...context
}: CorrectionContext &
  Labels & {
    id: string;
    title: string;
    buttonLabel: string;
    server: FinishRow[];
    version: number;
    changedByRole: Role | null | undefined;
    allowDraws: boolean;
    missing: string[];
    save: (rows: FinishRow[], version: number, reason: string, key: string) => Promise<unknown>;
  }) {
  return (
    <Section id={`review-${id}`} title={title}>
      <OrderView rows={server} label={label} />
      {missing.length > 0 ? (
        <p className="status__body status__body--error" data-testid={`review-${id}-missing`}>
          Not in the order: {missing.map(label).join(", ")}
        </p>
      ) : null}
      <CorrectionForm<FinishRow[]>
        {...context}
        id={id}
        buttonLabel={buttonLabel}
        initial={() => server}
        resource={{
          key: () => "",
          version: () => version,
          server: () => server,
          changedBy: () => changedByRole,
        }}
        describe={(rows) => <OrderView rows={rows} label={label} />}
        problem={(rows) => (rowsEqual(rows, server) ? "Nothing changed yet." : null)}
        save={save}
      >
        {(rows, set, disabled) => (
          <OrderEditor
            rows={rows}
            onChange={set}
            candidates={riders.filter(placeable)}
            label={label}
            allowDraws={allowDraws}
            disabled={disabled}
          />
        )}
      </CorrectionForm>
    </Section>
  );
}

type TimeValues = { overall: string; categories: Record<string, string> };

function WinnerTimeSection({
  race,
  finish,
  categoryName,
  ...context
}: CorrectionContext & {
  race: RaceResponse;
  finish: FinishOrderResponse;
  categoryName: (id: string) => string;
}) {
  const text = (ms: number | null): string => (ms === null ? "" : formatWinnerTimeInput(ms));
  const { overall, categories } = finish.winnerTime;
  const server = (): TimeValues => ({
    overall: text(overall.timeMs),
    categories: Object.fromEntries(categories.map((c) => [c.categoryId, text(c.timeMs)])),
  });
  const bad = (value: string): boolean => value.trim() !== "" && parseWinnerTime(value) === null;
  const timeField = (
    name: string,
    value: string,
    onChange: (value: string) => void,
    disabled: boolean,
    testId: string,
  ) => (
    <label key={testId} className="correction__field">
      <span>{name}</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="1:58.420"
        className="form-field__input"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        data-testid={testId}
      />
    </label>
  );
  return (
    <Section id="review-time" title="Winner’s time">
      <ul className="review-list">
        <li>
          {categories.length > 0 ? "Overall: " : ""}
          {formatWinnerTime(overall.timeMs) || "No time"}
        </li>
        {categories.map((c) => (
          <li key={c.categoryId}>
            {categoryName(c.categoryId)}: {formatWinnerTime(c.timeMs) || "No time"}
          </li>
        ))}
      </ul>
      <CorrectionForm<TimeValues>
        {...context}
        id="time"
        buttonLabel="Correct the winner’s time"
        initial={server}
        resource={{
          key: () => "",
          version: () => finish.winnerTimeVersion,
          server,
          changedBy: () => finish.winnerTimeChangedByRole,
        }}
        describe={(v) => <p>{v.overall || "No time"}</p>}
        problem={(v) => {
          if ([v.overall, ...Object.values(v.categories)].some(bad)) {
            return "Enter the time as m:ss.fff, for example 1:58.420.";
          }
          if (race.discipline === "1500m" && v.overall.trim() === "") {
            return "A 1500 needs a winner’s time.";
          }
          return JSON.stringify(v) === JSON.stringify(server()) ? "Nothing changed yet." : null;
        }}
        save={(v, version, reason, key) =>
          putWinnerTime(
            context.raceId,
            {
              overallMs: parseWinnerTime(v.overall),
              ...(categories.length > 0
                ? {
                    categoryWinners: Object.entries(v.categories).flatMap(([categoryId, value]) => {
                      const timeMs = parseWinnerTime(value);
                      return timeMs === null ? [] : [{ categoryId, timeMs }];
                    }),
                  }
                : {}),
              reason,
            },
            key,
            version,
          )
        }
      >
        {(v, set, disabled) => (
          <>
            {timeField(
              "Winner’s time",
              v.overall,
              (value) => set({ ...v, overall: value }),
              disabled,
              "correction-time-overall",
            )}
            {categories.map((c) =>
              timeField(
                `${categoryName(c.categoryId)} winner (optional)`,
                v.categories[c.categoryId] ?? "",
                (value) => set({ ...v, categories: { ...v.categories, [c.categoryId]: value } }),
                disabled,
                `correction-time-${c.categoryId}`,
              ),
            )}
          </>
        )}
      </CorrectionForm>
    </Section>
  );
}

/**
 * Everything the officials entered for the race, for the PC to check before signing off, each
 * with a correction that needs a reason (SPEC.md 6.5 C).
 */
export function ReviewSections({
  race,
  startList,
  points,
  finish,
  categoryName,
  ...context
}: ReviewSectionsProps) {
  const riders = [...startList.entries].sort((a, b) => a.startPosition - b.startPosition);
  const byId = new Map(riders.map((rider) => [rider.entryId, rider]));
  const label = (entryId: string | null): string => {
    if (entryId === null) return "–";
    const entry = byId.get(entryId)?.entry;
    return entry ? `#${entry.raceNumber} ${entry.firstName} ${entry.lastName}` : "Unknown rider";
  };
  const shared = { ...context, riders, label };
  const finishRows = finish ? rowsFromServer(finish.entries) : [];
  const placed = new Set(finishRows.map((row) => row.entryId));
  return (
    <>
      <EntriesSection {...shared} categoryName={categoryName} />
      {points ? (
        <>
          <SprintsSection {...shared} points={points} />
          <LapEventsSection {...shared} points={points} />
          <OrderSection
            {...shared}
            id="final-lap"
            title="Final-lap order"
            buttonLabel="Correct the final-lap order"
            server={points.finalLapOrder.entryIds.map((entryId) => ({
              entryId,
              tiedWithPrevious: false,
            }))}
            version={points.finalLapOrder.version}
            changedByRole={points.finalLapOrder.changedByRole}
            allowDraws={false}
            missing={points.finalLapOrder.missingEntryIds}
            save={(rows, version, reason, key) =>
              putFinalLapOrder(
                context.raceId,
                rows.map((row) => row.entryId),
                version,
                key,
                reason,
              )
            }
          />
        </>
      ) : null}
      {finish ? (
        <>
          <OrderSection
            {...shared}
            id="finish"
            title="Finishing order"
            buttonLabel="Correct the finishing order"
            server={finishRows}
            version={finish.finishOrderVersion}
            changedByRole={finish.finishOrderChangedByRole}
            allowDraws
            missing={riders
              .filter((rider) => placeable(rider) && !placed.has(rider.entryId))
              .map((rider) => rider.entryId)}
            save={(rows, version, reason, key) =>
              putFinishOrder(context.raceId, { entries: toPutEntries(rows), reason }, key, version)
            }
          />
          <WinnerTimeSection {...context} race={race} finish={finish} categoryName={categoryName} />
        </>
      ) : null}
    </>
  );
}
