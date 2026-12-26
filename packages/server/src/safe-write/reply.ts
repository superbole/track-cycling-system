import type { FastifyReply } from "fastify";
import type { SafeWriteOutcome } from "./execute.js";

/** Send a SafeWriteOutcome as an HTTP response. */
export function sendSafeWriteOutcome<T>(
  reply: FastifyReply,
  outcome: SafeWriteOutcome<T>,
): FastifyReply {
  if (outcome.kind === "success" || outcome.kind === "replay") {
    return reply.status(outcome.status).send(outcome.body);
  }
  if (outcome.kind === "conflict") {
    return reply.status(409).send(outcome.body);
  }
  return reply.status(outcome.status).send({
    error: { code: outcome.code, message: outcome.message },
  });
}
