import type { AuditEntry, AuditListResponse, MeetingResponse, RaceResponse } from "@tcs/shared";
import { useEffect, useState, type FormEvent } from "react";
import { fetchAuditLog, fetchMeetings, fetchRaces, isApiError } from "../api";
import { InlineError } from "../components/InlineError";
import { TableScroll } from "../components/TableScroll";

const PAGE_SIZE = 50;

const NO_FILTERS = { action: "", entity: "", meetingId: "", raceId: "", from: "", to: "" };
type Filters = typeof NO_FILTERS;

type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; data: AuditListResponse }
  | { kind: "denied"; status: number; message: string }
  | { kind: "error"; message: string };

/** The time fields have minutes and are UTC, as in the table. `to` includes its whole minute. */
function toQuery(filters: Filters, offset: number): Record<string, string> {
  const query: Record<string, string> = {
    limit: String(PAGE_SIZE),
    offset: String(offset),
    action: filters.action.trim(),
    entity: filters.entity.trim(),
    meeting_id: filters.meetingId,
    race_id: filters.raceId,
    from: filters.from ? `${filters.from}:00.000Z` : "",
    to: filters.to ? `${filters.to}:59.999Z` : "",
  };
  return Object.fromEntries(Object.entries(query).filter(([, value]) => value !== ""));
}

const addSeen = (seen: string[], values: string[]) => [...new Set([...seen, ...values])].sort();

