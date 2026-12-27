import { useEffect, useState } from "react";
import { fetchAuthMe, isApiError, loginWithQrToken } from "../api";

function readTokenFromHash(): string | null {
  const hash = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  const params = new URLSearchParams(hash);
  const token = params.get("t");
  return token && token.trim().length > 0 ? token.trim() : null;
}

export function LoginPage() {
  const [message, setMessage] = useState("Signing you in…");

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      const token = readTokenFromHash();
      if (!token) {
        setMessage("Open this page from your official QR login link.");
        return;
      }
      try {
        const me = await loginWithQrToken(token);
        if (cancelled) {
          return;
        }
        if (me.kind === "official") {
          window.location.replace("/entries/import");
          return;
        }
        window.location.replace("/admin");
      } catch (error) {
        if (cancelled) {
          return;
        }
        setMessage(isApiError(error) ? error.message : "Login failed");
      }
    };

    void fetchAuthMe()
      .then((me) => {
        if (cancelled) {
          return;
        }
        if (me.kind === "official") {
          window.location.replace("/entries/import");
          return;
        }
        void run();
      })
      .catch(() => void run());

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="shell">
      <header className="shell__header">
        <p className="shell__eyebrow">Officials&apos; App</p>
        <h1 className="shell__title">Sign in</h1>
      </header>
      <p className="status__body" data-testid="login-status">
        {message}
      </p>
    </div>
  );
}
