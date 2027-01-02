import {
  BRANDING_IMAGE_MAX_BYTES,
  BRANDING_IMAGE_TYPES,
  BRANDING_MAX_SPONSORS,
  canPerform,
  checkBrandContrast,
  type AuthMeResponse,
  type BrandingResponse,
} from "@tcs/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  addBrandingSponsor,
  changeBrandingSponsor,
  fetchAuthMe,
  fetchBranding,
  isApiError,
  putBranding,
  putBrandingLogo,
} from "../api";
import { InlineError } from "../components/InlineError";
import { OfflineNotice } from "../components/OfflineNotice";
import { resolveIdempotencyKey, type IdempotentWriteBinding } from "../lib/idempotentWrite";
import { useLiveStatus } from "../live/liveContext";

type PageState =
  | { kind: "loading" }
  | { kind: "ok"; branding: BrandingResponse }
  | { kind: "denied" | "error"; message: string };

/** Starting colours for the pickers: the app's own brand and a readable accent. */
const DEFAULT_PRIMARY = "#0b3d2e";
const DEFAULT_ACCENT = "#ffbf3c";
const ACCEPT = BRANDING_IMAGE_TYPES.join(",");

function canManageBranding(auth: AuthMeResponse): boolean {
  return auth.kind === "system_admin" || canPerform(auth.roles, "manage_meeting_branding");
}

