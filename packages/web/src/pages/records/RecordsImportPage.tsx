import { FormError } from "../../components/FormError";
import type { AuthMeResponse, RecordsImportDryRunResponse } from "@tcs/shared";
import { useEffect, useState, type ChangeEvent } from "react";
import { fetchAuthMe, fetchMeeting, isApiError } from "../../api";
import {
  commitRecordsImport,
  dryRunRecordsImport,
  fileToRecordsImportBody,
  isRecordsApiError,
} from "../../api/recordsApi";
import { effectiveOfficialRoles } from "../../lib/entryPermissions";
import { genderLabel, scopeLabel } from "../../lib/disciplineLabel";
import { officialEyebrowFromAuth } from "../../lib/officialRoleLabels.js";
import { newIdempotencyKey } from "../../lib/idempotency";
import { canImportRecords } from "../../lib/recordsPermissions";

export type RecordsImportPageProps = { meetingId: string };

type Phase =
  | { kind: "loading" }
  | { kind: "denied"; message: string }
  | {
      kind: "ready";
      meetingName: string;
      level: "national" | "provincial";
      province: string | null;
      eyebrow: string;
    }
  | { kind: "error"; message: string };

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

export function RecordsImportPage({ meetingId }: RecordsImportPageProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [preview, setPreview] = useState<RecordsImportDryRunResponse | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [scope, setScope] = useState<"national" | "provincial">("national");
  const [lastBody, setLastBody] = useState<Awaited<
    ReturnType<typeof fileToRecordsImportBody>
  > | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const auth = await fetchAuthMe();
        const scopedId = resolveMeetingId(auth, meetingId);
        if (!scopedId) {
          if (!cancelled) {
            setPhase({ kind: "denied", message: "This meeting is outside your session scope." });
          }
          return;
        }
        if (!canImportRecords(effectiveOfficialRoles(auth))) {
          if (!cancelled) {
            setPhase({ kind: "denied", message: "Your role cannot import records." });
          }
          return;
        }
        const meeting = await fetchMeeting(scopedId);
        if (!cancelled) {
          setScope(meeting.level);
          setPhase({
            kind: "ready",
            meetingName: meeting.name,
            level: meeting.level,
            province: meeting.province,
            eyebrow: officialEyebrowFromAuth(auth),
          });
        }
      } catch (error) {
        if (!cancelled) {
          setPhase({
            kind: "error",
            message: isApiError(error) ? error.message : "Unable to load session",
          });
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || phase.kind !== "ready") {
      return;
    }
    setPreview(null);
    setMessage(null);
    setErrorMessage(null);
    setPending(true);
    try {
      const body = await fileToRecordsImportBody(file, scope, {
        ...(scope === "provincial" && phase.province ? { province: phase.province } : {}),
      });
      setLastBody(body);
      const result = await dryRunRecordsImport(meetingId, body);
      setPreview(result);
    } catch (error) {
      setErrorMessage(isRecordsApiError(error) ? error.message : "Dry run failed");
    } finally {
      setPending(false);
    }
  };

  const onCommit = async () => {
    if (!lastBody || !preview?.valid) {
      return;
    }
    setPending(true);
    setMessage(null);
    setErrorMessage(null);
    try {
      const result = await commitRecordsImport(meetingId, lastBody, newIdempotencyKey());
      if (!result.dryRun) {
        setMessage(`Imported ${result.importedCount} record(s).`);
        setPreview(null);
        setLastBody(null);
        setFileInputKey((k) => k + 1);
      }
    } catch (error) {
      setErrorMessage(isRecordsApiError(error) ? error.message : "Import failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="shell shell--wide">
      <header className="shell__header">
        <p className="shell__eyebrow">{phase.kind === "ready" ? phase.eyebrow : "Official"}</p>
        <h1 className="shell__title">Import records</h1>
        <p className="shell__lede">
          Upload the Cycling SA workbook (.xlsx) or a CSV export. V1 reads the 1500 (rolling start)
          blocks only.
        </p>
        <p className="shell__nav">
          <a href={`/meetings/${meetingId}/records`}>Back to records</a>
          {" · "}
          <a href={`/meetings/${meetingId}/entries`}>Entries</a>
        </p>
      </header>

      {phase.kind === "loading" ? <p className="status__body">Loading…</p> : null}
      {phase.kind === "denied" ? (
        <p className="status__body status__body--error">{phase.message}</p>
      ) : null}
      {phase.kind === "error" ? (
        <p className="status__body status__body--error">{phase.message}</p>
      ) : null}

      {phase.kind === "ready" ? (
        <section className="status">
          <p className="status__body">
            Meeting: <strong>{phase.meetingName}</strong> ({scopeLabel(phase.level)}
            {phase.province ? `, ${phase.province}` : ""})
          </p>
          <label className="form-field">
            <span className="form-field__label">Record scope for this file</span>
            <select
              className="form-field__input"
              value={scope}
              onChange={(event) => setScope(event.target.value as "national" | "provincial")}
            >
              <option value="national">National</option>
              <option value="provincial">Provincial</option>
            </select>
          </label>
          <label className="form-field">
            <span className="form-field__label">Records file (.xlsx or .csv)</span>
            <input
              key={fileInputKey}
              className="form-field__input"
              type="file"
              aria-describedby={errorMessage ? "records-import-error" : undefined}
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(event) => void onFile(event)}
            />
          </label>
          {pending ? <p className="status__body">Working…</p> : null}
          {message ? (
            <p className="status__body" role="status">
              {message}
            </p>
          ) : null}
          <FormError
            id="records-import-error"
            message={errorMessage}
            testId="records-import-error"
          />
          {preview ? (
            <>
              <p className="status__body">
                Dry run: {preview.valid ? "OK" : "Errors"} — {preview.recordCount} record(s)
              </p>
              {preview.errors.length > 0 ? (
                <ul className="error-list">
                  {preview.errors.map((err, index) => (
                    <li key={`${err.sheet}-${err.row}-${index}`}>
                      {err.sheet} row {err.row} ({err.column}): {err.message}
                    </li>
                  ))}
                </ul>
              ) : null}
              {preview.lockedConflicts.length > 0 ? (
                <ul className="error-list">
                  {preview.lockedConflicts.map((c) => (
                    <li key={`${c.gender}-${c.recordCategory}`}>
                      {genderLabel(c.gender)} {c.recordCategory}: {c.message}
                    </li>
                  ))}
                </ul>
              ) : null}
              {preview.valid ? (
                <p className="form-actions">
                  <button
                    type="button"
                    className="button button--primary"
                    disabled={pending}
                    aria-describedby={errorMessage ? "records-import-error" : undefined}
                    onClick={() => void onCommit()}
                  >
                    Import records
                  </button>
                </p>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
