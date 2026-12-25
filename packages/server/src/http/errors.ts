import {
  ApiErrorResponseSchema,
  apiErrorResponse,
  formatZodError,
  type ApiErrorResponse,
} from "@tcs/shared";
import type { FastifyReply } from "fastify";

export { formatZodError };

/** Send a SPEC.md 6.1 structured error, validated against the shared schema. */
export function sendApiError(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
): FastifyReply {
  return reply.status(status).send(apiErrorResponse(code, message));
}

/** Parse an inject()/fetch JSON body as an API error (tests and clients). */
export function parseApiErrorResponse(body: unknown): ApiErrorResponse {
  return ApiErrorResponseSchema.parse(body);
}