/** A message when the picked file would be refused by the server. */
function fileProblem(file: File | null): string | null {
  if (!file) return "Choose an image first.";
  if (!(BRANDING_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return "Choose a PNG, JPEG or WebP image.";
  }
  if (file.size > BRANDING_IMAGE_MAX_BYTES) {
    return `The image must be ${BRANDING_IMAGE_MAX_BYTES / 1024} KiB or smaller.`;
  }
  return null;
}

/** Per-meeting branding shown on the live screen (#272, SPEC.md 5.6). */
export function BrandingPage({ meetingId }: { meetingId: string }) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [eventName, setEventName] = useState("");
  const [useColours, setUseColours] = useState(false);
  const [primary, setPrimary] = useState(DEFAULT_PRIMARY);
  const [accent, setAccent] = useState(DEFAULT_ACCENT);
  const [logo, setLogo] = useState<File | null>(null);
  const [sponsorName, setSponsorName] = useState("");
  const [sponsorImage, setSponsorImage] = useState<File | null>(null);
  /** Remounts the file inputs, which cannot be cleared through React state. */
  const [uploads, setUploads] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ section: string; ok: boolean; text: string } | null>(
    null,
  );
  const binding = useRef<IdempotentWriteBinding | null>(null);
  const { writesBlocked } = useLiveStatus();

  const load = useCallback(async () => {
    try {
      const auth = await fetchAuthMe();
      if (auth.kind === "official" && auth.meetingId !== meetingId) {
        setPage({ kind: "denied", message: "This meeting is outside your session scope." });
        return;
      }
      if (!canManageBranding(auth)) {
        setPage({ kind: "denied", message: "Your role cannot change the meeting branding." });
        return;
      }
      const branding = await fetchBranding(meetingId);
      setPage({ kind: "ok", branding });
      setEventName(branding.eventName ?? "");
      setUseColours(branding.primaryColour !== null || branding.accentColour !== null);
      setPrimary(branding.primaryColour ?? DEFAULT_PRIMARY);
      setAccent(branding.accentColour ?? DEFAULT_ACCENT);
    } catch (error) {
      setPage({
        kind: "error",
        message: isApiError(error) ? error.message : "Unable to load the branding",
      });
    }
  }, [meetingId]);

  useEffect(() => {
    const run = async () => {
      await load();
    };
    void run();
  }, [load]);

  if (page.kind !== "ok") {
    return (
      <div className="shell shell--wide" data-testid="branding-page">
        {page.kind === "loading" ? (
          <p className="status__body" role="status">
            Loading branding…
          </p>
        ) : (
          <p className="status__body status__body--error" role="alert">
            {page.message}
          </p>
        )}
      </div>
    );
  }

  const { branding } = page;
  const contrast = useColours ? checkBrandContrast(primary, accent) : null;
  const disabled = busy || writesBlocked;

  /** One save at a time; the same change keeps its key, so a retry cannot apply twice. */
  const save = async (
    section: string,
    text: string,
    change: unknown,
    send: (version: number, key: string) => Promise<BrandingResponse>,
  ): Promise<boolean> => {
    if (disabled) return false;
    setBusy(true);
    setMessage(null);
    binding.current = resolveIdempotencyKey(
      binding.current,
      JSON.stringify([section, branding.version, change]),
    );
    try {
      const next = await send(branding.version, binding.current.key);
      binding.current = null;
      setPage({ kind: "ok", branding: next });
      setMessage({ section, ok: true, text });
      return true;
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        // Keep what was typed; show the saved copy it is now compared with.
        await fetchBranding(meetingId).then(
          (next) => setPage({ kind: "ok", branding: next }),
          () => undefined,
        );
        setMessage({
          section,
          ok: false,
          text: "Another official changed the branding. Check it and save again.",
        });
      } else {
        setMessage({
          section,
          ok: false,
          text: isApiError(error) ? error.message : "No answer from the server. Try again.",
        });
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const note = (section: string) => {
    if (message?.section !== section) return null;
    return message.ok ? (
      <p className="status__body" role="status" data-testid={`branding-${section}-saved`}>
        {message.text}
      </p>
    ) : (
      <InlineError
        id={`branding-${section}-error`}
        message={message.text}
        testId={`branding-${section}-error`}
      />
    );
  };
  const fileKey = (file: File) => [file.name, file.size, file.lastModified];

  const onSaveDetails = (event: FormEvent) => {
    event.preventDefault();
    const input = {
      eventName: eventName.trim() || null,
      primaryColour: useColours ? primary : null,
      accentColour: useColours ? accent : null,
    };
    void save("details", "Name and colours saved.", input, (version, key) =>
      putBranding(meetingId, input, version, key),
    );
  };

  const onSaveLogo = async (event: FormEvent) => {
    event.preventDefault();
    const problem = fileProblem(logo);
    if (problem || !logo) {
      setMessage({ section: "logo", ok: false, text: problem ?? "" });
      return;
    }
    const saved = await save("logo", "Logo saved.", fileKey(logo), (version, key) =>
      putBrandingLogo(meetingId, logo, version, key),
    );
    if (saved) {
      setLogo(null);
      setUploads((n) => n + 1);
    }
  };

  const onAddSponsor = async (event: FormEvent) => {
    event.preventDefault();
    const name = sponsorName.trim();
    const problem = name ? fileProblem(sponsorImage) : "Enter the sponsor's name.";
    if (problem || !sponsorImage) {
      setMessage({ section: "sponsors", ok: false, text: problem ?? "" });
      return;
    }
    const saved = await save(
      "sponsors",
      `${name} added.`,
      [name, ...fileKey(sponsorImage)],
      (version, key) => addBrandingSponsor(meetingId, name, sponsorImage, version, key),
    );
    if (saved) {
      setSponsorName("");
      setSponsorImage(null);
      setUploads((n) => n + 1);
    }
  };

  const changeSponsor = (id: string, name: string, displayOrder: number | null) =>
    void save(
      "sponsors",
      displayOrder === null ? `${name} removed.` : `${name} moved.`,
      [id, displayOrder],
      (version, key) =>
        changeBrandingSponsor(
          meetingId,
          id,
          displayOrder === null ? null : { displayOrder },
          version,
          key,
        ),
    );

  return (
    <div className="shell shell--wide" data-testid="branding-page">
      <header className="shell__header shell__header--compact">
        <h1>Meeting branding</h1>
        <p className="status__body">
          Shown around the results on the live screen. The results keep their own colours.
        </p>
        <p className="shell__nav shell__nav--compact">
          <a href={`/meetings/${meetingId}/programme`}>Programme</a>
          <span aria-hidden> · </span>
          <a href={`/meetings/${meetingId}/live`}>Live screen</a>
        </p>
      </header>
      <OfflineNotice />

      <form className="branding" onSubmit={onSaveDetails} aria-labelledby="branding-details">
        <h2 id="branding-details">Name and colours</h2>
        <label className="correction__field">
          <span>Event name (empty: the meeting name is shown)</span>
          <input
            className="form-field__input"
            type="text"
            maxLength={120}
            value={eventName}
            onChange={(event) => setEventName(event.target.value)}
            data-testid="branding-event-name"
          />
        </label>
        <label className="branding__check">
          <input
            type="checkbox"
            checked={useColours}
            onChange={(event) => setUseColours(event.target.checked)}
            data-testid="branding-use-colours"
          />
          <span>Use the event's own colours</span>
        </label>
        {useColours ? (
          <>
            <div className="branding__colours">
              <label className="correction__field">
                <span>Main colour</span>
                <input
                  className="branding__colour"
                  type="color"
                  value={primary}
                  onChange={(event) => setPrimary(event.target.value)}
                  data-testid="branding-primary"
                />
              </label>
              <label className="correction__field">
                <span>Accent colour</span>
                <input
                  className="branding__colour"
                  type="color"
                  value={accent}
                  onChange={(event) => setAccent(event.target.value)}
                  data-testid="branding-accent"
                />
              </label>
            </div>
            {contrast?.ok ? (
              <p
                className="branding__preview"
                style={{
                  background: primary,
                  color: contrast.primaryText,
                  borderBottomColor: accent,
                }}
                data-testid="branding-preview"
              >
                {eventName.trim() || "Event name"}
              </p>
            ) : null}
            {contrast && !contrast.ok ? (
              <InlineError
                id="branding-contrast"
                message={`${contrast.message}. Pick colours further apart.`}
                testId="branding-contrast"
              />
            ) : null}
          </>
        ) : null}
        <button
          type="submit"
          className="button"
          disabled={disabled || contrast?.ok === false}
          data-testid="branding-save-details"
        >
          Save name and colours
        </button>
        {note("details")}
      </form>

      <form
        className="branding"
        onSubmit={(event) => void onSaveLogo(event)}
        aria-labelledby="branding-logo"
      >
        <h2 id="branding-logo">Event logo</h2>
        {branding.logoUrl ? (
          <img className="branding__image" src={branding.logoUrl} alt="Current event logo" />
        ) : (
          <p className="status__body">No logo yet.</p>
        )}
        <label className="correction__field">
          <span>Image (PNG, JPEG or WebP, up to {BRANDING_IMAGE_MAX_BYTES / 1024} KiB)</span>
          <input
            key={uploads}
            className="form-field__input"
            type="file"
            accept={ACCEPT}
            onChange={(event) => setLogo(event.target.files?.[0] ?? null)}
            data-testid="branding-logo-file"
          />
        </label>
        <div className="correction__actions">
          <button
            type="submit"
            className="button"
            disabled={disabled}
            data-testid="branding-save-logo"
          >
            Save logo
          </button>
          {branding.logoUrl ? (
            <button
              type="button"
              className="button button--secondary"
              disabled={disabled}
              onClick={() =>
                void save("logo", "Logo removed.", null, (version, key) =>
                  putBrandingLogo(meetingId, null, version, key),
                )
              }
              data-testid="branding-remove-logo"
            >
              Remove logo
            </button>
          ) : null}
        </div>
        {note("logo")}
      </form>

      <section className="branding" aria-labelledby="branding-sponsors">
        <h2 id="branding-sponsors">Sponsors</h2>
        {branding.sponsors.length === 0 ? (
          <p className="status__body" data-testid="branding-no-sponsors">
            No sponsors yet. Their logos take turns at the bottom of the live screen.
          </p>
        ) : (
          <ol className="branding__sponsors" data-testid="branding-sponsors">
            {branding.sponsors.map((sponsor, index) => (
              <li key={sponsor.id}>
                <img className="branding__image" src={sponsor.imageUrl} alt="" />
                <strong>{sponsor.name}</strong>
                <span className="correction__actions">
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={disabled || index === 0}
                    aria-label={`Move ${sponsor.name} up`}
                    onClick={() => changeSponsor(sponsor.id, sponsor.name, index - 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={disabled || index === branding.sponsors.length - 1}
                    aria-label={`Move ${sponsor.name} down`}
                    onClick={() => changeSponsor(sponsor.id, sponsor.name, index + 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={disabled}
                    aria-label={`Remove ${sponsor.name}`}
                    onClick={() => changeSponsor(sponsor.id, sponsor.name, null)}
                  >
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ol>
        )}
        {branding.sponsors.length < BRANDING_MAX_SPONSORS ? (
          <form
            className="branding__add"
            onSubmit={(event) => void onAddSponsor(event)}
            aria-label="Add a sponsor"
          >
            <label className="correction__field">
              <span>Sponsor name</span>
              <input
                className="form-field__input"
                type="text"
                maxLength={80}
                value={sponsorName}
                onChange={(event) => setSponsorName(event.target.value)}
                data-testid="branding-sponsor-name"
              />
            </label>
            <label className="correction__field">
              <span>Logo image</span>
              <input
                key={uploads}
                className="form-field__input"
                type="file"
                accept={ACCEPT}
                onChange={(event) => setSponsorImage(event.target.files?.[0] ?? null)}
                data-testid="branding-sponsor-file"
              />
            </label>
            <button
              type="submit"
              className="button"
              disabled={disabled}
              data-testid="branding-add-sponsor"
            >
              Add sponsor
            </button>
          </form>
        ) : (
          <p className="status__body">
            {BRANDING_MAX_SPONSORS} sponsors is the most. Remove one to add another.
          </p>
        )}
        {note("sponsors")}
      </section>
    </div>
  );
}
