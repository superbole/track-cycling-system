import type { AuthMeResponse, EntryOfficialResponse } from "@tcs/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createEntry,
  fetchAuthMe,
  fetchEntries,
  fetchMeeting,
  fetchMeetingCategories,
  isApiError,
  isEntryVersionConflict,
  updateEntry,
} from "../api";
import { DemoRoleBanner } from "../components/DemoRoleBanner";
import { EntryRiderForm, type EntryRiderFormProps } from "../components/EntryRiderForm";
import {
  canAddOrEditEntries,
  canChangeEntryCategory,
  canViewCsaId,
  effectiveOfficialRoles,
} from "../lib/entryPermissions";
import { newIdempotencyKey } from "../lib/idempotency";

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
      categories: import("@tcs/shared").CategoryResponse[];
      racingStarted: boolean;
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

type EditorState =
  { kind: "closed" } | { kind: "create" } | { kind: "edit"; entry: EntryOfficialResponse };

type ConflictState = {
  message: string;
  serverCopy: EntryOfficialResponse;
};

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

function readRacingStartedFlag(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return new URLSearchParams(window.location.search).get("racingStarted") === "1";
}

export function EntriesPage({ meetingId }: EntriesPageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [editor, setEditor] = useState<EditorState>({ kind: "closed" });
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const idempotencyRef = useRef<string>(newIdempotencyKey());

  const loadEntries = useCallback(
    async (options: { showLoading?: boolean } = {}) => {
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
        const [meeting, categories, list] = await Promise.all([
          fetchMeeting(scopedId),
          fetchMeetingCategories(scopedId),
          fetchEntries(scopedId),
        ]);
        const entries = list.entries.map((entry) => ({
          ...entry,
          csaId: "csaId" in entry ? entry.csaId : null,
        })) as EntryOfficialResponse[];
        setPage({
          kind: "ok",
          auth,
          meetingName: meeting.name,
          entries,
          categories: categories.categories,
          racingStarted: readRacingStartedFlag(),
        });
      } catch (error) {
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
      canEditCategory: canChangeEntryCategory(roles, page.racingStarted),
      showCsaId: canViewCsaId(roles),
    };
  }, [page]);

  const onSubmit: EntryRiderFormProps["onSubmit"] = async (payload) => {
    if (page.kind !== "ok" || !permissions?.canWrite) {
      return;
    }
    setPending(true);
    setFormError(null);
    setConflict(null);
    const key = idempotencyRef.current;
    try {
      if (payload.mode === "create") {
        await createEntry(meetingId, payload.body, key);
        idempotencyRef.current = newIdempotencyKey();
        setEditor({ kind: "closed" });
        await loadEntries({ showLoading: false });
        return;
      }
      const updated = await updateEntry(
        meetingId,
        payload.entryId,
        {
          raceNumber: payload.body.raceNumber,
          firstName: payload.body.firstName,
          lastName: payload.body.lastName,
          gender: payload.body.gender,
          categoryId: permissions.canEditCategory ? payload.body.categoryId : undefined,
          provinceOrClub: payload.body.provinceOrClub,
          events: payload.body.events,
          csaId: payload.body.csaId,
          riderVersion: payload.riderVersion,
        },
        key,
        payload.version,
      );
      idempotencyRef.current = newIdempotencyKey();
      setEditor({ kind: "closed" });
      void updated;
      await loadEntries({ showLoading: false });
    } catch (error) {
      if (isEntryVersionConflict(error) && error.current.id) {
        setConflict({
          message: error.message,
          serverCopy: error.current,
        });
        return;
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
    setEditor({ kind: "edit", entry: conflict.serverCopy });
    setConflict(null);
    setFormError(null);
    idempotencyRef.current = newIdempotencyKey();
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
        <p className="shell__eyebrow">Race Secretary</p>
        <h1 className="shell__title">Entries</h1>
        <p className="shell__lede">
          {page.kind === "ok"
            ? `${page.meetingName} — add or correct riders without re-importing.`
            : "Day entries and corrections."}
        </p>
        <p className="shell__nav">
          <a href="/">Home</a>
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
              <p className="status__body">
                {conflict.message} Reload the server copy, check the details, then save again with
                the new version numbers.
              </p>
              <p className="status__body">
                Server has race {conflict.serverCopy.raceNumber}: {conflict.serverCopy.firstName}{" "}
                {conflict.serverCopy.lastName} (entry v{conflict.serverCopy.version}, rider v
                {conflict.serverCopy.riderVersion}).
              </p>
              <button className="button" type="button" onClick={applyReloadFromServer}>
                Reload entry from server
              </button>
            </section>
          ) : null}

          <section className="status">
            <Form
              permissions={permissions}
              editor={editor}
              page={page}
              pending={pending}
              formError={formError}
              onSubmit={onSubmit}
              setEditor={setEditor}
            />

            <h2 className="status__heading">Entered riders ({page.entries.length})</h2>
            {page.entries.length === 0 ? (
              <p className="status__body" data-testid="entries-empty">
                No entries yet. Add the first rider above.
              </p>
            ) : (
              <div className="entries-table-wrap">
                <table className="entries-table" data-testid="entries-table">
                  <thead>
                    <tr>
                      <th scope="col">No.</th>
                      <th scope="col">Name</th>
                      <th scope="col">Category</th>
                      <th scope="col">Club</th>
                      <th scope="col">Events</th>
                      <th scope="col" />
                    </tr>
                  </thead>
                  <tbody>
                    {page.entries.map((entry) => (
                      <tr key={entry.id}>
                        <td>{entry.raceNumber}</td>
                        <td>
                          {entry.firstName} {entry.lastName}
                        </td>
                        <td>{entry.categoryId}</td>
                        <td>{entry.provinceOrClub || "—"}</td>
                        <td>{entry.events.join(", ")}</td>
                        <td>
                          {permissions.canWrite ? (
                            <button
                              className="button button--secondary button--small"
                              type="button"
                              onClick={() => {
                                setEditor({ kind: "edit", entry });
                                setFormError(null);
                                setConflict(null);
                                idempotencyRef.current = newIdempotencyKey();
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
  permissions,
  editor,
  page,
  pending,
  formError,
  onSubmit,
  setEditor,
}: {
  permissions: {
    canWrite: boolean;
    canEditCategory: boolean;
    showCsaId: boolean;
  };
  editor: EditorState;
  page: Extract<PageState, { kind: "ok" }>;
  pending: boolean;
  formError: string | null;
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
      mode={editor.kind}
      categories={page.categories}
      {...(editor.kind === "edit" ? { initial: editor.entry } : {})}
      canEditCategory={permissions.canEditCategory}
      showCsaIdField={permissions.showCsaId}
      pending={pending}
      formError={formError}
      onSubmit={onSubmit}
      onCancel={() => setEditor({ kind: "closed" })}
    />
  );
}
