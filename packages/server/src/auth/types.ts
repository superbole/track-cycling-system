import type { ActorRole } from "@tcs/shared";
import type { FastifyRequest } from "fastify";

/** Authenticated caller resolved for a request (filled in by #5 / #6). */
export type RequestAuth = {
  sessionId: string;
  roles: readonly ActorRole[];
  tokenId?: string | null;
  name?: string | null;
  meetingId?: string | null;
};

export type ResolveAuth = (
  request: FastifyRequest,
) => RequestAuth | null | Promise<RequestAuth | null>;

declare module "fastify" {
  interface FastifyRequest {
    auth: RequestAuth | null;
  }
}
