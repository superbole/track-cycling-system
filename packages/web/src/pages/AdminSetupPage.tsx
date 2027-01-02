import { OFFICIAL_ROLES, type IssuedTokenResponse, type OfficialRole } from "@tcs/shared";
import { useEffect, useState, type FormEvent } from "react";
import {
  createMeeting,
  createOfficial,
  fetchAuthMe,
  fetchSetupStatus,
  generateOfficialToken,
  isApiError,
} from "../api";
import { newIdempotencyKey } from "../lib/idempotency";
import { DemoRoleBanner } from "../components/DemoRoleBanner";
import { InterruptedRestoreWarning } from "../components/InterruptedRestoreWarning";
import { QrLoginActions } from "../components/QrLoginActions";

type Step = "loading" | "meeting" | "official" | "qr" | "denied" | "error";

const ROLE_LABELS: Record<OfficialRole, string> = {
  race_secretary: "Race Secretary",
  judge: "Judge",
  judge_referee: "Judge Referee",
  pc: "PC",
  race_director: "Race Director",
  live_screen: "Live Screen",
};

/** Today plus some days, as the date input wants it, on this device's own calendar. */
function localDate(daysFromNow: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function AdminSetupPage() {
  const [step, setStep] = useState<Step>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [demoRole, setDemoRole] = useState<OfficialRole | null>(null);
  const [publicUrlConfigured, setPublicUrlConfigured] = useState(true);
  const [restoreInterrupted, setRestoreInterrupted] = useState(false);
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [officialId, setOfficialId] = useState<string | null>(null);
  const [token, setToken] = useState<IssuedTokenResponse | null>(null);
  const [pending, setPending] = useState(false);

  const [meetingName, setMeetingName] = useState("Pilot Meeting");
  const [startDate, setStartDate] = useState(() => localDate(0));
  const [endDate, setEndDate] = useState(() => localDate(1));
  const [venue, setVenue] = useState("Synthetic Velodrome");
  const [trackLengthM, setTrackLengthM] = useState("250");
  const [level, setLevel] = useState<"national" | "provincial">("national");
  const [province, setProvince] = useState("");
  const [personName, setPersonName] = useState("Race Secretary One");
  const [roles, setRoles] = useState<OfficialRole[]>(["race_secretary"]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const me = await fetchAuthMe();
        if (me.kind !== "system_admin") {
          if (!cancelled) {
            setStep("denied");
            setMessage("System Admin access required");
          }
          return;
        }
        const status = await fetchSetupStatus();
        if (cancelled) {
          return;
        }
        setDemoMode(me.demoMode);
        setDemoRole(me.demoRole);
        setPublicUrlConfigured(status.publicUrlConfigured);
        setRestoreInterrupted(status.restoreInterrupted);
        setStep(status.empty ? "meeting" : "meeting");
        if (!status.empty) {
          setMessage(
            `This system already has ${status.meetingCount} meeting(s). You can still add another for setup practice.`,
          );
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        if (isApiError(error) && (error.status === 401 || error.status === 403)) {
          setStep("denied");
          setMessage(error.message);
          return;
        }
        setStep("error");
        setMessage(isApiError(error) ? error.message : "Unable to load setup status");
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleRole = (role: OfficialRole) => {
    setRoles((current) =>
      current.includes(role) ? current.filter((item) => item !== role) : [...current, role],
    );
  };

  const onCreateMeeting = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setMessage(null);
    try {
      const meeting = await createMeeting({
        name: meetingName,
        startDate,
        endDate,
        venue,
        trackLengthM: Number(trackLengthM),
        level,
        ...(level === "provincial" ? { province } : {}),
      });
      setMeetingId(meeting.id);
      setStep("official");
    } catch (error) {
      setMessage(isApiError(error) ? error.message : "Unable to create meeting");
    } finally {
      setPending(false);
    }
  };

  const onCreateOfficial = async (event: FormEvent) => {
    event.preventDefault();
    if (!meetingId) {
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const official = await createOfficial(
        meetingId,
        {
          personName,
          roles,
        },
        newIdempotencyKey(),
      );
      setOfficialId(official.id);
      setStep("qr");
    } catch (error) {
      setMessage(isApiError(error) ? error.message : "Unable to create official");
    } finally {
      setPending(false);
    }
  };

  const onGenerateQr = async () => {
    if (!meetingId || !officialId) {
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const issued = await generateOfficialToken(meetingId, officialId, newIdempotencyKey());
      setToken(issued);
    } catch (error) {
      setMessage(isApiError(error) ? error.message : "Unable to generate QR code");
    } finally {
      setPending(false);
    }
  };

  if (step === "loading") {
    return (
      <div className="shell">
        <p className="status__body">Loading first-run setup…</p>
      </div>
    );
  }

  if (step === "denied") {
    return (
      <div className="shell">
        <header className="shell__header">
          <p className="shell__eyebrow">System Admin</p>
          <h1 className="shell__title">First-run setup</h1>
        </header>
        <section className="status">
          <p className="status__body status__body--error" data-testid="setup-denied">
            {message}
          </p>
          <p className="shell__nav">
            <a href="/admin/login">Sign in as System Admin</a>
          </p>
        </section>
      </div>
    );
  }

  if (step === "error") {
    return (
      <div className="shell">
        <p className="status__body status__body--error" data-testid="setup-error">
          {message}
        </p>
      </div>
    );
  }

  return (
    <div className="shell">
      {demoMode ? <DemoRoleBanner demoRole={demoRole} onChanged={setDemoRole} /> : null}

      <header className="shell__header">
        <p className="shell__eyebrow">System Admin</p>
        <h1 className="shell__title">First-run setup</h1>
        <p className="shell__lede">
          Create the meeting, add the first official (normally the Race Secretary), and hand out
          their login.
        </p>
        <p className="status__body" data-testid="setup-handoff-hint">
          The System Admin only creates the meeting and the first official. The Race Secretary
          continues the setup (entries, programme, start lists) from their own login.
        </p>
        <p className="shell__nav">
          <a href="/admin">Admin home</a>
          {" · "}
          <a href="/admin/audit">Audit log</a>
        </p>
      </header>

      {restoreInterrupted ? <InterruptedRestoreWarning /> : null}

      {!publicUrlConfigured ? (
        <section className="status">
          <p className="status__body status__body--error">
            Set <code>TCS_PUBLIC_URL</code> before generating QR codes so login links point at this
            device.
          </p>
        </section>
      ) : null}

      {message ? <p className="status__body">{message}</p> : null}

      {step === "meeting" ? (
        <section className="status">
          <h2 className="status__heading">1. Create meeting</h2>
          <form className="form" onSubmit={(event) => void onCreateMeeting(event)}>
            <label className="form__label" htmlFor="meeting-name">
              Name
            </label>
            <input
              id="meeting-name"
              className="form__input"
              value={meetingName}
              onChange={(event) => setMeetingName(event.target.value)}
              required
              disabled={pending}
            />
            <div className="form__row">
              <div>
                <label className="form__label" htmlFor="start-date">
                  Start date
                </label>
                <input
                  id="start-date"
                  className="form__input"
                  type="date"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                  required
                  disabled={pending}
                />
              </div>
              <div>
                <label className="form__label" htmlFor="end-date">
                  End date
                </label>
                <input
                  id="end-date"
                  className="form__input"
                  type="date"
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                  required
                  disabled={pending}
                />
              </div>
            </div>
            <label className="form__label" htmlFor="venue">
              Venue
            </label>
            <input
              id="venue"
              className="form__input"
              value={venue}
              onChange={(event) => setVenue(event.target.value)}
              required
              disabled={pending}
            />
            <div className="form__row">
              <div>
                <label className="form__label" htmlFor="track-length">
                  Track length (m)
                </label>
                <input
                  id="track-length"
                  className="form__input"
                  type="number"
                  min={1}
                  step="any"
                  value={trackLengthM}
                  onChange={(event) => setTrackLengthM(event.target.value)}
                  required
                  disabled={pending}
                />
              </div>
              <div>
                <label className="form__label" htmlFor="level">
                  Level
                </label>
                <select
                  id="level"
                  className="form__input"
                  value={level}
                  onChange={(event) => setLevel(event.target.value as "national" | "provincial")}
                  disabled={pending}
                >
                  <option value="national">National</option>
                  <option value="provincial">Provincial</option>
                </select>
              </div>
            </div>
            {level === "provincial" ? (
              <>
                <label className="form__label" htmlFor="province">
                  Province
                </label>
                <input
                  id="province"
                  className="form__input"
                  value={province}
                  onChange={(event) => setProvince(event.target.value)}
                  required
                  disabled={pending}
                />
              </>
            ) : null}
            <button className="button" type="submit" disabled={pending}>
              {pending ? "Creating…" : "Create meeting"}
            </button>
          </form>
        </section>
      ) : null}

      {step === "official" ? (
        <section className="status">
          <h2 className="status__heading">2. Add first official</h2>
          <form className="form" onSubmit={(event) => void onCreateOfficial(event)}>
            <label className="form__label" htmlFor="person-name">
              Name
            </label>
            <input
              id="person-name"
              className="form__input"
              value={personName}
              onChange={(event) => setPersonName(event.target.value)}
              required
              disabled={pending}
            />
            <fieldset className="form__fieldset">
              <legend className="form__label">Roles</legend>
              {OFFICIAL_ROLES.map((role) => (
                <label key={role} className="form__check">
                  <input
                    type="checkbox"
                    checked={roles.includes(role)}
                    onChange={() => toggleRole(role)}
                    disabled={pending}
                  />
                  {ROLE_LABELS[role]}
                </label>
              ))}
            </fieldset>
            <button className="button" type="submit" disabled={pending || roles.length === 0}>
              {pending ? "Saving…" : "Add official"}
            </button>
          </form>
        </section>
      ) : null}

      {step === "qr" ? (
        <section className="status">
          <h2 className="status__heading">3. Hand out the login</h2>
          {!token ? (
            <button
              className="button"
              type="button"
              disabled={pending || !publicUrlConfigured}
              onClick={() => void onGenerateQr()}
              data-testid="generate-qr"
            >
              {pending ? "Generating…" : "Generate QR code"}
            </button>
          ) : (
            <div className="qr-print" data-testid="qr-print">
              <img
                className="qr-print__svg"
                alt="Official login QR code"
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(token.qrSvg)}`}
              />
              <p className="status__body">
                {token.name ?? "Official"} ·{" "}
                {token.roles.map((role) => ROLE_LABELS[role]).join(", ")}
              </p>
              <p className="qr-print__url">{token.loginUrl}</p>
              <p className="status__body">
                Hand it out by any of these: print the QR code, copy the link to send it, or open it
                on this device.
              </p>
              <button className="button" type="button" onClick={() => window.print()}>
                Print
              </button>
              <QrLoginActions loginUrl={token.loginUrl} who={token.name ?? "this official"} />
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
