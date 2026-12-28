import { EntryOfficialResponseSchema } from "@tcs/shared";
import { describe, expect, it } from "vitest";
import { buildEntryUpdatePatch } from "./entryWritePayload";

const baseEntry = EntryOfficialResponseSchema.parse({
  id: "00000000-0000-4000-8000-000000000010",
  meetingId: "00000000-0000-4000-8000-000000000001",
  riderId: "00000000-0000-4000-8000-000000000011",
  raceNumber: "7",
  categoryId: "elite-men",
  provinceOrClub: "Sample Club",
  events: ["points"],
  firstName: "Alex",
  lastName: "Sample",
  gender: "M",
  version: 2,
  riderVersion: 1,
  csaId: "TEST-0001",
});

describe("buildEntryUpdatePatch", () => {
  it("omits csaId when the role cannot see CSA ID", () => {
    const patch = buildEntryUpdatePatch({
      initial: baseEntry,
      body: {
        ...baseEntry,
        provinceOrClub: "Other Club",
        csaId: null,
        events: ["points"],
      },
      canEditCategory: true,
      showCsaId: false,
    });
    expect(patch).toEqual({ provinceOrClub: "Other Club" });
    expect(patch).not.toHaveProperty("csaId");
    expect(patch).not.toHaveProperty("riderVersion");
  });

  it("includes riderVersion when rider fields change", () => {
    const patch = buildEntryUpdatePatch({
      initial: baseEntry,
      body: {
        raceNumber: "7",
        firstName: "Blair",
        lastName: "Sample",
        gender: "M",
        categoryId: "elite-men",
        provinceOrClub: "Sample Club",
        csaId: "TEST-0001",
        events: ["points"],
      },
      canEditCategory: true,
      showCsaId: true,
    });
    expect(patch.firstName).toBe("Blair");
    expect(patch.riderVersion).toBe(1);
  });

  it("omits gender when category editing is locked", () => {
    const patch = buildEntryUpdatePatch({
      initial: baseEntry,
      body: {
        ...baseEntry,
        gender: "W",
        events: ["points"],
      },
      canEditCategory: false,
      showCsaId: true,
    });
    expect(patch).not.toHaveProperty("gender");
    expect(patch).not.toHaveProperty("categoryId");
  });
});
