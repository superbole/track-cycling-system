import { describe, expect, it } from "vitest";
import { meetingDayCount, meetingDayLabel } from "./days.js";

describe("meeting days (#516)", () => {
  it("counts first and last day, also over a month end", () => {
    expect(meetingDayCount({ startDate: "2001-02-27", endDate: "2001-02-27" })).toBe(1);
    expect(meetingDayCount({ startDate: "2001-02-27", endDate: "2001-03-02" })).toBe(4);
  });

  it("labels a day with its date", () => {
    const meeting = { startDate: "2001-02-28", endDate: "2001-03-02" };
    expect(meetingDayLabel(meeting, 1)).toBe("Day 1 (Wed 28 Feb)");
    expect(meetingDayLabel(meeting, 2)).toBe("Day 2 (Thu 1 Mar)");
  });
});
