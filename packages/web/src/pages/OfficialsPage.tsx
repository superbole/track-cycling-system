import { FormError } from "../components/FormError";
import {
  OFFICIAL_ROLES,
  canPerform,
  type AuthMeResponse,
  type OfficialListItem,
  type OfficialRole,
  type PrintableQrSheetResponse,
} from "@tcs/shared";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  createOfficial,
  fetchAuthMe,
  fetchMeeting,
  fetchOfficials,
  fetchPrintableQrSheet,
  generateOfficialToken,
  isApiError,
  revokeOfficialToken,
  updateOfficial,
} from "../api";
import { DemoRoleBanner } from "../components/DemoRoleBanner";
import { QrLoginActions } from "../components/QrLoginActions";
import { SlotCodesPanel } from "../components/SlotCodesPanel";
import { newIdempotencyKey } from "../lib/idempotency";
import { resolveIdempotencyKey, type IdempotentWriteBinding } from "../lib/idempotentWrite";
import { OFFICIAL_ROLE_LABELS } from "../lib/officialRoleLabels.js";
import { OfflineNotice } from "../components/OfflineNotice.js";
import { useLiveStatus } from "../live/liveContext.js";

export type OfficialsPageProps = {
  meetingId: string;
};

type PageState =
  | { kind: "loading" }
  | {
      kind: "ok";
      auth: AuthMeResponse;
      meetingName: string;
      officials: OfficialListItem[];
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

type EditorState =
  { kind: "closed" } | { kind: "create" } | { kind: "edit"; official: OfficialListItem };

type PrintState = { kind: "closed" } | { kind: "open"; sheet: PrintableQrSheetResponse };

type ConfirmState =
  | { kind: "closed" }
  | { kind: "revoke"; official: OfficialListItem; tokenId: string }
  | { kind: "reissue"; official: OfficialListItem };

function officialDisplayName(official: OfficialListItem): string {
  return official.isLiveScreen
    ? "Combined live screen (anonymous)"
    : (official.personName ?? "Unnamed official");
}

function isOwnActiveSession(auth: AuthMeResponse, official: OfficialListItem): boolean {
  return auth.kind === "official" && auth.officialId === official.id;
}

function canManageOfficials(auth: AuthMeResponse): boolean {
  if (auth.kind === "system_admin") {
    return true;
  }
  return canPerform(auth.roles, "manage_officials_and_qr");
}

function canInvalidateToken(auth: AuthMeResponse): boolean {
  if (auth.kind === "system_admin") {
    return true;
  }
  return canPerform(auth.roles, "invalidate_qr_token");
}

export function OfficialsPage({ meetingId }: OfficialsPageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [editor, setEditor] = useState<EditorState>({ kind: "closed" });
  const [print, setPrint] = useState<PrintState>({ kind: "closed" });
  const [confirm, setConfirm] = useState<ConfirmState>({ kind: "closed" });
  const [pending, setPending] = useState(false);
  const { writesBlocked } = useLiveStatus();
  const [formError, setFormError] = useState<string | null>(null);
  // Errors from buttons outside a panel: a card's QR button, or the print-sheet button.
  const [rowError, setRowError] = useState<{ target: string; message: string } | null>(null);
  const [personName, setPersonName] = useState("");
  const [roles, setRoles] = useState<OfficialRole[]>(["judge"]);
  const [demoRole, setDemoRole] = useState<OfficialRole | null>(null);
  const idempotencyRef = useRef<IdempotentWriteBinding | null>(null);

  const reload = useCallback(async () => {
    const auth = await fetchAuthMe();
    if (auth.kind === "official" && auth.meetingId !== meetingId) {
      setPage({ kind: "denied", message: "This meeting does not match your signed-in session." });
      return;
    }
    if (!canManageOfficials(auth)) {
      setPage({ kind: "denied", message: "You do not have permission to manage officials." });
      return;
    }
    const [meeting, officials] = await Promise.all([
      fetchMeeting(meetingId),
      fetchOfficials(meetingId),
    ]);
    setPage({
      kind: "ok",
      auth,
      meetingName: meeting.name,
      officials: officials.officials,
    });
    setDemoRole(auth.kind === "system_admin" ? (auth.demoRole ?? null) : null);
  }, [meetingId]);

  useEffect(() => {
    if (confirm.kind === "closed") {
      return;
    }
    const panel = document.querySelector('[data-testid="officials-confirm"]');
    if (panel && typeof panel.scrollIntoView === "function") {
      panel.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [confirm]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        await reload();
      } catch (error) {
        if (!cancelled) {
          setPage({
            kind: "error",
            message: isApiError(error) ? error.message : "Unable to load officials",
          });
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const invalidateAllowed = useMemo(
    () => (page.kind === "ok" ? canInvalidateToken(page.auth) : false),
    [page],
  );

  const openCreate = () => {
    setPersonName("");
    setRoles(["judge"]);
    setFormError(null);
    idempotencyRef.current = null;
    setEditor({ kind: "create" });
  };

  const openEdit = (official: OfficialListItem) => {
    if (official.isLiveScreen) {
      return;
    }
    setPersonName(official.personName ?? "");
    setRoles([...official.roles]);
    setFormError(null);
    idempotencyRef.current = null;
    setEditor({ kind: "edit", official });
  };

  const toggleRole = (role: OfficialRole) => {
    setRoles((current) =>
      current.includes(role) ? current.filter((item) => item !== role) : [...current, role],
    );
  };

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (page.kind !== "ok" || writesBlocked) {
      return;
    }
    if (roles.length === 0) {
      setFormError("Choose at least one role.");
      return;
    }
    setPending(true);
    setFormError(null);
    const body =
      editor.kind === "create"
        ? { personName: personName.trim() || null, roles }
        : { personName: personName.trim() || null, roles };
    const hash = JSON.stringify(body);
    const binding = resolveIdempotencyKey(idempotencyRef.current, hash);
    idempotencyRef.current = binding;
    try {
      if (editor.kind === "create") {
        await createOfficial(meetingId, body, binding.key);
      } else if (editor.kind === "edit") {
        await updateOfficial(meetingId, editor.official.id, body, binding.key);
      }
      setEditor({ kind: "closed" });
      await reload();
    } catch (error) {
      setFormError(isApiError(error) ? error.message : "Save failed");
    } finally {
      setPending(false);
    }
  };

  const runReissue = async (official: OfficialListItem) => {
    setPending(true);
    setFormError(null);
    setRowError(null);
    try {
      const key = newIdempotencyKey();
      if (official.token && !official.token.revokedAt) {
        await revokeOfficialToken(official.token.tokenId, { reissue: true }, key);
      } else {
        await generateOfficialToken(meetingId, official.id, key);
      }
      setConfirm({ kind: "closed" });
      await reload();
    } catch (error) {
      const message = isApiError(error) ? error.message : "Could not generate QR code";
      if (confirm.kind === "closed") {
        setRowError({ target: official.id, message });
      } else {
        setFormError(message);
      }
    } finally {
      setPending(false);
    }
  };

  const runRevoke = async (tokenId: string) => {
    setPending(true);
    setFormError(null);
    setRowError(null);
    try {
      await revokeOfficialToken(tokenId, { reissue: false }, newIdempotencyKey());
      setConfirm({ kind: "closed" });
      await reload();
    } catch (error) {
      setFormError(isApiError(error) ? error.message : "Token action failed");
    } finally {
      setPending(false);
    }
  };

  const onConfirmAction = async () => {
    if (confirm.kind === "revoke") {
      await runRevoke(confirm.tokenId);
      return;
    }
    if (confirm.kind === "reissue") {
      await runReissue(confirm.official);
    }
  };

  const onOpenPrintSheet = async () => {
    setPending(true);
    setFormError(null);
    setRowError(null);
    try {
      const sheet = await fetchPrintableQrSheet(meetingId);
      setPrint({ kind: "open", sheet });
    } catch (error) {
      setRowError({
        target: "print",
        message: isApiError(error) ? error.message : "Could not load printable sheet",
      });
    } finally {
      setPending(false);
    }
  };

  if (page.kind === "loading") {
    return (
      <div className="shell">
        <p className="status__body">Loading officials…</p>
      </div>
    );
  }

  if (page.kind === "denied" || page.kind === "error") {
    return (
      <div className="shell">
        <p className="status__body status__body--error" data-testid="officials-error">
          {page.message}
        </p>
        <p className="shell__nav">
          <a href="/">Home</a>
        </p>
      </div>
    );
  }

  return (
    <div className="shell">
      {page.auth.kind === "system_admin" && page.auth.demoMode ? (
        <DemoRoleBanner demoRole={demoRole} onChanged={setDemoRole} />
      ) : null}

      <header className="shell__header">
        <p className="shell__eyebrow">Officials and QR</p>
        <h1 className="shell__title">{page.meetingName}</h1>
        <p className="shell__lede">
          Role assignments, printable login QR codes, and live-screen token (anonymous read-only).
        </p>
        <p className="shell__nav">
          <a href="/">Home</a>
          {" · "}
          <a href={`/meetings/${meetingId}/entries`}>Entries</a>
          {" · "}
          <a href={`/meetings/${meetingId}/programme`}>Programme</a>
          {" · "}
          <a href={`/meetings/${meetingId}/branding`}>Branding</a>
        </p>
      </header>

      <OfflineNotice />

      <section className="status">
        <div className="officials-toolbar">
          <h2 className="status__heading">Officials list</h2>
          <div className="officials-toolbar__actions">
            <button
              className="button"
              type="button"
              disabled={pending}
              onClick={() => openCreate()}
            >
              Add official
            </button>
            <button
              className="button button--secondary"
              type="button"
              disabled={pending}
              onClick={() => void onOpenPrintSheet()}
              data-testid="open-print-sheet"
            >
              Printable QR sheet
            </button>
          </div>
        </div>
        <FormError
          message={rowError?.target === "print" ? rowError.message : null}
          testId="officials-print-error"
        />

        {page.officials.filter((official) => !official.isLiveScreen).length === 0 ? (
          <p className="status__body" data-testid="officials-empty">
            No named officials yet. Add the Race Secretary and other roles, then generate QR codes.
            The combined live screen row is created with the meeting.
          </p>
        ) : null}
        {page.officials.length > 0 ? (
          <ul className="officials-list" data-testid="officials-list">
            {page.officials.map((official) => (
              <li key={official.id} className="officials-list__item">
                <div className="officials-list__main">
                  <strong>
                    {official.isLiveScreen
                      ? "Combined live screen (anonymous)"
                      : (official.personName ?? "Unnamed official")}
                  </strong>
                  <p className="status__body">
                    {official.roles.map((role) => OFFICIAL_ROLE_LABELS[role]).join(", ")}
                  </p>
                  {official.token ? (
                    <p className="status__body officials-list__token-meta">
                      {official.token.revokedAt ? (
                        <span className="status__body--error">Token revoked</span>
                      ) : (
                        <>
                          Active sessions: <strong>{official.token.activeSessionCount}</strong>
                          {official.token.lastSeenAt
                            ? ` · Last seen ${new Date(official.token.lastSeenAt).toLocaleString()}`
                            : null}
                        </>
                      )}
                    </p>
                  ) : (
                    <p className="status__body">No QR token issued yet</p>
                  )}
                </div>
                <div className="officials-list__actions">
                  {!official.isLiveScreen ? (
                    <button
                      className="button button--secondary"
                      type="button"
                      disabled={pending}
                      onClick={() => openEdit(official)}
                    >
                      Edit
                    </button>
                  ) : null}
                  <button
                    className="button"
                    type="button"
                    disabled={pending || writesBlocked}
                    data-testid={`official-reissue-${official.id}`}
                    onClick={() => {
                      if (official.token && !official.token.revokedAt) {
                        setConfirm({ kind: "reissue", official });
                        return;
                      }
                      void runReissue(official);
                    }}
                  >
                    {official.token && !official.token.revokedAt ? "Re-issue QR" : "Generate QR"}
                  </button>
                  {invalidateAllowed &&
                  official.token &&
                  !official.token.revokedAt &&
                  official.token.tokenId ? (
                    <button
                      className="button button--danger"
                      type="button"
                      disabled={pending || writesBlocked}
                      data-testid={`official-revoke-${official.id}`}
                      onClick={() =>
                        setConfirm({
                          kind: "revoke",
                          official,
                          tokenId: official.token!.tokenId,
                        })
                      }
                    >
                      Revoke
                    </button>
                  ) : null}
                </div>
                <FormError
                  message={rowError?.target === official.id ? rowError.message : null}
                  testId={`official-error-${official.id}`}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {confirm.kind !== "closed" ? (
        <section className="status confirm-panel" data-testid="officials-confirm">
          <h2 className="status__heading">
            {confirm.kind === "revoke" ? "Revoke QR token?" : "Re-issue QR token?"}
          </h2>
          <p className="status__body">
            {confirm.kind === "revoke"
              ? `Revoke the login for ${officialDisplayName(confirm.official)}? They will be logged out on every device using this QR code.`
              : `Re-issue the QR for ${officialDisplayName(confirm.official)}? The current login stops working immediately and a new code is created.`}
          </p>
          {isOwnActiveSession(page.auth, confirm.official) ? (
            <p className="confirm-panel__warning" data-testid="officials-confirm-own-session">
              This is your current login. You will be logged out on this device when you confirm.
            </p>
          ) : null}
          <div className="form__actions">
            <button
              className="button"
              type="button"
              disabled={pending || writesBlocked}
              data-testid="officials-confirm-accept"
              onClick={() => void onConfirmAction()}
            >
              {pending ? "Working…" : "Confirm"}
            </button>
            <button
              className="button button--secondary"
              type="button"
              disabled={pending}
              data-testid="officials-confirm-cancel"
              onClick={() => setConfirm({ kind: "closed" })}
            >
              Cancel
            </button>
          </div>
          <FormError message={formError} testId="officials-confirm-error" />
        </section>
      ) : null}

      {editor.kind !== "closed" ? (
        <section className="status" data-testid="officials-editor">
          <h2 className="status__heading">
            {editor.kind === "create" ? "Add official" : "Edit official"}
          </h2>
          <form className="form" onSubmit={(event) => void onSave(event)}>
            <label className="form__label" htmlFor="official-name">
              Name
            </label>
            <input
              id="official-name"
              className="form__input"
              value={personName}
              onChange={(event) => setPersonName(event.target.value)}
              disabled={pending}
            />
            <fieldset className="form__fieldset">
              <legend className="form__label">Roles</legend>
              {OFFICIAL_ROLES.filter((role) => role !== "live_screen").map((role) => (
                <label key={role} className="form__check">
                  <input
                    type="checkbox"
                    checked={roles.includes(role)}
                    onChange={() => toggleRole(role)}
                    disabled={pending}
                  />
                  {OFFICIAL_ROLE_LABELS[role]}
                </label>
              ))}
            </fieldset>
            <div className="form__row">
              <button
                className="button"
                type="submit"
                disabled={pending || writesBlocked || roles.length === 0}
              >
                {pending ? "Saving…" : "Save"}
              </button>
              <button
                className="button button--secondary"
                type="button"
                disabled={pending}
                onClick={() => setEditor({ kind: "closed" })}
              >
                Cancel
              </button>
            </div>
            <FormError message={formError} testId="officials-form-error" />
          </form>
        </section>
      ) : null}

      <SlotCodesPanel meetingId={meetingId} />

      {print.kind === "open" ? (
        <section className="status qr-sheet" data-testid="qr-sheet">
          <h2 className="status__heading">Printable QR sheet — {print.sheet.meetingName}</h2>
          <p className="status__body">
            Print this page at home setup. Live screen uses the anonymous token card below.
          </p>
          <p className="status__body qr-sheet__warning" data-testid="qr-sheet-warning">
            Opening a link signs this browser in as the official or live screen on that card. Use a
            private window if you want to stay signed in as yourself.
          </p>
          <div className="qr-sheet__grid">
            {print.sheet.items.map((item) => (
              <article key={item.officialId} className="qr-print qr-sheet__card">
                <h3 className="qr-sheet__title">
                  {item.isLiveScreen ? "Combined live screen" : (item.personName ?? "Official")}
                </h3>
                <p className="status__body">
                  {item.roles.map((role) => OFFICIAL_ROLE_LABELS[role]).join(", ")}
                </p>
                {item.token ? (
                  <>
                    <img
                      className="qr-print__svg"
                      alt=""
                      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.token.qrSvg)}`}
                    />
                    <p className="qr-print__url">{item.token.loginUrl}</p>
                    <QrLoginActions
                      showWarning={false}
                      loginUrl={item.token.loginUrl}
                      who={
                        item.isLiveScreen
                          ? "the combined live screen"
                          : (item.personName ?? "this official")
                      }
                    />
                  </>
                ) : (
                  <p className="status__body status__body--error">Generate a token first</p>
                )}
              </article>
            ))}
          </div>
          <button className="button" type="button" onClick={() => window.print()}>
            Print
          </button>
          <button
            className="button button--secondary"
            type="button"
            onClick={() => setPrint({ kind: "closed" })}
          >
            Close
          </button>
        </section>
      ) : null}
    </div>
  );
}
