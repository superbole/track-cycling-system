import type { FastifyInstance } from "fastify";

/** Docker kills the app 10 s after asking it to stop; running requests get this long first. */
export const SHUTDOWN_GRACE_MS = 2_000;

/**
 * Stop the HTTP server. Fastify waits for every connection, and a browser may hold one open on
 * which it never sent a request, so after the grace period whatever is left is cut.
 */
export async function closeApp(app: FastifyInstance, graceMs = SHUTDOWN_GRACE_MS): Promise<void> {
  const cut = setTimeout(() => app.server.closeAllConnections(), graceMs);
  try {
    await app.close();
  } finally {
    clearTimeout(cut);
  }
}
