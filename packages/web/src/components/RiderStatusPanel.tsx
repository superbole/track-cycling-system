import {
  RIDER_STATUS_CODES,
  type RiderStatusCode,
  type StartListEntryOfficial,
  type UpdateStartListRiderStatusInput,
} from "@tcs/shared";
import { useState } from "react";

type Props = {
  rows: readonly StartListEntryOfficial[];
  pending: boolean;
  /** True when the signed-in role may change this rider from `from` to `to` right now. */
  canChange: (from: RiderStatusCode | null, to: RiderStatusCode | null) => boolean;
  onApply: (row: StartListEntryOfficial, input: UpdateStartListRiderStatusInput) => void;
};

function RiderStatusRow({
  row,
  pending,
  canChange,
  onApply,
}: Omit<Props, "rows"> & { row: StartListEntryOfficial }) {
  const [status, setStatus] = useState<RiderStatusCode | "">(row.status ?? "");
  const [note, setNote] = useState(row.statusNote ?? "");
  const [relToPlace, setRelToPlace] = useState(
    row.relToPlace != null ? String(row.relToPlace) : "",
  );
  const next = status === "" ? null : status;
  const relMissing = next === "REL" && !(Number(relToPlace) >= 1);
  const options = RIDER_STATUS_CODES.filter((code) => canChange(row.status, code));
  const canClear = row.status !== null && canChange(row.status, null);
  const unchanged =
    next === row.status &&
    note.trim() === (row.statusNote ?? "") &&
    (next !== "REL" || Number(relToPlace) === row.relToPlace);
  if (options.length === 0 && !canClear) {
    return null;
  }
  return (
    <li className="status-panel__row" data-testid={`status-row-${row.entryId}`}>
      <span className="start-list-row__name">
        #{row.entry.raceNumber} {row.status ? <strong>{row.status}</strong> : null}
      </span>
      <select
        className="input status-panel__code"
        aria-label={`Status for rider ${row.entry.raceNumber}`}
        value={status}
        disabled={pending}
        onChange={(event) => setStatus(event.target.value as RiderStatusCode | "")}
      >
        <option value="" disabled={!canClear && row.status !== null}>
          {canClear || row.status === null ? "No status" : "—"}
        </option>
        {RIDER_STATUS_CODES.map((code) => (
          <option key={code} value={code} disabled={!options.includes(code) && code !== row.status}>
            {code}
          </option>
        ))}
      </select>
      {next === "REL" ? (
        <input
          className="input status-panel__place"
          type="number"
          min={1}
          placeholder="Place"
          aria-label={`Relegated to place for rider ${row.entry.raceNumber}`}
          value={relToPlace}
          disabled={pending}
          onChange={(event) => setRelToPlace(event.target.value)}
        />
      ) : null}
      <input
        className="input status-panel__note"
        type="text"
        maxLength={500}
        placeholder="Note (optional)"
        aria-label={`Status note for rider ${row.entry.raceNumber}`}
        value={note}
        disabled={pending || next === null}
        onChange={(event) => setNote(event.target.value)}
      />
      <button
        type="button"
        className="button button--small button--secondary"
        disabled={pending || unchanged || relMissing}
        onClick={() =>
          onApply(row, {
            status: next,
            statusNote: next === null ? null : note.trim() === "" ? null : note.trim(),
            ...(next === "REL" ? { relToPlace: Number(relToPlace) } : {}),
          })
        }
      >
        Apply
      </button>
    </li>
  );
}

/** Set or clear any of the seven rider status codes, with a note and REL place. */
export function RiderStatusPanel({ rows, ...rest }: Props) {
  return (
    <section className="status-panel" aria-label="Rider status" data-testid="rider-status-panel">
      <h2 className="start-list-section__title">Rider status</h2>
      <ul className="start-list-ul">
        {rows.map((row) => (
          <RiderStatusRow key={`${row.entryId}-${row.version}`} row={row} {...rest} />
        ))}
      </ul>
    </section>
  );
}
