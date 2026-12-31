export type InlineErrorProps = {
  /** Element id; reference it from the field's `aria-describedby`. */
  id: string;
  message: string | null | undefined;
  testId?: string;
};

/**
 * Error message placed next to the field, button or row that caused it.
 * `role="alert"` makes screen readers announce it when it appears.
 */
export function InlineError({ id, message, testId }: InlineErrorProps) {
  if (!message) {
    return null;
  }
  return (
    <p
      id={id}
      className="status__body status__body--error field-error"
      role="alert"
      data-form-error="true"
      data-testid={testId}
      tabIndex={-1}
    >
      {message}
    </p>
  );
}
