import type { FastifyInstance } from "fastify";

/**
 * Same-origin CSP for the PWA shell, service worker, and SSE (SPEC.md 8.1).
 * `connect-src 'self'` covers EventSource to `/api/.../events`.
 * `worker-src 'self'` covers the VitePWA service worker.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
].join("; ");

export const SECURITY_HEADERS = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
} as const;

/** Bearer URLs and QR markup must not be cached (SPEC.md 5.1 / OWASP). */
export const CREDENTIAL_CACHE_CONTROL = "no-store";

export function applyCredentialNoStore(reply: {
  header: (name: string, value: string) => unknown;
}): void {
  void reply.header("Cache-Control", CREDENTIAL_CACHE_CONTROL);
}

/** Attach SPEC.md 8.1 security headers to every HTTP response. */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook("onSend", async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      void reply.header(name, value);
    }
    return payload;
  });
}