/** Collapsed, because one entry can hold a whole race. */
function StateCell({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return "—";
  }
  return (
    <details>
      <summary className="audit-table__summary">Show</summary>
      <pre className="audit-table__mono">{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}

function AuditRow({ entry }: { entry: AuditEntry }) {
  return (
    <tr>
      <td className="audit-table__time">{entry.at.replace("T", " ").replace("Z", "")}</td>
      <td>
        {entry.actorRole}
        {entry.actorName ? ` · ${entry.actorName}` : ""}
      </td>
      <td>{entry.action}</td>
      <td>
        {entry.entity}/{entry.entityId}
      </td>
      <td>
        <StateCell value={entry.before} />
      </td>
      <td>
        <StateCell value={entry.after} />
      </td>
      <td>{entry.reason ?? "—"}</td>
    </tr>
  );
}

export function AuditLogPage() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [form, setForm] = useState(NO_FILTERS);
  const [query, setQuery] = useState({ filters: NO_FILTERS, offset: 0 });
  const [formError, setFormError] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<MeetingResponse[]>([]);
  const [races, setRaces] = useState<RaceResponse[]>([]);
  const [seenActions, setSeenActions] = useState<string[]>([]);
  const [seenEntities, setSeenEntities] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetchAuditLog(toQuery(query.filters, query.offset)).then(
      (data) => {
        if (cancelled) return;
        setState({ kind: "ok", data });
        setSeenActions((seen) =>
          addSeen(
            seen,
            data.entries.map((entry) => entry.action),
          ),
        );
        setSeenEntities((seen) =>
          addSeen(
            seen,
            data.entries.map((entry) => entry.entity),
          ),
        );
      },
      (error: unknown) => {
        if (cancelled) return;
        const message = isApiError(error) ? error.message : "Unable to load the audit log";
        setState(
          isApiError(error) && (error.status === 401 || error.status === 403)
            ? { kind: "denied", status: error.status, message }
            : { kind: "error", message },
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [query]);

  // Without these lists the log still works; only the two pickers stay short.
  useEffect(() => {
    let cancelled = false;
    fetchMeetings().then(
      (list) => !cancelled && setMeetings(list),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!form.meetingId) {
      return;
    }
    let cancelled = false;
    fetchRaces(form.meetingId).then(
      ({ races: list }) => !cancelled && setRaces(list),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [form.meetingId]);

  const show = (filters: Filters, offset: number) => {
    setState({ kind: "loading" });
    setQuery({ filters, offset });
  };

  const set = (change: Partial<Filters>) => setForm((current) => ({ ...current, ...change }));

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (form.from && form.to && form.from > form.to) {
      setFormError("The From time must be before the To time.");
      return;
    }
    setFormError(null);
    show(form, 0);
  };

  const onClear = () => {
    setForm(NO_FILTERS);
    setRaces([]);
    setFormError(null);
    show(NO_FILTERS, 0);
  };

  const filtered = Object.values(query.filters).some((value) => value !== "");
  const { offset } = query;

  return (
    <div className="shell shell--wide">
      <header className="shell__header">
        <p className="shell__eyebrow">System Admin</p>
        <h1 className="shell__title">Audit log</h1>
        <p className="shell__lede">
          Append-only record of who changed what and when. Visible only to System Admin.
        </p>
        <p className="shell__nav">
          <a href="/admin">Admin home</a>
          {" · "}
          <a href="/admin/login">Sign in</a>
          {" · "}
          <a href="/">Home</a>
        </p>
      </header>

      {state.kind === "denied" ? (
        <section className="status" aria-live="polite">
          <h2 className="status__heading">
            {state.status === 401 ? "Sign in required" : "Not allowed"}
          </h2>
          <p className="status__body status__body--error" data-testid="audit-denied">
            {state.message}
          </p>
          {state.status === 401 ? (
            <p className="shell__nav">
              <a href="/admin/login">System Admin sign in</a>
            </p>
          ) : null}
        </section>
      ) : (
        <section className="status">
          <h2 className="status__heading">Filter</h2>
          <form className="form" onSubmit={onSubmit} data-testid="audit-filters">
            <div className="form__row">
              <div>
                <label className="form__label" htmlFor="audit-action">
                  Action
                </label>
                <input
                  id="audit-action"
                  className="form__input"
                  list="audit-actions"
                  placeholder="race.sign_off"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  value={form.action}
                  onChange={(event) => set({ action: event.target.value })}
                />
              </div>
              <div>
                <label className="form__label" htmlFor="audit-entity">
                  Entity
                </label>
                <input
                  id="audit-entity"
                  className="form__input"
                  list="audit-entities"
                  placeholder="race"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  value={form.entity}
                  onChange={(event) => set({ entity: event.target.value })}
                />
              </div>
              <div>
                <label className="form__label" htmlFor="audit-meeting">
                  Meeting
                </label>
                <select
                  id="audit-meeting"
                  className="form__input"
                  value={form.meetingId}
                  onChange={(event) => {
                    setRaces([]);
                    set({ meetingId: event.target.value, raceId: "" });
                  }}
                >
                  <option value="">All meetings</option>
                  {meetings.map((meeting) => (
                    <option key={meeting.id} value={meeting.id}>
                      {meeting.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form__label" htmlFor="audit-race">
                  Race
                </label>
                <select
                  id="audit-race"
                  className="form__input"
                  value={form.raceId}
                  disabled={!form.meetingId}
                  onChange={(event) => set({ raceId: event.target.value })}
                >
                  <option value="">{form.meetingId ? "All races" : "Pick a meeting first"}</option>
                  {races.map((race) => (
                    <option key={race.id} value={race.id}>
                      {`${race.eventNo}. ${race.raceGroup}`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form__label" htmlFor="audit-from">
                  From (UTC)
                </label>
                <input
                  id="audit-from"
                  className="form__input"
                  type="datetime-local"
                  value={form.from}
                  onChange={(event) => set({ from: event.target.value })}
                />
              </div>
              <div>
                <label className="form__label" htmlFor="audit-to">
                  To (UTC)
                </label>
                <input
                  id="audit-to"
                  className="form__input"
                  type="datetime-local"
                  value={form.to}
                  onChange={(event) => set({ to: event.target.value })}
                />
              </div>
            </div>
            <datalist id="audit-actions">
              {seenActions.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <datalist id="audit-entities">
              {seenEntities.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <InlineError id="audit-form-error" testId="audit-form-error" message={formError} />
            <div className="import-actions">
              <button className="button" type="submit">
                Apply
              </button>
              <button className="button button--secondary" type="button" onClick={onClear}>
                Clear
              </button>
            </div>
          </form>
        </section>
      )}

      {state.kind === "loading" ? <p className="status__body">Loading audit entries…</p> : null}

      {state.kind === "error" ? (
        <section className="status">
          <InlineError id="audit-error" testId="audit-error" message={state.message} />
          <button
            className="button button--secondary"
            type="button"
            onClick={() => show(query.filters, offset)}
          >
            Try again
          </button>
        </section>
      ) : null}

      {state.kind === "ok" ? (
        <section className="status">
          <h2 className="status__heading" aria-live="polite" data-testid="audit-range">
            {state.data.entries.length > 0
              ? `${offset + 1} to ${offset + state.data.entries.length} of ${state.data.total} entries`
              : filtered
                ? "No entries match these filters"
                : "No audit entries yet"}
          </h2>
          {state.data.entries.length > 0 ? (
            <TableScroll>
              <table className="audit-table" data-testid="audit-table">
                <thead>
                  <tr>
                    <th scope="col">When (UTC)</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Action</th>
                    <th scope="col">Entity</th>
                    <th scope="col">Before</th>
                    <th scope="col">After</th>
                    <th scope="col">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {state.data.entries.map((entry) => (
                    <AuditRow key={entry.id} entry={entry} />
                  ))}
                </tbody>
              </table>
            </TableScroll>
          ) : (
            <p className="status__body">
              {filtered
                ? "Action and entity must match exactly. Change a filter, or clear them all."
                : "Entries appear here as officials and admins make changes."}
            </p>
          )}
          {offset > 0 || state.data.total > PAGE_SIZE ? (
            <div className="import-actions">
              <button
                className="button button--secondary"
                type="button"
                disabled={offset === 0}
                onClick={() => show(query.filters, Math.max(0, offset - PAGE_SIZE))}
              >
                Newer
              </button>
              <button
                className="button button--secondary"
                type="button"
                disabled={offset + PAGE_SIZE >= state.data.total}
                onClick={() => show(query.filters, offset + PAGE_SIZE)}
              >
                Older
              </button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
