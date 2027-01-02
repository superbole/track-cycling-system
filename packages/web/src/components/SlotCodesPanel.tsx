import {
  MAX_SLOT_CODES_PER_MINT,
  OFFICIAL_ROLES,
  SLOT_CODE_LABEL_HINT,
  type IssuedTokenResponse,
  type MintSlotCodesBody,
  type OfficialRole,
} from "@tcs/shared";
import { useRef, useState, type FormEvent } from "react";
import { fetchIssuedCodes, isApiError, mintSlotCodes, revokeOfficialToken } from "../api";
import { newIdempotencyKey } from "../lib/idempotency";
import { OFFICIAL_ROLE_LABELS } from "../lib/officialRoleLabels.js";
import { LoginCode } from "./LoginCode";
import { useLiveStatus } from "../live/liveContext.js";

export type SlotCodesPanelProps = {
  meetingId: string;
};

type MintRole = MintSlotCodesBody["role"];

type PanelCode = {
  /** Stable list key; survives re-issue. */
  slotKey: string;
  id: string;
  role: OfficialRole;
  label: string | null;
  /** Null once a device has claimed the code, or after it has expired. */
  login: { loginUrl: string; qrSvg: string } | null;
  /** What to show in place of the QR code. */
  note: string | null;
};

const when = (iso: string) => new Date(iso).toLocaleString();

const MINT_ROLES = OFFICIAL_ROLES.filter((role): role is MintRole => role !== "live_screen");

/**
 * Mint, show, print and re-issue single-use role slot codes (SPEC.md 5.1, issue #208). Login
 * links are fetched only on request, because the server writes each viewing to the audit log.
 */
