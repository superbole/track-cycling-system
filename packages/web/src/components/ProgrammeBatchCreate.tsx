import type { CategoryResponse, MeetingResponse, RaceResponse } from "@tcs/shared";
import { useRef, useState } from "react";
import { createRacesBatch, isApiError } from "../api";
import { disciplineLabel } from "../lib/disciplineLabel";
import {
  clearIdempotentWriteBinding,
  resolveIdempotencyKey,
  type IdempotentWriteBinding,
} from "../lib/idempotentWrite";
import {
  draftToInput,
  generateBatchDrafts,
  validateBatchDrafts,
  type BatchDiscipline,
  type BatchDistance,
  type BatchDraft,
} from "../lib/programmeBatch";
import { InlineError } from "./InlineError";
import { RaceDayField } from "./RaceDayField";
import { useLiveStatus } from "../live/liveContext";

const DISCIPLINES: BatchDiscipline[] = ["points", "scratch", "1500m"];

export type ProgrammeBatchCreateProps = {
  meeting: MeetingResponse;
  categories: CategoryResponse[];
  races: RaceResponse[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};

/** Generate one race per discipline × category, review them, save them together (issue #295). */
export function ProgrammeBatchCreate({
  meeting,
  categories,
  races,
  onClose,
  onSaved,
}: ProgrammeBatchCreateProps) {
  const [disciplines, setDisciplines] = useState<BatchDiscipline[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [distances, setDistances] = useState<Record<BatchDiscipline, BatchDistance>>({
    points: { value: "", unit: "km" },
    scratch: { value: "", unit: "km" },
    "1500m": { value: "1.5", unit: "km" },
  });
  const [sprintIntervalLaps, setSprintIntervalLaps] = useState("");
  const [day, setDay] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<BatchDraft[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { writesBlocked } = useLiveStatus();
  const binding = useRef<IdempotentWriteBinding | null>(null);

  const toggle = <T extends string>(list: T[], value: T): T[] =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const generate = () => {
    if (disciplines.length === 0 || categoryIds.length === 0) {
      setFormError("Select at least one discipline and one category.");
      return;
    }
    const missing = disciplines.find((d) => !(Number(distances[d].value) > 0));
    if (missing) {
      setFormError(`Enter a distance for ${disciplineLabel(missing)}.`);
      return;
    }
    setFormError(null);
    setErrors({});
    binding.current = clearIdempotentWriteBinding();
    setDrafts(
      generateBatchDrafts({
        disciplines: DISCIPLINES.filter((d) => disciplines.includes(d)),
        categoryIds,
        categories,
        existingRaces: races,
        distances,
        sprintIntervalLaps,
        day,
      }),
    );
  };

  const patchDraft = (key: string, patch: Partial<BatchDraft>) =>
    setDrafts((current) => current?.map((d) => (d.key === key ? { ...d, ...patch } : d)) ?? null);

  const removeDraft = (key: string) =>
    setDrafts((current) => current?.filter((d) => d.key !== key) ?? null);

  const save = async () => {
    if (!drafts || drafts.length === 0) {
      return;
    }
    const found = validateBatchDrafts(drafts, races);
    setErrors(found);
    setFormError(found._batch ?? null);
    if (Object.keys(found).length > 0) {
      return;
    }
    const input = { races: drafts.map(draftToInput) };
    binding.current = resolveIdempotencyKey(binding.current, JSON.stringify(input));
    setPending(true);
    try {
      await createRacesBatch(meeting.id, input, binding.current.key);
      await onSaved();
    } catch (error) {
      binding.current = clearIdempotentWriteBinding();
      setFormError(
        isApiError(error) ? `${error.message} No races were saved.` : "Save failed. Nothing saved.",
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="form-panel" data-testid="race-batch" data-error-scope="batch">
      <h2 className="status__heading">Add several races</h2>
      <p className="status__body status__body--compact">
        Creates a separate race for every discipline and category you tick. For one race that
        combines several categories, use Add race instead.
      </p>
      <fieldset className="field">
        <legend>Disciplines</legend>
        {DISCIPLINES.map((discipline) => (
          <label key={discipline} className="checkbox-row">
            <input
              type="checkbox"
              checked={disciplines.includes(discipline)}
              onChange={() => setDisciplines((c) => toggle(c, discipline))}
            />
            {disciplineLabel(discipline)}
          </label>
        ))}
      </fieldset>
      <fieldset className="field">
        <legend>Categories</legend>
        {categories.map((category) => (
          <label key={category.id} className="checkbox-row">
            <input
              type="checkbox"
              checked={categoryIds.includes(category.id)}
              onChange={() => setCategoryIds((c) => toggle(c, category.id))}
            />
            {category.name}
          </label>
        ))}
      </fieldset>
      {DISCIPLINES.filter((d) => disciplines.includes(d)).map((discipline) => (
        <div key={discipline} className="field">
          <label htmlFor={`batch-distance-${discipline}`}>
            Distance for {disciplineLabel(discipline)}
          </label>
          <input
            id={`batch-distance-${discipline}`}
            className="input"
            inputMode="decimal"
            value={distances[discipline].value}
            onChange={(event) =>
              setDistances({
                ...distances,
                [discipline]: { ...distances[discipline], value: event.target.value },
              })
            }
          />
          <select
            className="input"
            aria-label={`Distance unit for ${disciplineLabel(discipline)}`}
            value={distances[discipline].unit}
            onChange={(event) =>
              setDistances({
                ...distances,
                [discipline]: {
                  ...distances[discipline],
                  unit: event.target.value as BatchDistance["unit"],
                },
              })
            }
          >
            <option value="km">km</option>
            <option value="m">m</option>
            <option value="laps">laps</option>
          </select>
        </div>
      ))}
      {disciplines.includes("points") ? (
        <label className="field">
          <span>Sprint interval for Points Race (laps, optional)</span>
          <input
            className="input"
            inputMode="numeric"
            value={sprintIntervalLaps}
            onChange={(event) => setSprintIntervalLaps(event.target.value)}
          />
        </label>
      ) : null}
      <RaceDayField
        meeting={meeting}
        value={day}
        onChange={(next) => {
          setDay(next);
          // Also for races already in the preview, so none is saved on another day than shown.
          setDrafts((current) => current?.map((d) => ({ ...d, day: next })) ?? null);
        }}
      />
      <div className="entries-toolbar">
        <button type="button" className="button" onClick={generate} disabled={pending}>
          {drafts ? "Regenerate preview" : "Preview races"}
        </button>
        <button type="button" className="button button--ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
      <InlineError id="batch-form-error" message={formError} testId="batch-form-error" />

      {drafts ? (
        <div data-testid="batch-preview">
          <h3 className="status__heading">Preview ({drafts.length})</h3>
          {drafts.length === 0 ? (
            <p className="status__body">All races removed. Regenerate to start again.</p>
          ) : (
            <ul className="batch-preview-list">
              {drafts.map((draft) => {
                const category = categories.find((c) => c.id === draft.categoryId);
                const error = errors[draft.key];
                return (
                  <li key={draft.key} data-testid={`batch-row-${draft.key}`}>
                    <strong>
                      {disciplineLabel(draft.discipline)} · {category?.name ?? draft.categoryId}
                    </strong>
                    <label className="field">
                      <span>Event number</span>
                      <input
                        className="input"
                        inputMode="numeric"
                        value={draft.eventNo}
                        aria-invalid={error ? true : undefined}
                        onChange={(event) => patchDraft(draft.key, { eventNo: event.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Group name</span>
                      <input
                        className="input"
                        value={draft.raceGroup}
                        onChange={(event) =>
                          patchDraft(draft.key, { raceGroup: event.target.value })
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Distance ({draft.distanceUnit})</span>
                      <input
                        className="input"
                        inputMode="decimal"
                        value={draft.distanceValue}
                        onChange={(event) =>
                          patchDraft(draft.key, { distanceValue: event.target.value })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="button button--ghost"
                      aria-label={`Remove ${disciplineLabel(draft.discipline)} ${category?.name ?? ""}`}
                      onClick={() => removeDraft(draft.key)}
                    >
                      Remove
                    </button>
                    <InlineError id={`batch-error-${draft.key}`} message={error} />
                  </li>
                );
              })}
            </ul>
          )}
          <div className="entries-toolbar">
            <button
              type="button"
              className="button"
              disabled={pending || writesBlocked || drafts.length === 0}
              onClick={() => void save()}
            >
              {pending ? "Saving…" : `Save ${drafts.length} races`}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
