import { existsSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import { APP_VERSION, HealthResponseSchema } from "@tcs/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { registerSecurityHeaders } from "./security-headers.js";

export type BuildAppOptions = {
  /** Absolute path to the built PWA (`packages/web/dist`). */
  webDistPath?: string;
  /** Process start time used for uptime (ms since epoch). */
  startedAtMs?: number;
};

const NOT_FOUND_BODY = {
  error: {
    code: "not_found",
    message: "Not found",
  },
} as const;

function requestPathname(url: string): string {
  return url.split("?")[0] ?? url;
}

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function looksLikeStaticAsset(pathname: string): boolean {
  return path.extname(pathname) !== "";
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const startedAtMs = options.startedAtMs ?? Date.now();
  const app = Fastify({
    logger: false,
  });

  registerSecurityHeaders(app);

  app.get("/api/v1/health", async () => {
    const payload = HealthResponseSchema.parse({
      status: "ok",
      version: APP_VERSION,
      uptime: (Date.now() - startedAtMs) / 1000,
    });
    return payload;
  });

  const webDistPath = options.webDistPath;
  const servingWeb = Boolean(webDistPath && existsSync(webDistPath));

  if (servingWeb && webDistPath) {
    await app.register(fastifyStatic, {
      root: webDistPath,
      wildcard: false,
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const pathname = requestPathname(request.url);
    const canSpaFallback =
      servingWeb &&
      (request.method === "GET" || request.method === "HEAD") &&
      !isApiPath(pathname) &&
      !looksLikeStaticAsset(pathname);

    if (canSpaFallback) {
      return reply.sendFile("index.html");
    }

    return reply.status(404).send(NOT_FOUND_BODY);
  });

  app.setErrorHandler((error, _request, reply) => {
    const statusCode =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : 500;

    if (statusCode >= 500) {
      return reply.status(500).send({
        error: {
          code: "internal_error",
          message: "Internal server error",
        },
      });
    }

    return reply.status(statusCode).send({
      error: {
        code: statusCode === 404 ? "not_found" : "bad_request",
        message: error instanceof Error ? error.message : "Request failed",
      },
    });
  });

  return app;
}

export function defaultWebDistPath(): string {
  return path.resolve(import.meta.dirname, "../../web/dist");
}
