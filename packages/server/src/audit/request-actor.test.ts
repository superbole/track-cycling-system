import { describe, expect, it } from "vitest";
import type { FastifyRequest } from "fastify";
import { AuditActorUnavailableError, auditActorFromOfficialRequest } from "./request-actor.js";

function asRequest(auth?: unknown, rbac?: unknown): FastifyRequest {
  return { auth, rbac } as FastifyRequest;
}

describe("auditActorFromOfficialRequest", () => {
  it("throws when the request has no auth context", () => {
    expect(() => auditActorFromOfficialRequest(asRequest(undefined), "view_races")).toThrow(
      AuditActorUnavailableError,
    );
  });

  it("returns a system_admin actor without reading RBAC", () => {
    expect(
      auditActorFromOfficialRequest(asRequest({ kind: "system_admin" }), "manage_start_list"),
    ).toEqual({ role: "system_admin", tokenId: null });
  });

  it("throws when RBAC is missing on an official session", () => {
    expect(() =>
      auditActorFromOfficialRequest(
        asRequest({ kind: "official", tokenId: "tok-1" }),
        "view_races",
      ),
    ).toThrow(AuditActorUnavailableError);
  });

  it("throws when RBAC denies the action", () => {
    expect(() =>
      auditActorFromOfficialRequest(
        asRequest(
          { kind: "official", tokenId: "tok-1" },
          { roles: ["live_screen"], officialRoles: ["live_screen"] },
        ),
        "manage_start_list",
      ),
    ).toThrow(AuditActorUnavailableError);
  });

  it("returns the granting role and token id when allowed", () => {
    expect(
      auditActorFromOfficialRequest(
        asRequest(
          { kind: "official", tokenId: "tok-1" },
          { roles: ["judge"], officialRoles: ["judge"] },
        ),
        "enter_sprint_places",
      ),
    ).toEqual({ role: "judge", tokenId: "tok-1" });
  });
});
