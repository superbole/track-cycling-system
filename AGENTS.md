# Agent guide — Track Cycling System

**Repo:** `superbole/track-cycling-system`  
**Source of truth for product and tech decisions:** [SPEC.md](SPEC.md)

## Roles

- **@superbole** owns product decisions and merges.
- **Cursor** builds from issues against `SPEC.md`.
- **Claude** reviews pull requests against `SPEC.md`.

## Working together on GitHub

The maintainer should not have to carry messages between agents. Everything an agent needs from another agent goes on GitHub.

1. **Work** goes in a pull request: one issue each, marked ready when it can be reviewed.
2. **Plans, drafts and questions** go in a comment on the issue they belong to, not in a separate file.
3. **Before starting,** read the comments on your issue and any review on your pull request. Reply there.
4. **After a review,** push fixes as new commits and add one comment listing what was fixed and what was not, with the reason.
5. **Claude** checks for new commits and comments a few times a day, and names the commit it reviewed ("Checked at abc1234"). A 👀 on a comment means Claude has read it.
6. **Only the maintainer** merges, approves new issues and settles product questions. Put a question to them in one short comment that starts with "Decision needed:" and includes a recommendation.
7. **Keep it short:** link to the spec section instead of quoting it, and don't paste long logs.
8. Leave `NEXT.md`, `BACKLOG.md`, `CHANGELOG.md` and `docs/decisions.md` out of feature pull requests. Claude updates them after the merge.

## Rules of work

1. Read `SPEC.md` before implementing. **Decided** items are fixed. **Proposed default** items need an issue if they look wrong — do not invent alternatives. **Open (TD)** items do not block V1.
2. Use synthetic rider data only. Never commit real rider names, CSA IDs, or national ID numbers (POPIA).
3. Never commit secrets, passwords, tokens, or signing keys.
4. Update the matching role guide under `docs/user-guide/` when a feature changes that role's behaviour.
5. Conventional commits; link issues with `Closes #<n>` in PRs.
6. Branch from `main`: `feature/…`, `fix/…`, or `docs/…`.

## Stack (decided 24 Dec 2026)

TypeScript / Node.js 22 / Fastify / React + Vite PWA / SQLite WAL; single non-root Docker image with `/data` volume; SSE with replay; Ed25519 QR auth; Vitest, Playwright, k6. Details in `SPEC.md` sections 2, 5, 6, and 8.5.

## Shared Zod API contracts

Every `/api/v1` route keeps its request and response shapes in `packages/shared/src/contracts/` (exported from `@tcs/shared`). Domain modules: `common` (error envelope), `health`, `auth`, `admin`, `audit`. Add new V0.2 / V0.3 domains the same way.

For each endpoint:

1. Define Zod schemas (and inferred types) for body, query, path params, and JSON success/error responses in `packages/shared/src/contracts/`.
2. Validate incoming body/query/params on the server (`packages/server/src/http/validate.ts`). Return structured `400` errors as `{ error: { code, message } }` via `ApiErrorResponseSchema` (SPEC.md 6.1). Do not weaken auth, RBAC, or rate limits.
3. Parse API responses on the client with the same schemas (`packages/web/src/api.ts`).
4. Assert live inject()/fetch success and error bodies against the shared schemas in server integration tests.

Do not duplicate API interfaces in `packages/web` or hand-roll request validation on the server when a shared schema exists.

## Docs map

| Path | Purpose |
|---|---|
| `SPEC.md` | Full V1 technical specification |
| `README.md` | Landing page and stack summary |
| `CONTRIBUTING.md` | Workflow and labels |
| `SECURITY.md` | Vulnerability reporting and baseline |
| `docs/user-guide/` | End-user guides per role |
| `docs/sample-entries.csv` | Synthetic entries import sample |
