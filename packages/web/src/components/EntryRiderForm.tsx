import {
  isNationalIdLike,
  normalizeRaceNumber,
  type CategoryResponse,
  type CreateEntryInput,
  type EntryDiscipline,
  type EntryOfficialResponse,
  type EntryRiderGender,
  type RaceResponse,
  type Role,
} from "@tcs/shared";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { deleteDraft, loadDraft, saveDraft } from "../lib/drafts";
import {
  canChangeEntryCategory,
  canChangeEntryProgramme,
  entryCategoryOrGenderLocked,
  entryProgrammeStructuralLocked,
} from "../lib/entryPermissions";

const ENTRY_DISCIPLINES: EntryDiscipline[] = ["points", "scratch", "1500m"];

export type EntryFormGender = EntryRiderGender | "";

export type EntryFormValues = {
  raceNumber: string;
  firstName: string;
  lastName: string;
  gender: EntryFormGender;
  categoryId: string;
  provinceOrClub: string;
  csaId: string;
  events: EntryDiscipline[];
};

type SubmitPayload =
  | { mode: "create"; body: CreateEntryInput }
  | {
      mode: "edit";
      entryId: string;
      body: CreateEntryInput;
      version: number;
      riderVersion: number;
    };

export type EntryRiderFormProps = {
  mode: "create" | "edit";
  categories: CategoryResponse[];
  races: RaceResponse[];
  roles: readonly Role[];
  initial?: EntryOfficialResponse | undefined;
  showCsaIdField: boolean;
  pending: boolean;
  formError: string | null;
  /** Entries already in the meeting, used for the live race number check. */
  entries?: readonly EntryOfficialResponse[];
  /** Server `race_number_taken` message, shown under the Race number field. */
  raceNumberServerError?: string | null;
  /** localStorage key for the phone draft (SPEC.md 6.4). */
  draftKey?: string;
  onSubmit: (payload: SubmitPayload) => void;
  onCancel: () => void;
  /** Called when the official picks the server copy over their draft. */
  onUseServerCopy?: () => void;
};

function valuesFromEntry(entry?: EntryOfficialResponse): EntryFormValues {
  const storedGender = entry?.gender;
  const gender: EntryFormGender = storedGender === "W" ? "W" : storedGender === "M" ? "M" : "";
  return {
    raceNumber: entry?.raceNumber ?? "",
    firstName: entry?.firstName ?? "",
    lastName: entry?.lastName ?? "",
    gender,
    categoryId: entry?.categoryId ?? "elite-men",
    provinceOrClub: entry?.provinceOrClub ?? "",
    csaId: entry && "csaId" in entry ? (entry.csaId ?? "") : "",
    events: entry?.events ?? ["points"],
  };
}

function rejectNationalIdFields(values: EntryFormValues): string | null {
  const textFields: Array<[string, string]> = [
    ["Race number", values.raceNumber],
    ["First name", values.firstName],
    ["Last name", values.lastName],
    ["Province or club", values.provinceOrClub],
    ["CSA ID", values.csaId],
  ];
  for (const [label, value] of textFields) {
    if (value.trim() && isNationalIdLike(value)) {
      return `${label} cannot be a 13-digit national ID number`;
    }
  }
  return null;
}

function toCreateBody(values: EntryFormValues, gender: EntryRiderGender): CreateEntryInput {
  return {
    raceNumber: values.raceNumber.trim(),
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    gender,
    categoryId: values.categoryId,
    provinceOrClub: values.provinceOrClub.trim() || undefined,
    csaId: values.csaId.trim() ? values.csaId.trim() : null,
    events: values.events,
  };
}

/** Smallest positive race number not used by any entry (compared without leading zeroes). */
function nextFreeRaceNumber(entries: readonly EntryOfficialResponse[]): string {
  const used = new Set(entries.map((entry) => normalizeRaceNumber(entry.raceNumber)));
  for (let n = 1; n <= 9999; n += 1) {
    if (!used.has(String(n))) {
      return String(n);
    }
  }
  return "";
}

