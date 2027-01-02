import type { FastifyInstance } from "fastify";
import { apiErrorResponse } from "@tcs/shared";

/** Databases, dumps, archives, logs and settings: never web pages, so never served. */
const PRIVATE_EXTENSION =
  /\.(db|sqlite|sqlite3|db-wal|db-shm|sqlite-wal|sqlite-shm|sql|bak|old|dump|tar|tgz|gz|zip|env|log)$/i;

/** True for hidden files and folders (except `/.well-known/`) and for private file types. */
export function isPrivatePath(pathname: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  const segments = decoded.split(/[/\\]/).filter((segment) => segment !== "");
  return segments.some(
    (segment, index) =>
      (segment.startsWith(".") && !(index === 0 && segment === ".well-known")) ||
      PRIVATE_EXTENSION.test(segment),
  );
}

/**
 * Answer 404 for private paths before static files or the app page can (issue #86). Only built
 * web files are in the served folder; this holds even if something else ends up there.
 */
export function registerPrivatePathGuard(app: FastifyInstance): void {
  app.addHook("onRequest", async (request, reply) => {
    const pathname = request.url.split("?")[0] ?? request.url;
    if (!pathname.startsWith("/api/") && isPrivatePath(pathname)) {
      return reply.status(404).send(apiErrorResponse("not_found", "Not found"));
    }
  });
}
