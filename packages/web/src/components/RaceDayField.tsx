import { meetingDayCount, meetingDayLabel, type MeetingDates } from "@tcs/shared";

/**
 * Day of the meeting for a race; shown only when the meeting has more than one day (#516), or when
 * the race is on a day the meeting no longer has, so it can be moved (#578).
 */
export function RaceDayField({
  meeting,
  value,
  onChange,
}: {
  meeting: MeetingDates;
  value: number | null;
  onChange: (day: number | null) => void;
}) {
  const count = meetingDayCount(meeting);
  if (count < 2 && (value === null || value <= count)) {
    return null;
  }
  const days = Array.from({ length: count }, (_, i) => i + 1);
  return (
    <label className="field">
      <span>Day</span>
      <select
        className="input"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
      >
        <option value="">Not set</option>
        {days.map((day) => (
          <option key={day} value={day}>
            {meetingDayLabel(meeting, day)}
          </option>
        ))}
        {value !== null && value > count ? (
          <option value={value}>Day {value} (outside the meeting dates)</option>
        ) : null}
      </select>
    </label>
  );
}
