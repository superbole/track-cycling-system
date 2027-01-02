/** Meeting dates as stored, `YYYY-MM-DD`. */
export type MeetingDates = { startDate: string; endDate: string };

const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  return Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
}

/** Number of days in the meeting, first and last included; at least 1. */
export function meetingDayCount(meeting: MeetingDates): number {
  const days = Math.round((toUtc(meeting.endDate) - toUtc(meeting.startDate)) / DAY_MS) + 1;
  return Number.isFinite(days) ? Math.max(1, days) : 1;
}

/** For example "Day 2 (Sun 7 Mar)". Day 1 is the first day of the meeting. */
export function meetingDayLabel(meeting: MeetingDates, day: number): string {
  const date = new Date(toUtc(meeting.startDate) + (day - 1) * DAY_MS);
  if (Number.isNaN(date.getTime())) {
    return `Day ${day}`;
  }
  const text = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
    .format(date)
    .replace(",", ""); // Some devices put a comma after the weekday.
  return `Day ${day} (${text})`;
}
