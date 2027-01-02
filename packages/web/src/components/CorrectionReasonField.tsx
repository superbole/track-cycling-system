export const CORRECTION_REASON_MISSING = "Enter the reason for the correction first.";

const FIELD_ID = "correction-reason";

/** Takes the official to the field when a save was stopped for want of a reason. */
export function focusCorrectionReason(): void {
  document.getElementById(FIELD_ID)?.focus();
}

/**
 * Shown on the entry screens while a race is `corrected`: the server refuses result changes
 * to a reopened race without a reason, for every role (#482).
 */
export function CorrectionReasonField({
  value,
  onChange,
  disabled,
  label = "This race was reopened. Reason for the correction (kept in the audit log with every change you save here)",
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  label?: string;
}) {
  return (
    <div className="correction" data-testid="correction-reason-panel">
      <label className="correction__field" htmlFor={FIELD_ID}>
        <span>{label}</span>
        <textarea
          id={FIELD_ID}
          className="form-field__input"
          rows={2}
          maxLength={500}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          data-testid="correction-reason"
        />
      </label>
    </div>
  );
}
