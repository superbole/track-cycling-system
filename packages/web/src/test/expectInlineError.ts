import { expect } from "vitest";

/**
 * The error is announced, sits in the same section as the control that caused it and comes after
 * `after` in the page, so it is not a banner at the top (#315, #434).
 */
export function expectInlineError(error: HTMLElement, control: HTMLElement, after = control) {
  expect(error).toHaveAttribute("role", "alert");
  expect(error).toHaveClass("status__body--error");
  const section = control.closest("section");
  expect(section).not.toBeNull();
  expect(error.closest("section")).toBe(section);
  expect(after.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}
