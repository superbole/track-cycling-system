import { OFFICIAL_ROLES, SYSTEM_ADMIN_ROLE, type OfficialRole } from "@tcs/shared";
import { useState, type FormEvent } from "react";
import { isApiError, switchDemoRole } from "../api";

const ROLE_LABELS: Record<OfficialRole | typeof SYSTEM_ADMIN_ROLE, string> = {
  system_admin: "System Admin",
  race_secretary: "Race Secretary",
  judge: "Judge",
  judge_referee: "Judge Referee",
  pc: "PC",
  race_director: "Race Director",
  live_screen: "Live Screen",
};

export type DemoRoleBannerProps = {
  demoRole: OfficialRole | null;
  onChanged: (demoRole: OfficialRole | null) => void;
};

export function DemoRoleBanner({ demoRole, onChanged }: DemoRoleBannerProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<OfficialRole | typeof SYSTEM_ADMIN_ROLE>(
    demoRole ?? SYSTEM_ADMIN_ROLE,
  );

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const me = await switchDemoRole(selected);
      if (me.kind !== "system_admin") {
        throw new Error("Unexpected session kind after demo switch");
      }
      onChanged(me.demoRole);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Unable to switch demo role");
    } finally {
      setPending(false);
    }
  };

  return (
    <aside className="demo-banner" data-testid="demo-banner" aria-label="Demo mode role switcher">
      <div className="demo-banner__copy">
        <p className="demo-banner__title">Demo mode</p>
        <p className="demo-banner__lede">
          Viewing <strong>{ROLE_LABELS[demoRole ?? SYSTEM_ADMIN_ROLE]}</strong>. Underlying session
          stays System Admin.
        </p>
      </div>
      <form className="demo-banner__form" onSubmit={(event) => void onSubmit(event)}>
        <label className="demo-banner__label" htmlFor="demo-role">
          Switch role
        </label>
        <select
          id="demo-role"
          className="demo-banner__select"
          value={selected}
          disabled={pending}
          onChange={(event) =>
            setSelected(event.target.value as OfficialRole | typeof SYSTEM_ADMIN_ROLE)
          }
        >
          <option value={SYSTEM_ADMIN_ROLE}>{ROLE_LABELS.system_admin}</option>
          {OFFICIAL_ROLES.map((role) => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </select>
        <button className="button" type="submit" disabled={pending}>
          {pending ? "Switching…" : "Apply"}
        </button>
      </form>
      {error ? (
        <p className="status__body status__body--error" data-testid="demo-banner-error">
          {error}
        </p>
      ) : null}
    </aside>
  );
}
