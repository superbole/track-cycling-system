import { disciplinesLabel } from "../lib/disciplineLabel";
import {
  type AuthMeResponse,
  type CategoryResponse,
  EntryOfficialResponseSchema,
  type EntryOfficialResponse,
  type RaceResponse,
} from "@tcs/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteDraft,
  draftKey,
  isNoAnswerError,
  loadDraft,
  saveDraft,
  withSaveTimeout,
} from "../lib/drafts";
import {
  createEntry,
  fetchAuthMe,
  fetchEntries,
  fetchMeeting,
  fetchMeetingCategories,
  fetchRaces,
  isApiError,
  isEntryVersionConflict,
  updateEntry,
} from "../api";
import { DemoRoleBanner } from "../components/DemoRoleBanner";
import { officialEyebrowFromAuth } from "../lib/officialRoleLabels.js";
import { EntryRiderForm, type EntryRiderFormProps } from "../components/EntryRiderForm";
import { hasProgramme } from "../lib/entryEventOptions";
import { buildEntryUpdatePatch, entryWriteFingerprint } from "../lib/entryWritePayload";
import {
  canAddOrEditEntries,
  canChangeEntryCategory,
  entryCategoryOrGenderLocked,
  canImportEntriesCsv,
  canViewCsaId,
  effectiveOfficialRoles,
} from "../lib/entryPermissions";
import {
  clearIdempotentWriteBinding,
  resolveIdempotencyKey,
  type IdempotentWriteBinding,
} from "../lib/idempotentWrite";

export type EntriesPageProps = {
  meetingId: string;
};

