import {
  addRider,
  moveRider,
  positionsOf,
  removeRider,
  toggleDraw,
  type FinishRow,
} from "../../lib/finishOrderDraft";

type Props = {
  rows: readonly FinishRow[];
  onChange: (rows: FinishRow[]) => void;
  /** Riders who may still be added, in start order. */
  candidates: readonly { entryId: string }[];
  label: (entryId: string) => string;
  /** Scratch and 1500m only: a rider may share the place above. */
  allowDraws: boolean;
  disabled: boolean;
};

/** Reorder, add and remove riders in a finishing or final-lap order. */
export function OrderEditor({ rows, onChange, candidates, label, allowDraws, disabled }: Props) {
  const positions = positionsOf(rows);
  const placed = new Set(rows.map((row) => row.entryId));
  const unplaced = candidates.filter((rider) => !placed.has(rider.entryId));
  return (
    <>
      <ol className="finish-order__list" data-testid="order-editor">
        {rows.map((row, index) => (
          <li key={row.entryId} className="finish-order__row">
            <span className="finish-order__place">{positions[index]}</span>
            <span>{label(row.entryId)}</span>
            <span className="finish-order__actions">
              <button
                type="button"
                className="button button--secondary button--small"
                aria-label={`Move ${label(row.entryId)} up`}
                disabled={disabled || index === 0}
                onClick={() => onChange(moveRider(rows, row.entryId, -1))}
              >
                Up
              </button>
              <button
                type="button"
                className="button button--secondary button--small"
                aria-label={`Move ${label(row.entryId)} down`}
                disabled={disabled || index === rows.length - 1}
                onClick={() => onChange(moveRider(rows, row.entryId, 1))}
              >
                Down
              </button>
              {allowDraws ? (
                <button
                  type="button"
                  className="button button--secondary button--small"
                  aria-label={`Draw with rider above: ${label(row.entryId)}`}
                  aria-pressed={row.tiedWithPrevious}
                  disabled={disabled || index === 0}
                  onClick={() => onChange(toggleDraw(rows, row.entryId))}
                >
                  Draw
                </button>
              ) : null}
              <button
                type="button"
                className="button button--secondary button--small"
                aria-label={`Remove ${label(row.entryId)}`}
                disabled={disabled}
                onClick={() => onChange(removeRider(rows, row.entryId))}
              >
                Remove
              </button>
            </span>
          </li>
        ))}
      </ol>
      {unplaced.length > 0 ? (
        <label className="correction__field">
          <span>Add a rider at the end</span>
          <select
            className="form-field__input"
            value=""
            disabled={disabled}
            data-testid="order-editor-add"
            onChange={(event) => {
              if (event.target.value) onChange(addRider(rows, event.target.value));
            }}
          >
            <option value="">Choose a rider</option>
            {unplaced.map((rider) => (
              <option key={rider.entryId} value={rider.entryId}>
                {label(rider.entryId)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </>
  );
}
