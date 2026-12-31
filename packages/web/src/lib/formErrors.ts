import type { RaceResponse } from "@tcs/shared";

/** Merge ids for `aria-describedby`; returns undefined when none apply. */
export function describedBy(...ids: Array<string | false | null | undefined>): string | undefined {
  const joined = ids.filter(Boolean).join(" ");
  return joined || undefined;
}

/**
 * Move focus to the first invalid field (a control with `aria-invalid`, or a
 * fieldset marked `data-invalid-group`, since `group` does not support
 * `aria-invalid`) inside `container`, otherwise to the
 * first error message, and scroll it into view.
 */
export function focusFirstError(container: ParentNode | null | undefined): void {
  const root = container ?? document;
  const target =
    root.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid-group="true"]') ??
    root.querySelector<HTMLElement>('[data-form-error="true"]');
  if (!target) {
    return;
  }
  target.focus();
  if (typeof target.scrollIntoView === "function") {
    target.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

/** Smallest event number above the highest one already in the programme. */
export function nextFreeEventNo(races: readonly RaceResponse[]): number {
  return races.reduce((max, race) => Math.max(max, race.eventNo), 0) + 1;
}
