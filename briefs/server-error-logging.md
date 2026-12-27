# Log server errors, and finish the scaffold review leftovers

**Composer · medium · AFK/Auto** (model tiers: [AGENTS.md](../AGENTS.md#builder-model-tiers))
**Prior decisions:** none
**Backlog:** B25 · **Spec:** SPEC.md 2.3, 5.2, 6.1, 8.4

## Why

`packages/server/src/app.ts` creates Fastify with `logger: false`, and its error handler returns "Internal server error" without recording the cause. Checked on 24 Dec 2026 with a test route that throws: the caller gets a clean 500 and the server prints nothing. Once the database exists, a race-day failure would leave no trace. Do this before issue #3.

## Do

1. **Logging.** Turn on Fastify's logger in `src/index.ts` through a `buildApp` option, so tests stay quiet. In the error handler, log every 5xx with its stack (`request.log.error`). The response to the caller stays the same.
2. **Never log** cookies, `Authorization` headers, request bodies or QR tokens. Bodies will hold rider names.
3. **Bad URLs** such as `/%zz` still return Fastify's own error format, because they fail before the error handler runs. Use Fastify's `frameworkErrors` option so they match SPEC.md 6.1.
4. **Type-check the tests** in `packages/server` and `packages/shared`. They are excluded today, though they pass.
5. **iPhone icon:** `apple-touch-icon` must be a PNG (180 × 180), not an SVG.
6. **SPEC.md 2.3:** add `HOST` and `TCS_WEB_DIST`.
7. **Service worker test:** check that the built `sw.js` leaves out `/api`.

## Verify

- A test route that throws gives a clean 500 **and** a logged stack.
- A request with a cookie and a body leaves neither in the log.
- From a fresh clone: `npm ci`, `npm run typecheck`, `npm test`, `npm run lint`, `npm run format:check`, `npm run build`.

## Finish

AFK: commit locally and stop before the push. Report what changed and the check results.
