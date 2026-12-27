import { describe, expect, it } from "vitest";
import { StartListResponseSchema, type StartListEntryOfficial } from "@tcs/shared";
import {
  buildPutEntries,
  draftEquals,
  initDraft,
  moveActiveEntry,
  nudgeActiveEntry,
} from "./startListDraft.js";
import { dropPlacementForDrag } from "./startListReorder.js";

const MEETING = "00000000-0000-4000-8000-0000000000aa";
const RACE = "00000000-0000-4000-8000-0000000000bb";

function row(
  entryId: string,
  pos: number,
  raceNumber: string,
  side: "rail" | "blue_band" | null = null,
): StartListEntryOfficial {
  return {
    id: entryId,
    entryId,
    startPosition: pos,
    startSide: side,
    status: null,
    statusNote: null,
    relToPlace: null,
    version: 1,
    entry: {
      id: entryId,
      meetingId: MEETING,
      riderId: "00000000-0000-4000-8000-0000000000c1",
      raceNumber,
      categoryId: "elite-men",
      provinceOrClub: "Club",
      events: ["points"],
      firstName: "Rider",
      lastName: raceNumber,
      gender: "M",
      version: 1,
      riderVersion: 1,
      csaId: "CSA-TEST-1",
    },
  };
}

function listWith(entries: StartListEntryOfficial[]) {
  return StartListResponseSchema.parse({
    raceId: RACE,
    startListClosedAt: null,
    eligibleEntryCount: entries.length,
    entries,
  });
}

describe("startListDraft", () => {
  it("moves a rider into an empty blue band via keyboard nudge", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const list = listWith([row(a, 1, "1", "rail")]);
    const draft = initDraft(list, true);
    const moved = nudgeActiveEntry(draft, a, 1, true);
    expect(moved.blueOrder).toEqual([a]);
    expect(moved.railOrder).toEqual([]);
  });

  it("moves a rider into an empty rail section via keyboard nudge", () => {
    const b = "00000000-0000-4000-8000-000000000002";
    const list = listWith([row(b, 1, "2", "blue_band")]);
    const draft = initDraft(list, true);
    const moved = nudgeActiveEntry(draft, b, -1, true);
    expect(moved.railOrder).toEqual([b]);
    expect(moved.blueOrder).toEqual([]);
  });

  it("moves entries between rail and blue sections", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const b = "00000000-0000-4000-8000-000000000002";
    const list = listWith([row(a, 1, "1", "rail"), row(b, 2, "2", "rail")]);
    const draft = initDraft(list, true);
    const moved = moveActiveEntry(draft, b, "blue", null, true, "end");
    expect(moved.blueOrder).toEqual([b]);
    expect(moved.railOrder).toEqual([a]);
    expect(moved.sides[b]).toBe("blue_band");
  });

  it("does not duplicate DNQ riders in PUT payload", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const b = "00000000-0000-4000-8000-000000000002";
    const dnqRow = { ...row(b, 2, "2"), status: "DNQ" as const };
    const list = listWith([row(a, 1, "1"), dnqRow]);
    const draft = initDraft(list, false);
    const payload = buildPutEntries(list, draft, false);
    expect(payload.map((item) => item.entryId)).toEqual([a, b]);
    expect(payload.every((item) => !("startSide" in item) || item.startSide === undefined)).toBe(
      true,
    );
  });

  it("moves a rider down by one with after placement", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const b = "00000000-0000-4000-8000-000000000002";
    const list = listWith([row(a, 1, "1"), row(b, 2, "2")]);
    const draft = initDraft(list, false);
    const placement = dropPlacementForDrag(draft, a, b, false);
    expect(placement).toBe("after");
    const moved = moveActiveEntry(draft, a, "plain", b, false, placement);
    expect(moved.plainOrder).toEqual([b, a]);
  });

  it("swaps plain order with keyboard nudge", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const b = "00000000-0000-4000-8000-000000000002";
    const c = "00000000-0000-4000-8000-000000000003";
    const list = listWith([row(a, 1, "1"), row(b, 2, "2"), row(c, 3, "3")]);
    const draft = initDraft(list, false);
    const nudged = nudgeActiveEntry(draft, b, -1, false);
    expect(nudged.plainOrder).toEqual([b, a, c]);
    expect(draftEquals(draft, nudged, false)).toBe(false);
  });
});
