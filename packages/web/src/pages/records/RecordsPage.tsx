import { FormError } from "../../components/FormError";
import type { AuthMeResponse, RecordsListOfficialResponse } from "@tcs/shared";
import { useCallback, useEffect, useState } from "react";
import { fetchAuthMe, fetchMeeting, isApiError } from "../../api";
import { fetchRecords, isRecordsApiError, lockMeetingRecords } from "../../api/recordsApi";
import { formatDurationMs } from "../../lib/formatTime";
import { genderLabel, scopeLabel } from "../../lib/disciplineLabel";
import { effectiveOfficialRoles } from "../../lib/entryPermissions";
import { officialEyebrowFromAuth } from "../../lib/officialRoleLabels.js";
import { canImportRecords, canLockRecords } from "../../lib/recordsPermissions";
import { canPerform } from "@tcs/shared";
import { newIdempotencyKey } from "../../lib/idempotency";
import { TableScroll } from "../../components/TableScroll";

export type RecordsPageProps = { meetingId: string };

type Phase =
  | { kind: "loading" }
  | { kind: "denied"; message: string }
  | { kind: "ready"; meetingName: string; eyebrow: string }
  | { kind: "error"; message: string };

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

export function RecordsPage({ meetingId }: RecordsPageProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [records, setRecords] = useState<RecordsListOfficialResponse | null>(null);
  const [canImport, setCanImport] = useState(false);
  const [canViewMapping, setCanViewMapping] = useState(false);
  const [canLock, setCanLock] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    await Promise.resolve();
    setPhase({ kind: "loading" });
    try {
      const auth = await fetchAuthMe();
      const scopedId = resolveMeetingId(auth, meetingId);
      if (!scopedId) {
        setPhase({ kind: "denied", message: "This meeting is outside your session scope." });
        return;
      }
      const roles = effectiveOfficialRoles(auth);
      setCanImport(canImportRecords(roles));
      setCanViewMapping(canPerform(roles, "view_races"));
      setCanLock(canLockRecords(roles));
      const [listed, meeting] = await Promise.all([fetchRecords(scopedId), fetchMeeting(scopedId)]);
      setRecords(listed);
      setPhase({
        kind: "ready",
        meetingName: meeting.name,
        eyebrow: officialEyebrowFromAuth(auth),
      });
    } catch (error) {
      if (isApiError(error) && (error.status === 401 || error.status === 403)) {
        setPhase({ kind: "denied", message: error.message });
        return;
      }
      setPhase({
        kind: "error",
        message: isRecordsApiError(error) ? error.message : "Unable to load records",
      });
    }
  }, [meetingId]);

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

  const onLock = async () => {
    if (!records || records.allLocked) {
      return;
    }
    setPending(true);
    setMessage(null);
    setErrorMessage(null);
    try {
      const result = await lockMeetingRecords(meetingId, newIdempotencyKey());
      setMessage(`Locked ${result.lockedCount} record(s).`);
      await load();
    } catch (error) {
      setErrorMessage(isRecordsApiError(error) ? error.message : "Lock failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="shell shell--wide">
      <header className="shell__header">
        <p className="shell__eyebrow">{phase.kind === "ready" ? phase.eyebrow : "Official"}</p>
        <h1 className="shell__title">1500 records</h1>
        <p className="shell__lede">
          {phase.kind === "ready"
            ? `${phase.meetingName} — national or provincial record list for this meeting.`
            : "Imported record times for 1500 (rolling start)."}
        </p>
        <p className="shell__nav">
          <a href="/">Home</a>
          {" · "}
          <a href={`/meetings/${meetingId}/entries`}>Entries</a>
          {canImport ? (
            <>
              {" · "}
              <a href={`/meetings/${meetingId}/records/import`}>Import file</a>
            </>
          ) : null}
          {canViewMapping ? (
            <>
              {" · "}
              <a href={`/meetings/${meetingId}/records/mapping`}>Category mapping</a>
            </>
          ) : null}
        </p>
      </header>

      {phase.kind === "loading" ? <p className="status__body">Loading records…</p> : null}
      {phase.kind === "denied" ? (
        <p className="status__body status__body--error">{phase.message}</p>
      ) : null}
      {phase.kind === "error" ? (
        <p className="status__body status__body--error">{phase.message}</p>
      ) : null}

      {phase.kind === "ready" && records ? (
        <section className="status">
          <h2 className="status__heading">Imported records</h2>
          {records.records.length === 0 ? (
            <p className="status__body">No records imported yet.</p>
          ) : records.allLocked ? (
            <p className="status__body">All records are locked for this meeting.</p>
          ) : (
            <p className="status__body">Records are unlocked until the PC locks them.</p>
          )}
          {canLock && !records.allLocked && records.records.length > 0 ? (
            <p className="form-actions">
              <button
                type="button"
                className="button button--primary"
                disabled={pending}
                aria-describedby={errorMessage ? "records-lock-error" : undefined}
                onClick={() => void onLock()}
              >
                {pending ? "Locking…" : "Lock all records (PC)"}
              </button>
            </p>
          ) : null}
          {message ? (
            <p className="status__body" role="status">
              {message}
            </p>
          ) : null}
          <FormError id="records-lock-error" message={errorMessage} testId="records-lock-error" />
          {records.records.length === 0 ? (
            <p className="status__body">
              No records imported yet.{canImport ? " Use Import file." : ""}
            </p>
          ) : (
            <TableScroll>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Gender</th>
                    <th scope="col">Category</th>
                    <th scope="col">Time</th>
                    <th scope="col">Scope</th>
                    <th scope="col">Locked</th>
                  </tr>
                </thead>
                <tbody>
                  {records.records.map((row) => (
                    <tr key={row.id}>
                      <td>{genderLabel(row.gender)}</td>
                      <td>{row.recordCategory}</td>
                      <td>{formatDurationMs(row.timeMs)}</td>
                      <td>{scopeLabel(row.scope)}</td>
                      <td>{row.locked ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
        </section>
      ) : null}
    </div>
  );
}
