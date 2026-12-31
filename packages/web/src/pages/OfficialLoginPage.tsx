import { useEffect, useState } from "react";
import { isApiError, qrLogin } from "../api";
import { createDevicePublicKey } from "../deviceKey";

function readTokenFromFragment(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  const hash = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(hash);
  const token = params.get("t");
  return token && token.length > 0 ? token : null;
}

export function OfficialLoginPage() {
  const token = readTokenFromFragment();
  const [state, setState] = useState<
    { kind: "working" } | { kind: "error"; message: string } | { kind: "done"; meetingId: string }
  >(() =>
    token
      ? { kind: "working" }
      : {
          kind: "error",
          message: "Open the login link from your QR code (token missing from the URL).",
        },
  );

  useEffect(() => {
    if (!token) {
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}`,
        );
        const devicePublicKey = await createDevicePublicKey();
        const me = await qrLogin(token, devicePublicKey);
        if (cancelled) {
          return;
        }
        if (me.kind !== "official") {
          setState({ kind: "error", message: "This login is for race officials only." });
          return;
        }
        setState({ kind: "done", meetingId: me.meetingId });
        window.location.replace(
          me.roles.length > 0 && me.roles.every((role) => role === "live_screen")
            ? `/meetings/${me.meetingId}/live`
            : `/meetings/${me.meetingId}/entries`,
        );
      } catch (error) {
        if (cancelled) {
          return;
        }
        setState({
          kind: "error",
          message: isApiError(error) ? error.message : "Login failed",
        });
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="shell">
      <header className="shell__header">
        <p className="shell__eyebrow">Official sign-in</p>
        <h1 className="shell__title">QR login</h1>
      </header>
      <section className="status" aria-live="polite">
        {state.kind === "working" ? (
          <p className="status__body" data-testid="login-progress">
            Signing in…
          </p>
        ) : null}
        {state.kind === "error" ? (
          <p className="status__body status__body--error" data-testid="login-error">
            {state.message}
          </p>
        ) : null}
        {state.kind === "done" ? (
          <p className="status__body" data-testid="login-redirect">
            Opening entries…
          </p>
        ) : null}
      </section>
    </div>
  );
}