type PageState =
  | { kind: "loading" }
  | {
      kind: "ok";
      auth: AuthMeResponse;
      meetingName: string;
      entries: EntryOfficialResponse[];
      categories: CategoryResponse[];
      races: RaceResponse[];
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

type EditorState =
  { kind: "closed" } | { kind: "create" } | { kind: "edit"; entry: EntryOfficialResponse };

type ConflictState = {
  message: string;
  serverCopy: EntryOfficialResponse;
};

type EditVersionOverride = {
  version: number;
  riderVersion: number;
};

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

function categoryLabel(categories: CategoryResponse[], categoryId: string): string {
  return categories.find((category) => category.id === categoryId)?.name ?? categoryId;
}

export function EntriesPage({ meetingId }: EntriesPageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [editor, setEditor] = useState<EditorState>({ kind: "closed" });
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [raceNumberServerError, setRaceNumberServerError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [editVersionOverride, setEditVersionOverride] = useState<EditVersionOverride | null>(null);
  const [notConfirmed, setNotConfirmed] = useState(false);
  const [correctionReason, setCorrectionReason] = useState("");
  /** The server asked for a reason: the rider is in a reopened race (#504). */
  const [reasonRequired, setReasonRequired] = useState(false);
  const [formResetCount, setFormResetCount] = useState(0);
  const idempotencyBindingRef = useRef<IdempotentWriteBinding | null>(null);
  const lastPayloadRef = useRef<Parameters<EntryRiderFormProps["onSubmit"]>[0] | null>(null);
  const resumedDraftRef = useRef(false);

  const currentDraftKey = (state: EditorState): string =>
    draftKey("entry", meetingId, state.kind === "edit" ? state.entry.id : "new");

  const resetWriteState = () => {
    idempotencyBindingRef.current = clearIdempotentWriteBinding();
    setEditVersionOverride(null);
    setCorrectionReason("");
    setReasonRequired(false);
  };

  const loadEntries = useCallback(
    async (options: { showLoading?: boolean } = {}) => {
      await Promise.resolve();
      if (options.showLoading !== false) {
        setPage({ kind: "loading" });
      }
      setFormError(null);
      try {
        const auth = await fetchAuthMe();
        const scopedId = resolveMeetingId(auth, meetingId);
        if (!scopedId) {
          setPage({ kind: "denied", message: "This meeting is outside your session scope." });
          return;
        }
        const [meeting, categories, list, raceList] = await Promise.all([
          fetchMeeting(scopedId),
          fetchMeetingCategories(scopedId),
          fetchEntries(scopedId),
          fetchRaces(scopedId),
        ]);
        const entries = list.entries.map((entry) =>
          EntryOfficialResponseSchema.parse({
            ...entry,
            csaId: "csaId" in entry ? entry.csaId : null,
          }),
        );
        setPage({
          kind: "ok",
          auth,
          meetingName: meeting.name,
          entries,
          categories: categories.categories,
          races: raceList.races,
        });
        // After a reload, reopen a form that still has an unsaved draft (SPEC.md 6.4).
        if (!resumedDraftRef.current) {
          resumedDraftRef.current = true;
          if (loadDraft(draftKey("entry", scopedId, "new"))) {
            setEditor({ kind: "create" });
          } else {
            const withDraft = entries.find((row) => loadDraft(draftKey("entry", scopedId, row.id)));
            if (withDraft) {
              setEditor({ kind: "edit", entry: withDraft });
            }
          }
        }
      } catch (error) {
        if (isApiError(error) && error.status === 401) {
          setPage({ kind: "denied", message: error.message });
          return;
        }
        setPage({
          kind: "error",
          message: isApiError(error) ? error.message : "Unable to load entries",
        });
      }
    },
    [meetingId],
  );

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await loadEntries();
      if (cancelled) {
        return;
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [loadEntries]);

  const permissions = useMemo(() => {
    if (page.kind !== "ok") {
      return null;
    }
    const roles = effectiveOfficialRoles(page.auth);
    return {
      roles,
      canWrite: canAddOrEditEntries(roles),
      canImport: canImportEntriesCsv(roles),
      showCsaId: canViewCsaId(roles),
    };
  }, [page]);

  const onSubmit: EntryRiderFormProps["onSubmit"] = async (payload) => {
    if (page.kind !== "ok" || !permissions?.canWrite) {
      return;
    }
    setPending(true);
    setFormError(null);
    setRaceNumberServerError(null);
    setConflict(null);
    setNotConfirmed(false);
    lastPayloadRef.current = payload;

    const fingerprint =
      payload.mode === "create"
        ? entryWriteFingerprint({ kind: "create", meetingId, body: payload.body })
        : (() => {
            const initial =
              editor.kind === "edit"
                ? editor.entry
                : page.entries.find((row) => row.id === payload.entryId);
            if (!initial) {
              return null;
            }
            const expectedVersion = editVersionOverride?.version ?? payload.version;
            const canEditCategory = canChangeEntryCategory(
              permissions.roles,
              entryCategoryOrGenderLocked(page.races, initial.categoryId, initial.events),
            );
            const patch = buildEntryUpdatePatch({
              initial,
              body: payload.body,
              canEditCategory,
              showCsaId: permissions.showCsaId,
              reason: correctionReason,
            });
            const riderVersion =
              editVersionOverride?.riderVersion ??
              (patch.riderVersion !== undefined ? payload.riderVersion : undefined);
            if (riderVersion !== undefined) {
              patch.riderVersion = riderVersion;
            }
            return entryWriteFingerprint({
              kind: "edit",
              meetingId,
              entryId: payload.entryId,
              expectedVersion,
              patch,
            });
          })();

    if (fingerprint === null) {
      setFormError("Entry not found");
      setPending(false);
      return;
    }

    const binding = resolveIdempotencyKey(idempotencyBindingRef.current, fingerprint);
    idempotencyBindingRef.current = binding;

    try {
      if (payload.mode === "create") {
        await withSaveTimeout(createEntry(meetingId, payload.body, binding.key));
        resetWriteState();
        deleteDraft(currentDraftKey(editor));
        setEditor({ kind: "closed" });
        await loadEntries({ showLoading: false });
        return;
      }

      const initial =
        editor.kind === "edit" ? editor.entry : page.entries.find((e) => e.id === payload.entryId);
      if (!initial) {
        setFormError("Entry not found");
        return;
      }
      const expectedVersion = editVersionOverride?.version ?? payload.version;
      const canEditCategory = canChangeEntryCategory(
        permissions.roles,
        entryCategoryOrGenderLocked(page.races, initial.categoryId, initial.events),
      );
      const patch = buildEntryUpdatePatch({
        initial,
        body: payload.body,
        canEditCategory,
        showCsaId: permissions.showCsaId,
        reason: correctionReason,
      });
      if (patch.riderVersion !== undefined) {
        patch.riderVersion = editVersionOverride?.riderVersion ?? payload.riderVersion;
      }

      await withSaveTimeout(
        updateEntry(meetingId, payload.entryId, patch, binding.key, expectedVersion),
      );
      resetWriteState();
      deleteDraft(currentDraftKey(editor));
      setEditor({ kind: "closed" });
      await loadEntries({ showLoading: false });
    } catch (error) {
      if (isEntryVersionConflict(error) && error.current.id) {
        setConflict({
          message: error.message,
          serverCopy: error.current,
        });
        return;
      }
      if (isApiError(error) && error.code === "race_number_taken") {
        setRaceNumberServerError(error.message);
        return;
      }
      if (isNoAnswerError(error)) {
        // No answer: keep the same idempotency key so a retry cannot double-save.
        setNotConfirmed(true);
        return;
      }
      if (isApiError(error) && error.code === "correction_reason_required") {
        setReasonRequired(true);
      }
      setFormError(isApiError(error) ? error.message : "Save failed");
    } finally {
      setPending(false);
    }
  };

  const applyReloadFromServer = () => {
    if (!conflict) {
      return;
    }
    setEditVersionOverride({
      version: conflict.serverCopy.version,
      riderVersion: conflict.serverCopy.riderVersion,
    });
    setConflict(null);
    setFormError(null);
    if (editor.kind === "edit" && editor.entry.id === conflict.serverCopy.id) {
      // Re-base the stored draft on the server copy and remount the form from it, so the
      // official is not asked the same keep/use-server question a second time.
      const stored = loadDraft<Record<string, unknown>>(currentDraftKey(editor));
      if (stored) {
        saveDraft(currentDraftKey(editor), stored.values, conflict.serverCopy.version);
      }
      setEditor({ kind: "edit", entry: conflict.serverCopy });
      setFormResetCount((n) => n + 1);
    }
    if (page.kind === "ok") {
      setPage({
        ...page,
        entries: page.entries.map((row) =>
          row.id === conflict.serverCopy.id ? conflict.serverCopy : row,
        ),
      });
    }
  };

  const useServerCopyAfterConflict = () => {
    if (!conflict) {
      return;
    }
    deleteDraft(currentDraftKey(editor));
    resetWriteState();
    setConflict(null);
    setFormError(null);
    setEditor({ kind: "edit", entry: conflict.serverCopy });
    setFormResetCount((n) => n + 1);
    if (page.kind === "ok") {
      setPage({
        ...page,
        entries: page.entries.map((row) =>
          row.id === conflict.serverCopy.id ? conflict.serverCopy : row,
        ),
      });
    }
  };

  const demoBanner =
    page.kind === "ok" && page.auth.kind === "system_admin" && page.auth.demoMode ? (
      <DemoRoleBanner
        demoRole={page.auth.demoRole}
        onChanged={() => {
          void loadEntries();
        }}
      />
    ) : null;

  return (
    <div className="shell shell--wide">
      {demoBanner}
      <header className="shell__header">
        <p className="shell__eyebrow">
          {page.kind === "ok" ? officialEyebrowFromAuth(page.auth) : "Official"}
        </p>
        <h1 className="shell__title">Entries</h1>
        <p className="shell__lede">
          {page.kind === "ok"
            ? `${page.meetingName} — add or correct riders without re-importing.`
            : "Day entries and corrections."}
        </p>
        <p className="shell__nav">
          <a href="/">Home</a>
          {" · "}
          <a href={`/meetings/${meetingId}/programme`}>Programme</a>
          {page.kind === "ok" && permissions?.canImport ? (
            <>
              {" · "}
              <a href={`/meetings/${meetingId}/entries/import`}>Import CSV</a>
              {" · "}
              <a href={`/meetings/${meetingId}/records`}>Records</a>
            </>
          ) : null}
        </p>
      </header>

      {page.kind === "loading" ? <p className="status__body">Loading entries…</p> : null}
      {page.kind === "denied" ? (
        <p className="status__body status__body--error" data-testid="entries-denied">
          {page.message}
        </p>
      ) : null}
      {page.kind === "error" ? (
        <p className="status__body status__body--error" data-testid="entries-error">
          {page.message}
        </p>
      ) : null}

      {page.kind === "ok" && permissions ? (
        <>
          {conflict ? (
            <section className="conflict" data-testid="entry-conflict" role="alert">
              <h2 className="status__heading">Conflict on save</h2>
              <p className="status__body">{conflict.message}</p>
              <p className="status__body">
                Your draft is still on the form. Reload the server version numbers, adjust if
                needed, then save again.
              </p>
              <p className="status__body" data-testid="entry-conflict-server-copy">
                Server has race {conflict.serverCopy.raceNumber}: {conflict.serverCopy.firstName}{" "}
                {conflict.serverCopy.lastName} (entry v{conflict.serverCopy.version}, rider v
                {conflict.serverCopy.riderVersion}).
              </p>
              <div className="form__actions">
                <button
                  className="button"
                  type="button"
                  data-testid="entry-conflict-keep-draft"
                  onClick={applyReloadFromServer}
                >
                  Keep my draft
                </button>
                <button
                  className="button button--secondary"
                  type="button"
                  data-testid="entry-conflict-use-server"
                  onClick={useServerCopyAfterConflict}
                >
                  Use server copy
                </button>
              </div>
            </section>
          ) : null}

          {notConfirmed ? (
            <section className="conflict" data-testid="entry-not-confirmed" role="alert">
              <h2 className="status__heading">Not confirmed</h2>
              <p className="status__body">
                No answer from the server, so we do not know if this saved. Your draft is kept.
                Retrying uses the same key, so it cannot save twice.
              </p>
              <button
                className="button"
                type="button"
                data-testid="entry-retry"
                disabled={pending}
                onClick={() => {
                  if (lastPayloadRef.current) {
                    void onSubmit(lastPayloadRef.current);
                  }
                }}
              >
                Retry save
              </button>
            </section>
          ) : null}

          <section className="status">
            <p className="status__body" data-testid="entries-order-hint">
              Recommended order: build the programme first, then take entries.{" "}
              {hasProgramme(page.races) ? null : (
                <a
                  href={`/meetings/${meetingId}/programme`}
                  className="link-target"
                  data-testid="entries-programme-link"
                >
                  No races yet — open Programme
                </a>
              )}
            </p>
            <Form
              formKey={`${editor.kind === "edit" ? editor.entry.id : editor.kind}:${formResetCount}`}
              draftKey={currentDraftKey(editor)}
              meetingId={meetingId}
              permissions={permissions}
              editor={editor}
              page={page}
              pending={pending}
              formError={formError}
              raceNumberServerError={raceNumberServerError}
              correctionReason={correctionReason}
              onCorrectionReasonChange={setCorrectionReason}
              reasonRequired={reasonRequired}
              onSubmit={onSubmit}
              setEditor={(state) => {
                if (state.kind !== "closed") {
                  resetWriteState();
                }
                setEditor(state);
              }}
            />

            <h2 className="status__heading">Entered riders ({page.entries.length})</h2>
            {page.entries.length === 0 ? (
              <p className="status__body" data-testid="entries-empty">
                No entries yet. Add the first rider above.
              </p>
            ) : (
              <div
                className="entries-table-wrap"
                tabIndex={0}
                role="region"
                aria-label="Entries table"
              >
                <table className="entries-table" data-testid="entries-table">
                  <thead>
                    <tr>
                      <th scope="col">No.</th>
                      <th scope="col">Name</th>
                      <th scope="col">Category</th>
                      <th scope="col">Club</th>
                      <th scope="col">Events</th>
                      <th scope="col" className="entries-table__actions">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {page.entries.map((entry) => (
                      <tr key={entry.id}>
                        <td>{entry.raceNumber}</td>
                        <td>
                          {entry.firstName} {entry.lastName}
                        </td>
                        <td>{categoryLabel(page.categories, entry.categoryId)}</td>
                        <td>{entry.provinceOrClub || "—"}</td>
                        <td>{disciplinesLabel(entry.events)}</td>
                        <td className="entries-table__actions">
                          {permissions.canWrite ? (
                            <button
                              className="button button--secondary button--small"
                              type="button"
                              onClick={() => {
                                resetWriteState();
                                setEditor({ kind: "edit", entry });
                                setFormError(null);
                                setConflict(null);
                              }}
                            >
                              Edit
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

function Form({
  formKey,
  draftKey: formDraftKey,
  permissions,
  editor,
  page,
  pending,
  formError,
  raceNumberServerError,
  correctionReason,
  onCorrectionReasonChange,
  reasonRequired,
  onSubmit,
  setEditor,
  meetingId,
}: {
  formKey: string;
  draftKey: string;
  meetingId: string;
  permissions: {
    canWrite: boolean;
    roles: ReturnType<typeof effectiveOfficialRoles>;
    showCsaId: boolean;
  };
  editor: EditorState;
  page: Extract<PageState, { kind: "ok" }>;
  pending: boolean;
  formError: string | null;
  raceNumberServerError: string | null;
  correctionReason: string;
  onCorrectionReasonChange: (value: string) => void;
  reasonRequired: boolean;
  onSubmit: EntryRiderFormProps["onSubmit"];
  setEditor: (state: EditorState) => void;
}) {
  if (!permissions.canWrite) {
    return (
      <p className="status__body" data-testid="entries-readonly">
        You can view entries but cannot add or edit them with your current role.
      </p>
    );
  }

  if (editor.kind === "closed") {
    return (
      <button
        className="button"
        type="button"
        data-testid="entries-add"
        onClick={() => {
          setEditor({ kind: "create" });
        }}
      >
        Add rider
      </button>
    );
  }

  return (
    <EntryRiderForm
      key={formKey}
      draftKey={formDraftKey}
      mode={editor.kind}
      categories={page.categories}
      races={page.races}
      meetingId={meetingId}
      roles={permissions.roles}
      {...(editor.kind === "edit" ? { initial: editor.entry } : {})}
      showCsaIdField={permissions.showCsaId}
      pending={pending}
      formError={formError}
      entries={page.entries}
      raceNumberServerError={raceNumberServerError}
      correctionReason={correctionReason}
      onCorrectionReasonChange={onCorrectionReasonChange}
      reasonRequired={reasonRequired}
      onSubmit={onSubmit}
      onCancel={() => setEditor({ kind: "closed" })}
    />
  );
}
