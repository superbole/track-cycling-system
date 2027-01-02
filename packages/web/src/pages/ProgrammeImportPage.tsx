import type { AuthMeResponse, ProgrammeImportDryRunResponse } from "@tcs/shared";
import { useEffect, useState, type ChangeEvent } from "react";
import {
  commitProgrammeImport,
  downloadSampleProgrammeCsv,
  dryRunProgrammeImport,
  fetchAuthMe,
  fetchMeeting,
  fetchRaces,
  isApiError,
} from "../api";
import { disciplineLabel } from "../lib/disciplineLabel";
import { effectiveOfficialRoles } from "../lib/entryPermissions";
import { officialEyebrowFromAuth } from "../lib/officialRoleLabels.js";
import { canBuildProgramme } from "../lib/racePermissions";

export type ProgrammeImportPageProps = {
  meetingId: string;
};

type Phase =
  | { kind: "loading" }
  | { kind: "denied"; message: string }
  | { kind: "ready"; meetingId: string; meetingName: string; eyebrow: string }
  | { kind: "error"; message: string };

type PickedFile = { name: string; base64: string };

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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function readFileBase64(file: File): Promise<string> {
  return bytesToBase64(new Uint8Array(await file.arrayBuffer()));
}

export function ProgrammeImportPage({ meetingId }: ProgrammeImportPageProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [file, setFile] = useState<PickedFile | null>(null);
  const [preview, setPreview] = useState<ProgrammeImportDryRunResponse | null>(null);
  const [raceCount, setRaceCount] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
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
        if (!canBuildProgramme(effectiveOfficialRoles(auth))) {
          if (!cancelled) {
            setPhase({
              kind: "denied",
              message: "Your role cannot import the programme for this meeting.",
            });
          }
          return;
        }
        const [meeting, races] = await Promise.all([fetchMeeting(scopedId), fetchRaces(scopedId)]);
        if (cancelled) {
          return;
        }
        if (meeting.publishedAt) {
          setPhase({
            kind: "denied",
            message: "The programme is published; races can no longer be imported.",
          });
          return;
        }
        setRaceCount(races.races.length);
        setPhase({
          kind: "ready",
          meetingId: scopedId,
          meetingName: meeting.name,
          eyebrow: officialEyebrowFromAuth(auth),
        });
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
    const picked = event.target.files?.[0];
    setPreview(null);
    setMessage(null);
    setMessageTone("neutral");
    if (!picked) {
      setFile(null);
      return;
    }
    setFile({ name: picked.name, base64: await readFileBase64(picked) });
  };

  const onDownloadSample = async () => {
    setPending(true);
    setMessage(null);
    try {
      triggerDownload(await downloadSampleProgrammeCsv(), "sample-programme.csv");
    } catch (error) {
      setMessageTone("error");
      setMessage(isApiError(error) ? error.message : "Unable to download sample");
    } finally {
      setPending(false);
    }
  };

  const runDryRun = async (id: string, picked: PickedFile) => {
    const result = await dryRunProgrammeImport(id, picked.name, picked.base64);
    setPreview(result);
    if (result.valid) {
      setMessageTone("success");
      setMessage(`Dry run OK — ${result.rowCount} race(s) ready to import. Nothing is saved yet.`);
    } else {
      setMessageTone("error");
      setMessage(`Dry run found ${result.errors.length} problem(s). Fix the file and try again.`);
    }
  };

  const onDryRun = async () => {
    if (phase.kind !== "ready" || !file) {
      return;
    }
    setPending(true);
    setMessage(null);
    setPreview(null);
    try {
      await runDryRun(phase.meetingId, file);
    } catch (error) {
      setMessageTone("error");
      setMessage(isApiError(error) ? error.message : "Dry run failed");
    } finally {
      setPending(false);
    }
  };

  const onCommit = async () => {
    if (phase.kind !== "ready" || !file || !preview?.valid) {
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const result = await commitProgrammeImport(
        phase.meetingId,
        file.name,
        file.base64,
        crypto.randomUUID(),
      );
      if (result.dryRun) {
        setMessageTone("error");
        setMessage("Import was not committed.");
        return;
      }
      const races = await fetchRaces(phase.meetingId);
      setRaceCount(races.races.length);
      setMessageTone("success");
      setMessage(`Imported ${result.importedCount} race${result.importedCount === 1 ? "" : "s"}.`);
      setPreview(null);
      setFile(null);
      setFileInputKey((current) => current + 1);
    } catch (error) {
      if (isApiError(error) && error.code === "programme_import_invalid") {
        try {
          await runDryRun(phase.meetingId, file);
          setMessageTone("error");
          setMessage(
            "Import blocked because the file no longer matches the programme. Review the errors below.",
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

  const toneClass =
    messageTone === "success"
      ? "status__body status__body--success"
      : messageTone === "error"
        ? "status__body status__body--error"
        : "status__body";

  return (
    <div className="shell shell--wide">
      <header className="shell__header">
        <p className="shell__eyebrow">{phase.kind === "ready" ? phase.eyebrow : "Official"}</p>
        <h1 className="shell__title">Import programme</h1>
        <p className="shell__lede">
          Download the sample, fill it in as .xlsx or .csv, then run a dry run. Nothing is saved
          until you import. The import is all-or-nothing and only adds new races; event numbers
          already in the programme are rejected. Leave the group name empty to build it from the
          categories (separate several categories with a semicolon).
        </p>
        <p className="shell__nav">
          <a href="/">Home</a>
          {phase.kind === "ready" ? (
            <>
              {" · "}
              <a href={`/meetings/${phase.meetingId}/programme`}>Programme</a>
            </>
          ) : null}
        </p>
      </header>

      {phase.kind === "loading" ? <p className="status__body">Loading…</p> : null}
      {phase.kind === "denied" ? (
        <p className="status__body status__body--error" data-testid="programme-import-denied">
          {phase.message}
        </p>
      ) : null}
      {phase.kind === "error" ? (
        <p className="status__body status__body--error">{phase.message}</p>
      ) : null}

      {phase.kind === "ready" ? (
        <section className="status">
          <h2 className="status__heading">Meeting</h2>
          <p className="status__body">
            {phase.meetingName} · {raceCount === null ? "…" : `${raceCount} race(s) in programme`}
          </p>

          <div className="import-actions">
            <button
              className="button"
              type="button"
              disabled={pending}
              data-testid="download-sample-programme"
              onClick={() => void onDownloadSample()}
            >
              Download sample CSV
            </button>
          </div>

          <div className="import-file">
            <label className="import-file__label" htmlFor="programme-file-input">
              Programme file (.xlsx or .csv)
            </label>
            <input
              id="programme-file-input"
              key={fileInputKey}
              aria-describedby="programme-file-name"
              className="import-file__input"
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={pending}
              data-testid="programme-file"
              onChange={(event) => void onPickFile(event)}
            />
            <span className="import-file__name" id="programme-file-name">
              {file?.name ?? "No file chosen"}
            </span>
          </div>

          <div className="import-actions">
            <button
              className="button button--secondary"
              type="button"
              disabled={pending || !file}
              data-testid="dry-run-import"
              onClick={() => void onDryRun()}
            >
              {pending ? "Working…" : "Dry run"}
            </button>
            <button
              className="button"
              type="button"
              disabled={pending || !preview?.valid}
              data-testid="commit-import"
              onClick={() => void onCommit()}
            >
              Import programme
            </button>
          </div>

          {message ? (
            <p className={toneClass} role="status" data-testid="import-message">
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
                      <td>{error.row || "—"}</td>
                      <td>{error.column}</td>
                      <td>{error.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {preview && preview.valid ? (
            <div
              className="entries-table-wrap"
              data-testid="import-preview"
              role="region"
              aria-label="Programme import preview"
              tabIndex={0}
            >
              <h3 className="status__heading">Preview</h3>
              <table className="entries-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Discipline</th>
                    <th>Group</th>
                    <th>Categories</th>
                    <th>Distance</th>
                    <th>Laps</th>
                    <th>Ridden (m)</th>
                    <th>Sprint interval</th>
                    <th>Day</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.races.map((race) => (
                    <tr key={race.eventNo}>
                      <td>{race.eventNo}</td>
                      <td>{disciplineLabel(race.discipline)}</td>
                      <td>
                        {race.raceGroup}
                        {race.raceGroupGenerated ? " (generated)" : ""}
                      </td>
                      <td>{race.categories.join(", ")}</td>
                      <td>
                        {race.distanceValue} {race.distanceUnit}
                      </td>
                      <td>{race.laps}</td>
                      <td>{race.riddenDistanceM}</td>
                      <td>
                        {race.discipline === "points"
                          ? (race.sprintIntervalLaps ?? "default")
                          : "—"}
                      </td>
                      <td>{race.day ?? "—"}</td>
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