export function SlotCodesPanel({ meetingId }: SlotCodesPanelProps) {
  const [role, setRole] = useState<MintRole>("judge");
  const [slots, setSlots] = useState(1);
  const [labels, setLabels] = useState<string[]>([""]);
  const [codes, setCodes] = useState<PanelCode[]>([]);
  const [liveScreen, setLiveScreen] = useState<IssuedTokenResponse | null>(null);
  const [listed, setListed] = useState(false);
  const [pending, setPending] = useState(false);
  const { writesBlocked } = useLiveStatus();
  const [error, setError] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const mintKey = useRef<{ hash: string; key: string } | null>(null);

  const onSlotsChange = (value: number) => {
    const next = Math.min(MAX_SLOT_CODES_PER_MINT, Math.max(1, Number.isFinite(value) ? value : 1));
    setSlots(next);
    setLabels((current) => Array.from({ length: next }, (_, index) => current[index] ?? ""));
  };

  const onMint = async (event: FormEvent) => {
    event.preventDefault();
    if (writesBlocked) return;
    setError(null);
    const trimmed = labels.map((label) => label.trim());
    const body = {
      role,
      slots,
      labels: trimmed.map((label) => (label.length > 0 ? label : null)),
    };
    const hash = JSON.stringify(body);
    if (mintKey.current?.hash !== hash) {
      mintKey.current = { hash, key: newIdempotencyKey() };
    }
    setPending(true);
    try {
      const response = await mintSlotCodes(meetingId, body, mintKey.current.key);
      mintKey.current = null;
      setCodes((current) => [
        ...response.codes.map((code) => ({
          slotKey: code.id,
          id: code.id,
          role,
          label: code.label,
          login: { loginUrl: code.loginUrl, qrSvg: code.qrSvg },
          note: null,
        })),
        ...current,
      ]);
    } catch (caught) {
      setError(isApiError(caught) ? caught.message : "Could not generate slot codes");
    } finally {
      setPending(false);
    }
  };

  const onShowIssued = async () => {
    setError(null);
    setPending(true);
    try {
      const issued = await fetchIssuedCodes(meetingId);
      setCodes(
        issued.codes.map((code) => ({
          slotKey: code.id,
          id: code.id,
          role: code.roles[0] ?? "judge",
          label: code.label,
          login: code.login,
          note:
            code.status === "expired"
              ? `Expired ${when(code.expiresAt)}`
              : code.claimedAt
                ? `In use since ${when(code.claimedAt)}${code.lastSeenAt ? `, last seen ${when(code.lastSeenAt)}` : ""}`
                : null,
        })),
      );
      setLiveScreen(issued.liveScreen);
      setListed(true);
    } catch (caught) {
      setError(isApiError(caught) ? caught.message : "Could not load the issued codes");
    } finally {
      setPending(false);
    }
  };

  const onReissue = async (item: PanelCode) => {
    if (writesBlocked) return;
    setError(null);
    setPending(true);
    try {
      const response = await revokeOfficialToken(
        item.id,
        { reissue: true, reason: "Slot re-issued from the slot code screen" },
        newIdempotencyKey(),
      );
      const fresh = response.reissued;
      if (!fresh) {
        throw new Error("No new code returned");
      }
      setCodes((current) =>
        current.map((entry) =>
          entry.slotKey === item.slotKey
            ? {
                ...entry,
                id: fresh.id,
                login: { loginUrl: fresh.loginUrl, qrSvg: fresh.qrSvg },
                note: null,
              }
            : entry,
        ),
      );
      setConfirmKey(null);
    } catch (caught) {
      setError(isApiError(caught) ? caught.message : "Could not re-issue this slot");
    } finally {
      setPending(false);
    }
  };

  return (
    <section
      className={`status slot-codes${codes.length > 0 || liveScreen ? " qr-sheet" : ""}`}
      data-testid="slot-codes-panel"
    >
      <h2 className="status__heading">Single-use slot codes</h2>
      <p className="status__body no-print">
        Pick a role and how many slots. Each code works once: the first device to scan it is bound
        to it, and any other scan is refused. No names or phone numbers are stored when you generate
        codes.
      </p>
      <form className="form no-print" onSubmit={(event) => void onMint(event)}>
        <label className="form__label" htmlFor="slot-role">
          Role
        </label>
        <select
          id="slot-role"
          className="form__input"
          value={role}
          disabled={pending}
          onChange={(event) => setRole(event.target.value as MintRole)}
        >
          {MINT_ROLES.map((value) => (
            <option key={value} value={value}>
              {OFFICIAL_ROLE_LABELS[value]}
            </option>
          ))}
        </select>
        <label className="form__label" htmlFor="slot-count">
          Number of slots (1 to {MAX_SLOT_CODES_PER_MINT})
        </label>
        <input
          id="slot-count"
          className="form__input"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_SLOT_CODES_PER_MINT}
          value={slots}
          disabled={pending}
          onChange={(event) => onSlotsChange(Number.parseInt(event.target.value, 10))}
        />
        <fieldset className="form__fieldset">
          <legend className="form__label">Labels (optional)</legend>
          <p className="status__body" id="slot-label-hint" data-testid="slot-label-hint">
            {SLOT_CODE_LABEL_HINT}
          </p>
          {labels.map((label, index) => (
            <input
              key={index}
              className="form__input"
              aria-label={`Label for slot ${index + 1}`}
              aria-describedby="slot-label-hint"
              maxLength={60}
              autoComplete="off"
              value={label}
              disabled={pending}
              onChange={(event) =>
                setLabels((current) =>
                  current.map((entry, at) => (at === index ? event.target.value : entry)),
                )
              }
            />
          ))}
        </fieldset>
        {error ? (
          <p className="status__body status__body--error" role="alert" data-testid="slot-error">
            {error}
          </p>
        ) : null}
        <div className="form__row">
          <button
            className="button"
            type="submit"
            disabled={pending || writesBlocked}
            data-testid="slot-mint"
          >
            {pending ? "Working…" : `Generate ${slots} ${slots === 1 ? "code" : "codes"}`}
          </button>
        </div>
      </form>

      <div className="form__row no-print">
        <button
          className="button button--secondary"
          type="button"
          disabled={pending}
          data-testid="slot-show-issued"
          onClick={() => void onShowIssued()}
        >
          Show issued codes
        </button>
        {codes.some((code) => code.login) || liveScreen ? (
          <button className="button button--secondary" type="button" onClick={() => window.print()}>
            Print codes
          </button>
        ) : null}
      </div>

      {codes.length === 0 && !liveScreen ? (
        <p className="status__body" data-testid="slot-codes-empty">
          {listed
            ? "No slot codes have been issued for this meeting."
            : "Codes you generate appear here. Use Show issued codes to see earlier ones."}
        </p>
      ) : (
        <div className="qr-sheet__grid" data-testid="slot-codes-list">
          {liveScreen ? (
            <article className="qr-print qr-sheet__card" data-testid="live-screen-code">
              <h3 className="qr-sheet__title">{OFFICIAL_ROLE_LABELS.live_screen}</h3>
              <p className="status__body">Read-only. Works on any number of screens.</p>
              <LoginCode login={liveScreen} who="the combined live screen" />
            </article>
          ) : null}
          {codes.map((item) => {
            const who = item.label ?? OFFICIAL_ROLE_LABELS[item.role];
            return (
              <article
                key={item.slotKey}
                className={`qr-print qr-sheet__card${item.login ? "" : " no-print"}`}
                data-testid="slot-code"
              >
                <h3 className="qr-sheet__title">{OFFICIAL_ROLE_LABELS[item.role]}</h3>
                {item.label ? <p className="status__body">{item.label}</p> : null}
                {item.login ? <LoginCode login={item.login} who={who} /> : null}
                {item.note ? <p className="status__body">{item.note}</p> : null}
                {confirmKey === item.slotKey ? (
                  <div data-testid="slot-reissue-confirm">
                    <p className="status__body">
                      Re-issue this slot? The current code and the device bound to it stop working
                      immediately.
                    </p>
                    <div className="form__row">
                      <button
                        className="button"
                        type="button"
                        disabled={pending || writesBlocked}
                        data-testid="slot-reissue-accept"
                        onClick={() => void onReissue(item)}
                      >
                        Confirm re-issue
                      </button>
                      <button
                        className="button button--secondary"
                        type="button"
                        disabled={pending}
                        onClick={() => setConfirmKey(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="button button--secondary"
                    type="button"
                    disabled={pending || writesBlocked}
                    data-testid="slot-reissue"
                    onClick={() => setConfirmKey(item.slotKey)}
                  >
                    Re-issue slot
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
