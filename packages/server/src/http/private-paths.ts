import type { FastifyInstance } from "fastify";
import { apiErrorResponse } from "@tcs/shared";

/** Databases, dumps, archives, logs and settings: never web pages, so never served. */
const PRIVATE_EXTENSION =
  /\.(db|sqlite|sqlite3|db-wal|db-shm|sqlite-wal|sqlite-shm|sql|bak|old|dump|tar|tgz|gz|zip|env|log)$/i;

/** Deeper than any real address needs; also bounds the work per request. */
const MAX_DECODE_ROUNDS = 5;

/**
 * Undo percent-encoding until nothing changes, so `/%252eenv` is judged as `/.env`. Null when the
 * address is malformed or encoded too many times over. After the first round a lone `%` is
 * ordinary text (`/100%25` is a file called "100%"), so later rounds decode only what they can.
 */
function fullyDecode(pathname: string): string | null {
  let current: string;
  try {
    current = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  for (let round = 1; round < MAX_DECODE_ROUNDS; round += 1) {
    const next = current.replace(/%([0-9a-f]{2})/gi, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
    if (next === current) {
      return current;
    }
    current = next;
  }
  return /%[0-9a-f]{2}/i.test(current) ? null : current;
}

/** True for hidden files and folders (except `/.well-known/`) and for private file types. */
export function isPrivatePath(pathname: string): boolean {
  const decoded = fullyDecode(pathname);
  if (decoded === null) {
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
