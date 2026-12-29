import {
  APP_VERSION,
  EntryOfficialResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  RaceResponseSchema,
  VersionConflictResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adminLogin,
  createEntry,
  fetchAuthMe,
  fetchHealth,
  isApiError,
  isEntryVersionConflict,
  logout,
  updateEntry,
  updateRace,
  updateRaceStatus,
} from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("api client schema parsing", () => {
  it("parses a health response with the shared schema", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          status: "ok",
          version: APP_VERSION,
          uptime: 4.2,
        }),
      }),
    );

    await expect(fetchHealth()).resolves.toEqual({
      status: "ok",
      version: APP_VERSION,
      uptime: 4.2,
    });
  });

  it("rejects a malformed health payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: "down", version: APP_VERSION, uptime: 1 }),
      }),
    );

    await expect(fetchHealth()).rejects.toThrow();
  });

  it("parses structured API errors from the shared envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({
          error: { code: "unauthorized", message: "Authentication required" },
        }),
      }),
    );

    try {
      await fetchAuthMe();
      expect.unreachable("expected fetchAuthMe to throw");
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      if (isApiError(error)) {
        expect(error).toMatchObject({
          status: 401,
          code: "unauthorized",
          message: "Authentication required",
        });
      }
    }
  });

  it("falls back when an error body is not the shared envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => ({ oops: true }),
      }),
    );

    try {
      await adminLogin("secret");
      expect.unreachable("expected adminLogin to throw");
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      if (isApiError(error)) {
        expect(error.status).toBe(502);
        expect(error.code).toBe("request_failed");
        expect(error.message).toBe("Request failed (502)");
      }
    }
  });

  it("sends Idempotency-Key on createEntry and parses the response", async () => {
    const meetingId = "00000000-0000-4000-8000-000000000001";
    const entryBody = EntryOfficialResponseSchema.parse({
      id: "00000000-0000-4000-8000-000000000010",
      meetingId,
      riderId: "00000000-0000-4000-8000-000000000011",
      raceNumber: "9",
      categoryId: "elite-men",
      provinceOrClub: "Club",
      events: ["points"],
      firstName: "Alex",
      lastName: "Sample",
      gender: "M",
      version: 0,
      riderVersion: 0,
      csaId: null,
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => entryBody,
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      createEntry(
        meetingId,
        {
          raceNumber: "9",
          firstName: "Alex",
          lastName: "Sample",
          gender: "M",
          categoryId: "elite-men",
          events: ["points"],
        },
        "idem-create-1",
      ),
    ).resolves.toEqual(entryBody);

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/meetings/${meetingId}/entries`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          [IDEMPOTENCY_KEY_HEADER]: "idem-create-1",
        }),
      }),
    );
  });

  it("sends If-Match, Idempotency-Key and riderVersion on updateEntry", async () => {
    const meetingId = "00000000-0000-4000-8000-000000000001";
    const entryId = "00000000-0000-4000-8000-000000000010";
    const updated = EntryOfficialResponseSchema.parse({
      id: entryId,
      meetingId,
      riderId: "00000000-0000-4000-8000-000000000011",
      raceNumber: "9",
      categoryId: "elite-men",
      provinceOrClub: "Club",
      events: ["points"],
      firstName: "Blair",
      lastName: "Sample",
      gender: "M",
      version: 1,
      riderVersion: 1,
      csaId: null,
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => updated,
    });
    vi.stubGlobal("fetch", fetchMock);

    await updateEntry(
      meetingId,
      entryId,
      { firstName: "Blair", riderVersion: 0 },
      "idem-patch-1",
      0,
    );

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({
      [IDEMPOTENCY_KEY_HEADER]: "idem-patch-1",
      [IF_MATCH_HEADER]: "0",
    });
    expect(JSON.parse(String(init.body))).toMatchObject({
      firstName: "Blair",
      riderVersion: 0,
      version: 0,
    });
  });

  it("parses entry version conflicts with the shared schema", async () => {
    const current = EntryOfficialResponseSchema.parse({
      id: "00000000-0000-4000-8000-000000000010",
      meetingId: "00000000-0000-4000-8000-000000000001",
      riderId: "00000000-0000-4000-8000-000000000011",
      raceNumber: "9",
      categoryId: "elite-men",
      provinceOrClub: "Club",
      events: ["points"],
      firstName: "Server",
      lastName: "Sample",
      gender: "M",
      version: 2,
      riderVersion: 1,
      csaId: null,
    });
    const conflictBody = VersionConflictResponseSchema.parse({
      error: { code: "version_conflict", message: "Stale version" },
      current,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => conflictBody,
      }),
    );

    try {
      await updateEntry(
        "00000000-0000-4000-8000-000000000001",
        current.id,
        { provinceOrClub: "New" },
        "idem-stale",
        0,
      );
      expect.unreachable("expected conflict");
    } catch (error) {
      expect(isEntryVersionConflict(error)).toBe(true);
      if (isEntryVersionConflict(error)) {
        expect(EntryOfficialResponseSchema.parse(error.current)).toEqual(current);
      }
    }
  });

  it("sends Idempotency-Key and If-Match on updateRace", async () => {
    const raceId = "00000000-0000-4000-8000-000000000099";
    const race = RaceResponseSchema.parse({
      id: raceId,
      meetingId: "00000000-0000-4000-8000-000000000001",
      eventNo: 1,
      day: null,
      discipline: "points",
      round: "Final",
      raceGroup: "Elite Men",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
      laps: 40,
      riddenDistanceM: 10000,
      sprintIntervalLaps: 10,
      startTime: null,
      status: "scheduled",
      cancelReason: null,
      startListClosedAt: null,
      version: 2,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => race,
    });
    vi.stubGlobal("fetch", fetchMock);

    await updateRace(raceId, { round: "Final A" }, "idem-race-patch", 2);

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({
      [IDEMPOTENCY_KEY_HEADER]: "idem-race-patch",
      [IF_MATCH_HEADER]: "2",
    });
  });

  it("sends Idempotency-Key and If-Match on updateRaceStatus", async () => {
    const raceId = "00000000-0000-4000-8000-000000000098";
    const race = RaceResponseSchema.parse({
      id: raceId,
      meetingId: "00000000-0000-4000-8000-000000000001",
      eventNo: 2,
      day: null,
      discipline: "scratch",
      round: "Final",
      raceGroup: "Elite Men",
      categories: ["elite-men"],
      distanceValue: 10,
      distanceUnit: "km",
      laps: 40,
      riddenDistanceM: 10000,
      sprintIntervalLaps: null,
      startTime: null,
      status: "start_list",
      cancelReason: null,
      startListClosedAt: null,
      version: 3,
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => race,
    });
    vi.stubGlobal("fetch", fetchMock);

    await updateRaceStatus(raceId, { status: "racing" }, "idem-race-status", 3);

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({
      [IDEMPOTENCY_KEY_HEADER]: "idem-race-status",
      [IF_MATCH_HEADER]: "3",
    });
  });

  it("treats logout 204 as success with no JSON body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
      }),
    );

    await expect(logout()).resolves.toBeUndefined();
  });
});
