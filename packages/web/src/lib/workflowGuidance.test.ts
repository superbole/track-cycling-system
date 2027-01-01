import { MeetingResponseSchema, RaceResponseSchema } from "@tcs/shared";
import { describe, expect, it } from "vitest";
import {
  buildWorkflowSteps,
  bulkPopulatePreview,
  meetingDetailsComplete,
  type WorkflowData,
} from "./workflowGuidance";

const meetingId = "00000000-0000-4000-8000-0000000000aa";

function meeting(overrides: Record<string, unknown> = {}) {
  return MeetingResponseSchema.parse({
    id: meetingId,
    name: "Synthetic meeting",
    startDate: "2030-01-01",
    endDate: "2030-01-02",
    venue: "Synthetic track",
    trackLengthM: 250,
    level: "national",
    province: null,
    publishedAt: null,
    closedAt: null,
    startListUseRailSides: false,
    version: 1,
    ...overrides,
  });
}

function race(n: number, overrides: Record<string, unknown> = {}) {
  return RaceResponseSchema.parse({
    id: `00000000-0000-4000-8000-00000000010${n}`,
    meetingId,
    eventNo: n,
    day: 1,
    discipline: "points",
    round: null,
    raceGroup: `Group ${n}`,
    categories: ["elite-men"],
    distanceValue: 10,
    distanceUnit: "km",
    laps: 40,
    riddenDistanceM: 10_000,
    sprintIntervalLaps: 10,
    startTime: null,
    status: "scheduled",
    cancelReason: null,
    startListClosedAt: null,
    version: 1,
    ...overrides,
  });
}

function data(overrides: Partial<WorkflowData> = {}): WorkflowData {
  return { meeting: meeting(), races: [], entryCount: 0, summaries: {}, ...overrides };
}

function states(input: WorkflowData): Record<string, string> {
  return Object.fromEntries(
    buildWorkflowSteps(input).map((step) => [
      step.id,
      step.done ? "done" : step.current ? "next" : "todo",
    ]),
  );
}

describe("buildWorkflowSteps", () => {
  it("starts at the programme when there are no races", () => {
    expect(states(data())).toEqual({
      meeting: "done",
      programme: "next",
      entries: "todo",
      publish: "todo",
      prepare: "todo",
      close: "todo",
    });
  });

  it("moves to entries, publish and start lists in order", () => {
    const r = race(1);
    const withRace = data({ races: [r] });
    expect(states(withRace).entries).toBe("next");

    const withEntries = data({ races: [r], entryCount: 3 });
    expect(states(withEntries).publish).toBe("next");

    const published = data({
      meeting: meeting({ publishedAt: "2030-01-01T00:00:00.000Z" }),
      races: [r],
      entryCount: 3,
      summaries: { [r.id]: { eligible: 3, listed: 0, missing: 3, closed: false } },
    });
    expect(states(published).publish).toBe("done");
    expect(states(published).prepare).toBe("next");
  });

  it("marks start lists prepared and closed", () => {
    const r = race(1);
    const prepared = data({
      races: [r],
      entryCount: 3,
      summaries: { [r.id]: { eligible: 3, listed: 3, missing: 0, closed: false } },
    });
    expect(states(prepared).prepare).toBe("done");
    expect(states(prepared).close).not.toBe("done");

    const closed = data({
      races: [{ ...r, startListClosedAt: "2030-01-01T10:00:00.000Z" }],
      entryCount: 3,
      summaries: { [r.id]: { eligible: 3, listed: 3, missing: 0, closed: true } },
    });
    expect(states(closed).close).toBe("done");
  });

  it("does not count a race with no eligible riders as prepared", () => {
    const r = race(1);
    const input = data({
      races: [r],
      entryCount: 3,
      summaries: { [r.id]: { eligible: 0, listed: 0, missing: 0, closed: false } },
    });
    expect(states(input).prepare).not.toBe("done");
  });

  it("ignores cancelled races", () => {
    const a = race(1);
    const b = race(2, { status: "cancelled", cancelReason: "Weather" });
    const input = data({
      races: [a, b],
      entryCount: 2,
      summaries: { [a.id]: { eligible: 2, listed: 2, missing: 0, closed: false } },
    });
    expect(states(input).prepare).toBe("done");
  });

  it("links each actionable step to its screen", () => {
    const steps = buildWorkflowSteps(data());
    const byId = Object.fromEntries(steps.map((step) => [step.id, step.href]));
    expect(byId.programme).toBe(`/meetings/${meetingId}/programme`);
    expect(byId.entries).toBe(`/meetings/${meetingId}/entries`);
  });
});

describe("meetingDetailsComplete", () => {
  it("requires a province for provincial meetings", () => {
    expect(meetingDetailsComplete(meeting({ level: "provincial", province: null }))).toBe(false);
    expect(meetingDetailsComplete(meeting({ level: "provincial", province: "Gauteng" }))).toBe(
      true,
    );
  });
});

describe("bulkPopulatePreview", () => {
  it("counts only open races with riders to add", () => {
    const open = race(1);
    const closed = race(2, { startListClosedAt: "2030-01-01T10:00:00.000Z" });
    const racing = race(3, { status: "racing" });
    const full = race(4);
    const preview = bulkPopulatePreview([open, closed, racing, full], {
      [open.id]: { eligible: 4, listed: 1, missing: 3, closed: false },
      [closed.id]: { eligible: 4, listed: 0, missing: 4, closed: true },
      [racing.id]: { eligible: 4, listed: 0, missing: 4, closed: false },
      [full.id]: { eligible: 2, listed: 2, missing: 0, closed: false },
    });
    expect(preview).toEqual({ raceCount: 1, riderCount: 3 });
  });
});
