import {
  canPerform,
  type RaceResponse,
  type RaceResultsResponse,
  type Role,
  type SignOffGap,
} from "@tcs/shared";
import { useRef, useState } from "react";
import { isApiError, isSignOffConflict, reopenRace, signOffRace, updateRaceStatus } from "../api";
import { newIdempotencyKey } from "../lib/idempotency";
import { useLiveStatus } from "../live/liveContext";

export type SignOffPanelProps = {
  race: RaceResponse;
  results: RaceResultsResponse;
  roles: readonly Role[];
  /** Called after a successful write, or when the server sent newer results. */
  onChanged: (next?: { results: RaceResultsResponse; notice: string }) => void;
};

const STATE_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  start_list: "Start list",
  racing: "Racing",
  provisional: "Provisional",
  official: "Official",
  corrected: "Corrected",
  cancelled: "Cancelled",
};

const GAP_LABEL: Record<SignOffGap["gap"], string> = {
  final_lap_order: "missing from the final-lap order",
  place: "no place",
};

/** Race state, sign-off (Judge Referee, PC), reopen and return-to-provisional (PC). SPEC.md 4.7, 6.5 C. */
export function SignOffPanel({ race, results, roles, onChanged }: SignOffPanelProps) {
  const [recordFlagsConfirmed, setRecordFlagsConfirmed] = useState(false);
  const [gaps, setGaps] = useState<SignOffGap[]>([]);
  const [gapsConfirmed, setGapsConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  /** Warning from the server about missing places; the PC may move to provisional anyway. */
  const [incomplete, setIncomplete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { writesBlocked } = useLiveStatus();
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef<{ hash: string; key: string } | null>(null);

  const keyFor = (hash: string): string => {
    if (keyRef.current?.hash !== hash) {
      keyRef.current = { hash, key: newIdempotencyKey() };
    }
    return keyRef.current.key;
  };

  const canSignOff = canPerform(roles, "sign_off_results");
  const canConfirmRecords = canPerform(roles, "sign_off_record_flags");
  const canReopen = canPerform(roles, "reopen_official_to_corrected");
  const isPc = roles.includes("pc");
  const pendingRecords = results.recordCheck.pendingSignOff;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      if (isSignOffConflict(caught) && caught.code === "results_version_conflict") {
        setGaps([]);
        setGapsConfirmed(false);
        onChanged({
          results: caught.results,
          notice: "The results changed while you were reviewing. Check them, then sign off again.",
        });
      } else if (isSignOffConflict(caught) && caught.code === "sign_off_gaps_unconfirmed") {
        setGaps(caught.gaps);
        setGapsConfirmed(false);
      } else {
        setError(isApiError(caught) ? caught.message : "Request failed");
      }
    } finally {
      setBusy(false);
    }
  };

  const signOff = () =>
    run(async () => {
      const input = {
        resultsVersion: results.resultsVersion,
        recordFlagsConfirmed: pendingRecords && recordFlagsConfirmed,
        confirmGaps: gaps.length > 0 && gapsConfirmed,
      };
      await signOffRace(race.id, input, keyFor(`signoff:${JSON.stringify(input)}`));
      setGaps([]);
      onChanged();
    });

  const reopen = () =>
    run(async () => {
      const input = { reason: reason.trim() };
      await reopenRace(race.id, input, keyFor(`reopen:${JSON.stringify(input)}`));
      setReason("");
      onChanged();
    });

  const backToProvisional = (acknowledgeWarnings: boolean) =>
    run(async () => {
      try {
        await updateRaceStatus(
          race.id,
          { status: "provisional", ...(acknowledgeWarnings ? { acknowledgeWarnings: true } : {}) },
          keyFor(`provisional:${race.version}:${acknowledgeWarnings}`),
          race.version,
        );
      } catch (caught) {
        if (isApiError(caught) && caught.code === "results_incomplete") {
          setIncomplete(caught.message);
          return;
        }
        throw caught;
      }
      setIncomplete(null);
      onChanged();
    });

  return (
    <section className="signoff" aria-labelledby="signoff-heading" data-testid="signoff-panel">
      <h2 id="signoff-heading">Race state</h2>
      <p className="signoff__state" data-testid="race-state" data-state={race.status}>
        {STATE_LABEL[race.status] ?? race.status}
        {race.status === "provisional" ? " — not yet signed off" : ""}
      </p>

      {race.status === "provisional" && canSignOff ? (
        <div className="signoff__actions">
          {pendingRecords ? (
            canConfirmRecords ? (
              <label className="signoff__check">
                <input
                  type="checkbox"
                  checked={recordFlagsConfirmed}
                  onChange={(event) => setRecordFlagsConfirmed(event.target.checked)}
                  data-testid="confirm-records"
                />
                <span>Confirm the record flags shown below</span>
              </label>
            ) : null
          ) : null}

          {gaps.length > 0 ? (
            <div className="signoff__gaps" role="alert" data-testid="signoff-gaps">
              <p>These gaps are in the results. Confirm them to sign off anyway.</p>
              <ul>
                {gaps.map((gap) => (
                  <li key={`${gap.entryId}-${gap.gap}`}>
                    {gap.raceNumber} {gap.firstName} {gap.lastName}: {GAP_LABEL[gap.gap]}
                  </li>
                ))}
              </ul>
              <label className="signoff__check">
                <input
                  type="checkbox"
                  checked={gapsConfirmed}
                  onChange={(event) => setGapsConfirmed(event.target.checked)}
                  data-testid="confirm-gaps"
                />
                <span>I have seen these gaps and want to sign off</span>
              </label>
            </div>
          ) : null}

          <button
            type="button"
            className="button"
            onClick={() => void signOff()}
            disabled={busy || writesBlocked || (gaps.length > 0 && !gapsConfirmed)}
            data-testid="sign-off-button"
          >
            Sign off as official
          </button>
        </div>
      ) : null}

      {race.status === "official" && canReopen ? (
        <form
          className="signoff__actions"
          onSubmit={(event) => {
            event.preventDefault();
            void reopen();
          }}
        >
          <label htmlFor="reopen-reason">Reason for reopening (kept in the audit log)</label>
          <textarea
            id="reopen-reason"
            className="form-field__input"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            data-testid="reopen-reason"
          />
          <button
            type="submit"
            className="button button--danger"
            disabled={busy || writesBlocked || reason.trim().length === 0}
            data-testid="reopen-button"
          >
            Reopen for correction
          </button>
        </form>
      ) : null}

      {race.status === "official" && !canReopen ? (
        <p className="status__body">Only the PC can reopen an official result.</p>
      ) : null}

      {race.status === "corrected" && isPc ? (
        <div className="signoff__actions">
          {incomplete ? (
            <div className="signoff__gaps" role="alert" data-testid="provisional-incomplete">
              <p>{incomplete}</p>
            </div>
          ) : null}
          <button
            type="button"
            className="button"
            onClick={() => void backToProvisional(incomplete !== null)}
            disabled={busy || writesBlocked}
            data-testid="back-to-provisional-button"
          >
            {incomplete ? "Return to provisional anyway" : "Return to provisional"}
          </button>
        </div>
      ) : null}

      {error ? (
        <p className="status__body status__body--error" role="alert" data-testid="signoff-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
