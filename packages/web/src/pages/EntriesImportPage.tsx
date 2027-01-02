import { FormError } from "../components/FormError";
import type { AuthMeResponse, EntriesImportDryRunResponse } from "@tcs/shared";
import { useEffect, useState, type ChangeEvent } from "react";
import {
  commitEntriesImport,
  downloadSampleEntriesCsv,
  dryRunEntriesImport,
  fetchAuthMe,
  fetchEntries,
  fetchMeeting,
  isApiError,
} from "../api";
import { OfflineNotice } from "../components/OfflineNotice";
import { useLiveStatus } from "../live/liveContext";
import { canImportEntriesCsv, effectiveOfficialRoles } from "../lib/entryPermissions";
import { officialEyebrowFromAuth } from "../lib/officialRoleLabels.js";

export type EntriesImportPageProps = {
  meetingId: string;
};

type Phase =
  | { kind: "loading" }
  | { kind: "denied"; message: string }
  | { kind: "ready"; meetingId: string; meetingName: string; eyebrow: string }
  | { kind: "error"; message: string };

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function EntriesImportPage({ meetingId }: EntriesImportPageProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [csvText, setCsvText] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<EntriesImportDryRunResponse | null>(null);
  const [entryCount, setEntryCount] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const { writesBlocked } = useLiveStatus();
  const [message, setMessage] = useState<string | null>(null);
  const [messageTone, setMessageTone] = useState<"neutral" | "success" | "error">("neutral");
  const [fileInputKey, setFileInputKey] = useState(0);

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
        const roles = effectiveOfficialRoles(auth);
        if (!canImportEntriesCsv(roles)) {
          if (!cancelled) {
            setPhase({
              kind: "denied",
              message: "Your role cannot import entries for this meeting.",
            });
          }
          return;
        }
        const [listed, meeting] = await Promise.all([
          fetchEntries(scopedId),
          fetchMeeting(scopedId),
        ]);
        if (!cancelled) {
          setEntryCount(listed.entries.length);
          setPhase({
            kind: "ready",
            meetingId: scopedId,
            meetingName: meeting.name,
            eyebrow: officialEyebrowFromAuth(auth),
          });
        }
      } catch (error) {
        if (!cancelled) {
          if (isApiError(error) && (error.status === 401 || error.status === 403)) {
            setPhase({ kind: "denied", message: error.message });
            return;
          }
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

  const onPickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setPreview(null);
    setMessage(null);
    setMessageTone("neutral");
    if (!file) {
      setCsvText(null);
      setFileName(null);
      return;
    }
    const text = await file.text();
    setCsvText(text);
    setFileName(file.name);
  };

  const onDownloadSample = async () => {
    setPending(true);
    setMessage(null);
    setMessageTone("neutral");
    try {
      const blob = await downloadSampleEntriesCsv();
      triggerDownload(blob, "sample-entries.csv");
    } catch (error) {
      setMessage(isApiError(error) ? error.message : "Unable to download sample CSV");
    } finally {
      setPending(false);
    }
  };

  const runDryRunForPhase = async (meetingId: string, text: string) => {
    const result = await dryRunEntriesImport(meetingId, text);
    setPreview(result);
    if (result.valid) {
      setMessageTone("success");
      setMessage(`Dry run OK — ${result.rowCount} row(s) ready to import.`);
    } else {
      setMessageTone("error");
      setMessage(`Dry run found ${result.errors.length} problem(s). Fix the file and try again.`);
    }
    return result;
  };

  const onDryRun = async () => {
    if (phase.kind !== "ready" || !csvText) {
      return;
    }
    setPending(true);
    setMessage(null);
    setMessageTone("neutral");
    setPreview(null);
    try {
      await runDryRunForPhase(phase.meetingId, csvText);
    } catch (error) {
      setMessageTone("error");
      setMessage(isApiError(error) ? error.message : "Dry run failed");
    } finally {
      setPending(false);
    }
  };

  const onCommit = async () => {
    if (phase.kind !== "ready" || !csvText || !preview?.valid) {
      return;
    }
    setPending(true);
    setMessage(null);
    setMessageTone("neutral");
    try {
      const key = crypto.randomUUID();
      const result = await commitEntriesImport(phase.meetingId, csvText, key);
      if (result.dryRun) {
        setMessageTone("error");
        setMessage("Import was not committed.");
        return;
      }
      const listed = await fetchEntries(phase.meetingId);
      setEntryCount(listed.entries.length);
      setMessageTone("success");
      setMessage(
        `Imported ${result.importedCount} entr${result.importedCount === 1 ? "y" : "ies"}.`,
      );
      setPreview(null);
      setCsvText(null);
      setFileName(null);
      setFileInputKey((current) => current + 1);
    } catch (error) {
      if (isApiError(error) && error.code === "csv_invalid") {
        try {
          await runDryRunForPhase(phase.meetingId, csvText);
          setMessageTone("error");
          setMessage(
            "Import blocked because the file no longer matches the meeting. Review the dry run errors below.",
          );
        } catch (dryError) {
          setMessageTone("error");
          setMessage(isApiError(dryError) ? dryError.message : "Dry run failed");
        }
      } else {
        setMessageTone("error");
        setMessage(isApiError(error) ? error.message : "Import failed");
      }
    } finally {
      setPending(false);
    }
  };

  const describedByError = message && messageTone === "error" ? "entries-import-error" : undefined;

  return (
    <div className="shell shell--wide">
      <header className="shell__header">
        <p className="shell__eyebrow">{phase.kind === "ready" ? phase.eyebrow : "Official"}</p>
        <h1 className="shell__title">Import entries</h1>
        <p className="shell__lede">
          Download the sample CSV, run a dry run to check errors, then commit when the file is
          clean. CSV import only adds new riders; race numbers already in the meeting are rejected.
          Fix mistakes on the Entries form.
        </p>
        <p className="shell__nav">
          <a href="/">Home</a>
          {phase.kind === "ready" ? (
            <>
              {" · "}
              <a href={`/meetings/${phase.meetingId}/entries`}>Entries</a>
            </>
          ) : null}
        </p>
      </header>

      {phase.kind === "loading" ? <p className="status__body">Loading…</p> : null}
      {phase.kind === "denied" ? (
        <p className="status__body status__body--error" data-testid="entries-import-denied">
          {phase.message}
        </p>
      ) : null}
      {phase.kind === "error" ? (
        <p className="status__body status__body--error">{phase.message}</p>
      ) : null}

      {phase.kind === "ready" ? <OfflineNotice /> : null}
      {phase.kind === "ready" ? (
        <section className="status">
          <h2 className="status__heading">Meeting</h2>
          <p className="status__body">
            {phase.meetingName} ·{" "}
            {entryCount === null
              ? "…"
              : `${entryCount} entr${entryCount === 1 ? "y" : "ies"} loaded`}
          </p>

          <div className="import-actions">
            <button
              className="button"
              type="button"
              disabled={pending}
              data-testid="download-sample-csv"
              onClick={() => void onDownloadSample()}
            >
              Download sample CSV
            </button>
          </div>

          <div className="import-file">
            <label className="import-file__label" htmlFor="entries-csv-file">
              Entries file
            </label>
            <input
              key={fileInputKey}
              id="entries-csv-file"
              className="import-file__input"
              type="file"
              accept=".csv,text/csv"
              disabled={pending}
              data-testid="entries-csv-file"
              onChange={(event) => void onPickFile(event)}
            />
            <span className="import-file__name">{fileName ?? "No file chosen"}</span>
          </div>

          <div className="import-actions">
            <button
              className="button button--secondary"
              type="button"
              disabled={pending || !csvText}
              aria-describedby={describedByError}
              data-testid="dry-run-import"
              onClick={() => void onDryRun()}
            >
              {pending ? "Working…" : "Dry run"}
            </button>
            <button
              className="button"
              type="button"
              disabled={pending || writesBlocked || !preview?.valid}
              aria-describedby={describedByError}
              data-testid="commit-import"
              onClick={() => void onCommit()}
            >
              Import entries
            </button>
          </div>

          {message && messageTone === "error" ? (
            <FormError id="entries-import-error" message={message} testId="import-message" />
          ) : message ? (
            <p
              className={
                messageTone === "success" ? "status__body status__body--success" : "status__body"
              }
              role="status"
              data-testid="import-message"
            >
              {message}
            </p>
          ) : null}

          {preview && preview.errors.length > 0 ? (
            <div className="import-errors" data-testid="import-errors">
              <h3 className="status__heading">Dry run errors</h3>
              <table className="import-errors__table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Column</th>
                    <th>Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.errors.map((error, index) => (
                    <tr key={`${error.row}-${error.column}-${index}`}>
                      <td>{error.row}</td>
                      <td>{error.column}</td>
                      <td>{error.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
