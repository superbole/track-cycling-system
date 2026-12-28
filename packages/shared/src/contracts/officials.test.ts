import { describe, expect, it } from "vitest";
import {
  OfficialsListResponseSchema,
  RevokeTokenBodySchema,
  UpdateOfficialBodySchema,
} from "./officials.js";

describe("officials contracts", () => {
  it("parses list and revoke bodies", () => {
    expect(
      OfficialsListResponseSchema.parse({
        officials: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            meetingId: "22222222-2222-4222-8222-222222222222",
            personName: "Synthetic Official",
            roles: ["race_secretary"],
            isLiveScreen: false,
            token: null,
          },
        ],
      }).officials,
    ).toHaveLength(1);

    expect(RevokeTokenBodySchema.parse({ reissue: true, reason: "leak" }).reissue).toBe(true);
    expect(() => UpdateOfficialBodySchema.parse({})).toThrow();
  });
});
