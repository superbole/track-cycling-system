import { describe, expect, it } from "vitest";
import { initDraft, moveActiveEntry } from "./startListDraft.js";
import {
  dropIndicatorForRow,
  dropzoneInsertActive,
  placementForDrop,
} from "./startListDropTarget.js";
import { StartListResponseSchema, type StartListEntryOfficial } from "@tcs/shared";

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

describe("startListDropTarget drop indicator", () => {
  it("shows an after indicator on the hovered row across sections", () => {
    const preview = {
      section: "blue" as const,
      entryId: "00000000-0000-4000-8000-000000000002",
      after: true,
    };
    expect(
      dropIndicatorForRow(preview, "00000000-0000-4000-8000-000000000003", "blue", preview.entryId),
    ).toBe("after");
    expect(
      dropIndicatorForRow(preview, "00000000-0000-4000-8000-000000000003", "rail", preview.entryId),
    ).toBeNull();
  });

  it("highlights an empty-section drop target", () => {
    const preview = { section: "blue" as const, entryId: null, after: false };
    expect(dropzoneInsertActive(preview, "a", "blue")).toBe(true);
    expect(dropzoneInsertActive(preview, "a", "rail")).toBe(false);
  });
});

describe("startListDropTarget placement", () => {
  it("places a rider at the end of an empty blue band section", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const list = StartListResponseSchema.parse({
      raceId: RACE,
      startListClosedAt: null,
      eligibleEntryCount: 1,
      entries: [row(a, 1, "1", "rail")],
    });
    const draft = initDraft(list, true);
    const placement = placementForDrop({ section: "blue", entryId: null, after: false });
    expect(placement).toBe("end");
    const moved = moveActiveEntry(draft, a, "blue", null, true, placement);
    expect(moved.blueOrder).toEqual([a]);
    expect(moved.railOrder).toEqual([]);
  });

  it("places before the last row when the drop target is the top half of that row", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const b = "00000000-0000-4000-8000-000000000002";
    const c = "00000000-0000-4000-8000-000000000003";
    const list = StartListResponseSchema.parse({
      raceId: RACE,
      startListClosedAt: null,
      eligibleEntryCount: 3,
      entries: [row(a, 1, "1"), row(b, 2, "2"), row(c, 3, "3")],
    });
    const draft = initDraft(list, false);
    const target = { section: "plain" as const, entryId: c, after: false };
    const placement = placementForDrop(target);
    expect(placement).toBe("before");
    const moved = moveActiveEntry(draft, a, "plain", c, false, placement);
    expect(moved.plainOrder).toEqual([b, a, c]);
  });

  it("places in the gap above the last rider when dropping after the second-last row", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const b = "00000000-0000-4000-8000-000000000002";
    const c = "00000000-0000-4000-8000-000000000003";
    const list = StartListResponseSchema.parse({
      raceId: RACE,
      startListClosedAt: null,
      eligibleEntryCount: 3,
      entries: [row(a, 1, "1"), row(b, 2, "2"), row(c, 3, "3")],
    });
    const draft = initDraft(list, false);
    const target = { section: "plain" as const, entryId: b, after: true };
    const placement = placementForDrop(target);
    expect(placement).toBe("after");
    const moved = moveActiveEntry(draft, a, "plain", b, false, placement);
    expect(moved.plainOrder).toEqual([b, a, c]);
  });

  it("moves from rail to blue at a specific row without using the source section", () => {
    const a = "00000000-0000-4000-8000-000000000001";
    const b = "00000000-0000-4000-8000-000000000002";
    const c = "00000000-0000-4000-8000-000000000003";
    const list = StartListResponseSchema.parse({
      raceId: RACE,
      startListClosedAt: null,
      eligibleEntryCount: 3,
      entries: [row(a, 1, "1", "rail"), row(b, 2, "2", "blue_band"), row(c, 3, "3", "rail")],
    });
    const draft = initDraft(list, true);
    const moved = moveActiveEntry(draft, c, "blue", b, true, "before");
    expect(moved.blueOrder).toEqual([c, b]);
    expect(moved.railOrder).toEqual([a]);
  });
});
