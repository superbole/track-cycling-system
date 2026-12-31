/**
 * Inline error shown next to the control that caused it (issue #315).
 * Pair with `aria-describedby` on the field/button when possible.
 */
export function FormError({
  id,
  message,
  testId,
}: {
  id?: string;
  message: string | null | undefined;
  testId?: string;
}) {
  if (!message) {
    return null;
  }
  return (
    <p id={id} className="form__hint status__body--error" role="alert" data-testid={testId}>
      {message}
    </p>
  );
}
