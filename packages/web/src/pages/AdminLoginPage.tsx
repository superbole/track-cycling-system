import { FormError } from "../components/FormError";
import { useState, type FormEvent } from "react";
import { adminLogin, isApiError } from "../api";

export function AdminLoginPage() {
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await adminLogin(password);
      window.location.assign("/admin");
    } catch (err) {
      if (isApiError(err)) {
        if (err.status === 503) {
          setError("System Admin login is not configured on this server.");
        } else if (err.status === 429) {
          setError("Too many failed attempts. Wait a moment and try again.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Unable to sign in");
      }
      setPending(false);
    }
  };

  return (
    <div className="shell">
      <header className="shell__header">
        <p className="shell__eyebrow">System Admin</p>
        <h1 className="shell__title">Sign in</h1>
        <p className="shell__lede">
          Use the password from <code>TCS_ADMIN_PASSWORD</code>. Admin login is disabled when that
          variable is unset.
        </p>
        <p className="shell__nav">
          <a href="/">Back to home</a>
        </p>
      </header>

      <section className="status">
        <form
          className="form"
          onSubmit={(event) => void onSubmit(event)}
          data-testid="admin-login-form"
        >
          <label className="form__label" htmlFor="admin-password">
            Password
          </label>
          <input
            id="admin-password"
            className="form__input"
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            disabled={pending}
            data-testid="admin-password"
          />
          <button
            className="button"
            type="submit"
            disabled={pending || password.length === 0}
            aria-describedby={error ? "admin-login-error" : undefined}
          >
            {pending ? "Signing in…" : "Sign in"}
          </button>
          <FormError id="admin-login-error" message={error} testId="admin-login-error" />
        </form>
      </section>
    </div>
  );
}
