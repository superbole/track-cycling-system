import { FormError } from "../../components/FormError";
import type { AuthMeResponse, RecordResponse, RecordsMappingResponse, Role } from "@tcs/shared";
import { canPerform } from "@tcs/shared";
import { useCallback, useEffect, useState } from "react";
import { fetchAuthMe, fetchMeeting, isApiError } from "../../api";
import {
  fetchRecords,
  fetchRecordsMapping,
  isRecordsApiError,
  saveRecordsMapping,
} from "../../api/recordsApi";
import { effectiveOfficialRoles } from "../../lib/entryPermissions";
import { officialEyebrowFromAuth } from "../../lib/officialRoleLabels.js";
import { TableScroll } from "../../components/TableScroll";
import { genderLabel, recordTimesFor } from "../../lib/recordsMappingDisplay";
import { newIdempotencyKey } from "../../lib/idempotency";
import { canImportRecords } from "../../lib/recordsPermissions";

function canViewRecords(roles: readonly Role[]): boolean {
  return canPerform(roles, "view_races");
}

export type RecordsMappingPageProps = { meetingId: string };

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

export function RecordsMappingPage({ meetingId }: RecordsMappingPageProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [mapping, setMapping] = useState<RecordsMappingResponse | null>(null);
  const [records, setRecords] = useState<RecordResponse[]>([]);
  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [mappingEditable, setMappingEditable] = useState(false);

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
      if (!canViewRecords(roles)) {
        setPhase({ kind: "denied", message: "Your role cannot view record mapping." });
        return;
      }
      const [data, meeting, recordList] = await Promise.all([
        fetchRecordsMapping(scopedId),
        fetchMeeting(scopedId),
        fetchRecords(scopedId).catch(() => null),
      ]);
      setMapping(data);
      setRecords(recordList?.records ?? []);
      setDraft(Object.fromEntries(data.mappings.map((m) => [m.categoryId, m.recordCategory])));
      setMappingEditable(canImportRecords(roles) && !data.allLocked);
      setPhase({
        kind: "ready",
        meetingName: meeting.name,
        eyebrow: officialEyebrowFromAuth(auth),
      });
    } catch (error) {
      setPhase({
        kind: "error",
        message: isApiError(error) ? error.message : "Unable to load mapping",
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

  const optionsForGender = (gender: "M" | "W" | "X"): string[] => {
    if (!mapping || gender === "X") {
      return [];
    }
    return mapping.availableRecordCategories[gender];
  };

  const onSave = async () => {
    if (!mapping) {
      return;
    }
    setPending(true);
    setMessage(null);
    setErrorMessage(null);
    try {
      await saveRecordsMapping(
        meetingId,
        {
          version: mapping.version,
          mappings: mapping.mappings.map((row) => ({
            categoryId: row.categoryId,
            recordCategory: draft[row.categoryId] ?? null,
          })),
        },
        newIdempotencyKey(),
      );
      setMessage("Mapping saved.");
      await load();
    } catch (error) {
      setErrorMessage(isRecordsApiError(error) ? error.message : "Save failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="shell shell--wide">
      <header className="shell__header">
        <p className="shell__eyebrow">{phase.kind === "ready" ? phase.eyebrow : "Official"}</p>
        <h1 className="shell__title">Record category mapping</h1>
        <p className="shell__lede">
          Map each event category to a record workbook category. Use empty to skip record checks
          (for example 30–34 if not used).
        </p>
        <p className="shell__lede" data-testid="mapping-gender-note">
          Mappings are gender-specific: each event category is checked only against records for its
          own gender (men&apos;s categories against men&apos;s records, women&apos;s against
          women&apos;s). Cross-gender mapping is not possible.
        </p>
        <p className="shell__nav">
          <a href={`/meetings/${meetingId}/records`}>Back to records</a>
        </p>
      </header>

      {phase.kind === "loading" ? <p className="status__body">Loading…</p> : null}
      {phase.kind === "denied" ? (
        <p className="status__body status__body--error">{phase.message}</p>
      ) : null}
      {phase.kind === "error" ? (
        <p className="status__body status__body--error">{phase.message}</p>
      ) : null}

      {phase.kind === "ready" && mapping ? (
        <section className="status">
          <p className="status__body">
            Meeting: <strong>{phase.meetingName}</strong>. Women&apos;s Open Masters maps to a
            single workbook band; men use age bands such as 45–49.
          </p>
          {mapping.allLocked ? (
            <p className="status__body">
              Records are locked. Category mapping is frozen for this meeting and cannot be changed
              on site.
            </p>
          ) : mappingEditable ? null : (
            <p className="status__body">You can view mapping here; your role cannot edit it.</p>
          )}
          <TableScroll>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Event category</th>
                  <th scope="col">Gender</th>
                  <th scope="col">Record category</th>
                  <th scope="col">Record time (1500 m)</th>
                </tr>
              </thead>
              <tbody>
                {mapping.mappings.map((row) => {
                  const current = draft[row.categoryId] ?? null;
                  const unavailable =
                    row.gender !== "X" &&
                    current !== null &&
                    !optionsForGender(row.gender).includes(current);
                  return (
                    <tr key={row.categoryId}>
                      <td>{row.categoryName}</td>
                      <td>{genderLabel(row.gender)}</td>
                      <td>
                        <select
                          aria-label={`Record category for ${row.categoryName} (${genderLabel(row.gender)})`}
                          aria-describedby={
                            unavailable ? `unavailable-${row.categoryId}` : undefined
                          }
                          className="form-field__input"
                          value={current ?? ""}
                          disabled={!mappingEditable || row.gender === "X"}
                          onChange={(event) => {
                            const value = event.target.value;
                            setDraft((prev) => ({
                              ...prev,
                              [row.categoryId]: value === "" ? null : value,
                            }));
                          }}
                        >
                          <option value="">— Excluded —</option>
                          {unavailable && current !== null ? (
                            <option value={current}>{current} (not in imported records)</option>
                          ) : null}
                          {optionsForGender(row.gender).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt} ({genderLabel(row.gender)}&apos;s records)
                            </option>
                          ))}
                        </select>
                        {unavailable ? (
                          <p
                            id={`unavailable-${row.categoryId}`}
                            className="status__body status__body--error"
                          >
                            “{current}” was not imported for this gender. Pick another band or
                            Excluded. If you leave it, no records are checked for this category.
                          </p>
                        ) : null}
                      </td>
                      <td>
                        {row.gender === "X"
                          ? "No record mapping"
                          : current
                            ? recordTimesFor(records, row.gender, current) || "—"
                            : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
          {message ? (
            <p className="status__body" role="status">
              {message}
            </p>
          ) : null}
          <FormError
            id="records-mapping-error"
            message={errorMessage}
            testId="records-mapping-error"
          />
          {mappingEditable ? (
            <p className="form-actions">
              <button
                type="button"
                className="button button--primary"
                disabled={pending}
                aria-describedby={errorMessage ? "records-mapping-error" : undefined}
                onClick={() => void onSave()}
              >
                {pending ? "Saving…" : "Save mapping"}
              </button>
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