export function EntryRiderForm({
  mode,
  categories,
  races,
  roles,
  initial,
  showCsaIdField,
  pending,
  formError,
  entries = [],
  raceNumberServerError = null,
  draftKey = "tcs:draft:entry:default",
  onSubmit,
  onCancel,
  onUseServerCopy,
}: EntryRiderFormProps) {
  const [restored] = useState(() => loadDraft<EntryFormValues>(draftKey));
  const [values, setValues] = useState<EntryFormValues>(() => ({
    ...valuesFromEntry(initial),
    ...(restored?.values ?? {}),
  }));
  const [draftBase, setDraftBase] = useState<number>(
    restored?.baseVersion ?? initial?.version ?? 0,
  );
  const serverValues = useMemo(() => valuesFromEntry(initial), [initial]);
  const dirty = JSON.stringify(values) !== JSON.stringify(serverValues);
  // The draft was started from an older server copy (a reload, a live update or a 409 happened).
  const draftIsStale = dirty && initial !== undefined && draftBase !== initial.version;

  // Keep the half-entered form on the phone as a draft until it is saved or discarded.
  useEffect(() => {
    if (dirty) {
      saveDraft(draftKey, values, draftBase);
    } else {
      deleteDraft(draftKey);
    }
  }, [dirty, draftBase, draftKey, values]);

  const useServerCopy = () => {
    deleteDraft(draftKey);
    setValues(serverValues);
    setDraftBase(initial?.version ?? 0);
    onUseServerCopy?.();
  };
  const [localError, setLocalError] = useState<string | null>(null);
  const [submittedRaceNumber, setSubmittedRaceNumber] = useState<string | null>(null);

  const holder = useMemo(() => {
    const normalized = normalizeRaceNumber(values.raceNumber);
    if (!/^\d{1,4}$/.test(normalized)) {
      return undefined;
    }
    return entries.find(
      (entry) => entry.id !== initial?.id && normalizeRaceNumber(entry.raceNumber) === normalized,
    );
  }, [entries, initial?.id, values.raceNumber]);
  const suggestion = useMemo(() => nextFreeRaceNumber(entries), [entries]);
  const showServerRaceError =
    raceNumberServerError !== null &&
    submittedRaceNumber !== null &&
    normalizeRaceNumber(values.raceNumber) === submittedRaceNumber;
  const raceNumberMessage = holder
    ? `Race number ${normalizeRaceNumber(values.raceNumber)} is already used by ${holder.firstName} ${holder.lastName}.`
    : showServerRaceError
      ? raceNumberServerError
      : null;

  const filteredCategories = useMemo(
    () => categories.filter((category) => category.gender === values.gender),
    [categories, values.gender],
  );

  const initialSnap = initial
    ? { categoryId: initial.categoryId, events: initial.events }
    : undefined;
  const categoryLocked = entryCategoryOrGenderLocked(
    races,
    initialSnap?.categoryId ?? values.categoryId,
    initialSnap?.events ?? values.events,
    values.categoryId,
    values.events,
  );
  const programmeLocked = entryProgrammeStructuralLocked(
    races,
    initialSnap?.categoryId ?? values.categoryId,
    initialSnap?.events ?? values.events,
    values.categoryId,
    values.events,
  );
  const canEditCategory = canChangeEntryCategory(roles, categoryLocked);
  const canEditProgramme = canChangeEntryProgramme(roles, programmeLocked);

  const toggleEvent = (discipline: EntryDiscipline) => {
    if (!canEditProgramme) {
      return;
    }
    setValues((prev) => {
      const has = prev.events.includes(discipline);
      const events = has
        ? prev.events.filter((event) => event !== discipline)
        : [...prev.events, discipline];
      return { ...prev, events: events.length > 0 ? events : prev.events };
    });
  };

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    if (holder) {
      return;
    }
    setSubmittedRaceNumber(normalizeRaceNumber(values.raceNumber));
    const nationalIdError = rejectNationalIdFields(values);
    if (nationalIdError) {
      setLocalError(nationalIdError);
      return;
    }
    if (values.events.length === 0) {
      setLocalError("Select at least one event");
      return;
    }
    const selectedGender: EntryRiderGender | null = values.gender === "" ? null : values.gender;
    if (!selectedGender) {
      if (mode === "create" || canEditCategory || initial?.gender === "X") {
        setLocalError("Choose Men or Women for this rider before saving.");
        return;
      }
    }
    if (mode === "create") {
      onSubmit({ mode: "create", body: toCreateBody(values, selectedGender!) });
      return;
    }
    const comparisonGender: EntryRiderGender =
      selectedGender ??
      (initial!.gender === "W" || initial!.gender === "M" ? initial!.gender : "M");
    const body = toCreateBody(values, comparisonGender);
    if (!initial) {
      setLocalError("Missing entry to edit");
      return;
    }
    onSubmit({
      mode: "edit",
      entryId: initial.id,
      body,
      version: initial.version,
      riderVersion: initial.riderVersion,
    });
  };

  const displayError = formError ?? localError;

  return (
    <form
      className="form entry-form"
      data-testid="entry-rider-form"
      onSubmit={(event) => onFormSubmit(event)}
    >
      <h3 className="status__heading">{mode === "create" ? "Add day entry" : "Edit rider"}</h3>

      {dirty ? (
        <p className="status__body" role="status" data-testid="entry-draft-marker">
          <strong>Not saved</strong> — kept on this phone as a draft until you save or discard it.
        </p>
      ) : null}

      {draftIsStale && initial ? (
        <section className="conflict" data-testid="entry-draft-stale" role="alert">
          <p className="status__body">
            This entry changed on the server since you started this draft. Server copy:{" "}
            <span data-testid="entry-draft-stale-server">
              race {initial.raceNumber}, {initial.firstName} {initial.lastName}
            </span>
            . Choose which to keep.
          </p>
          <div className="form__actions">
            <button
              className="button"
              type="button"
              data-testid="entry-draft-keep"
              onClick={() => setDraftBase(initial.version)}
            >
              Keep my draft
            </button>
            <button
              className="button button--secondary"
              type="button"
              data-testid="entry-draft-use-server"
              onClick={useServerCopy}
            >
              Use server copy
            </button>
          </div>
        </section>
      ) : null}

      {displayError ? (
        <p className="status__body status__body--error" data-testid="entry-form-error">
          {displayError}
        </p>
      ) : null}

      <label className="form__label" htmlFor="entry-race-number">
        Race number
      </label>
      <input
        id="entry-race-number"
        className="form__input"
        inputMode="numeric"
        pattern="\d{1,4}"
        required
        disabled={pending}
        value={values.raceNumber}
        aria-invalid={raceNumberMessage ? true : undefined}
        aria-describedby={raceNumberMessage ? "entry-race-number-error" : undefined}
        onChange={(event) => setValues({ ...values, raceNumber: event.target.value })}
      />
      {raceNumberMessage ? (
        <p
          id="entry-race-number-error"
          className="form__hint status__body--error"
          role="alert"
          data-testid="entry-race-number-error"
        >
          {raceNumberMessage}
        </p>
      ) : null}
      {mode === "create" && values.raceNumber.trim() === "" && suggestion ? (
        <p className="form__hint">
          <button
            type="button"
            className="button button--secondary"
            data-testid="entry-race-number-suggestion"
            disabled={pending}
            onClick={() => setValues({ ...values, raceNumber: suggestion })}
          >
            Use next free number: {suggestion}
          </button>
        </p>
      ) : null}

      <div className="form__row">
        <div>
          <label className="form__label" htmlFor="entry-first-name">
            First name
          </label>
          <input
            id="entry-first-name"
            className="form__input"
            required
            maxLength={100}
            disabled={pending}
            value={values.firstName}
            onChange={(event) => setValues({ ...values, firstName: event.target.value })}
          />
        </div>
        <div>
          <label className="form__label" htmlFor="entry-last-name">
            Last name
          </label>
          <input
            id="entry-last-name"
            className="form__input"
            required
            maxLength={100}
            disabled={pending}
            value={values.lastName}
            onChange={(event) => setValues({ ...values, lastName: event.target.value })}
          />
        </div>
      </div>

      <label className="form__label" htmlFor="entry-gender">
        Gender
      </label>
      <select
        id="entry-gender"
        required={mode === "create" || canEditCategory || initial?.gender === "X"}
        value={values.gender}
        onChange={(event) => {
          const gender = event.target.value as EntryFormGender;
          if (gender !== "M" && gender !== "W" && gender !== "") {
            return;
          }
          if (canEditCategory) {
            const options = categories.filter((category) => category.gender === gender);
            const stillValid = options.some((category) => category.id === values.categoryId);
            const nextCategory = stillValid
              ? values.categoryId
              : (options[0]?.id ?? values.categoryId);
            setValues({ ...values, gender, categoryId: nextCategory });
            return;
          }
          setValues({ ...values, gender });
        }}
        disabled={pending || !canEditCategory}
        className={!canEditCategory ? "form__input form__input--locked" : "form__input"}
      >
        {values.gender === "" ? <option value="">Select gender</option> : null}
        <option value="M">Men</option>
        <option value="W">Women</option>
      </select>
      {initial?.gender === "X" && values.gender === "" ? (
        <p className="form__hint" data-testid="entry-gender-x-hint">
          Stored gender is legacy Open/mixed (X). Choose Men or Women before saving.
        </p>
      ) : null}

      <label className="form__label" htmlFor="entry-category">
        Category
      </label>
      <select
        id="entry-category"
        className={!canEditCategory ? "form__input form__input--locked" : "form__input"}
        required
        disabled={pending || !canEditCategory}
        value={values.categoryId}
        onChange={(event) => setValues({ ...values, categoryId: event.target.value })}
      >
        {filteredCategories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </select>
      {filteredCategories.length === 0 ? (
        <p className="form__hint status__body--error" data-testid="entry-category-empty">
          No categories match this gender for this meeting.
        </p>
      ) : null}
      {!canEditCategory ? (
        <p className="form__hint" data-testid="entry-category-locked">
          {categoryLocked
            ? "The start list is closed or racing has started for this rider's programme. Only the PC may change category or gender."
            : "Your role cannot change category here."}
        </p>
      ) : null}

      <label className="form__label" htmlFor="entry-province">
        Province or club
      </label>
      <input
        id="entry-province"
        className="form__input"
        maxLength={200}
        disabled={pending}
        value={values.provinceOrClub}
        onChange={(event) => setValues({ ...values, provinceOrClub: event.target.value })}
      />

      {showCsaIdField ? (
        <>
          <label className="form__label" htmlFor="entry-csa-id">
            CSA ID (optional, officials only)
          </label>
          <input
            id="entry-csa-id"
            className="form__input"
            maxLength={64}
            disabled={pending}
            value={values.csaId}
            onChange={(event) => setValues({ ...values, csaId: event.target.value })}
            autoComplete="off"
          />
        </>
      ) : null}

      <fieldset
        className={!canEditProgramme ? "form__fieldset form__fieldset--locked" : "form__fieldset"}
        disabled={pending || !canEditProgramme}
      >
        <legend className="form__label">Events</legend>
        {!canEditProgramme ? (
          <p className="form__hint" data-testid="entry-events-locked">
            The start list is closed or racing has started for an event on this entry. Only the PC
            may change events.
          </p>
        ) : null}
        {ENTRY_DISCIPLINES.map((discipline) => (
          <label key={discipline} className="form__check">
            <input
              type="checkbox"
              disabled={pending || !canEditProgramme}
              checked={values.events.includes(discipline)}
              onChange={() => toggleEvent(discipline)}
            />
            {discipline === "1500m"
              ? "1500 m"
              : discipline === "points"
                ? "Points Race"
                : "Scratch"}
          </label>
        ))}
      </fieldset>

      <div className="form__actions">
        <button className="button" type="submit" disabled={pending || Boolean(holder)}>
          {pending ? "Saving…" : mode === "create" ? "Add entry" : "Save changes"}
        </button>
        <button
          className="button button--secondary"
          type="button"
          disabled={pending}
          onClick={() => {
            deleteDraft(draftKey);
            onCancel();
          }}
        >
          {dirty ? "Discard draft" : "Cancel"}
        </button>
      </div>
    </form>
  );
}
