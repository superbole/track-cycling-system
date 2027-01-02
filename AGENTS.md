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
8. Planning and backlog: GitHub Issues and Milestones are the source of truth (`NEXT.md` and `BACKLOG.md` are pointers only). Leave `CHANGELOG.md` and `docs/decisions.md` out of feature pull requests; Claude updates them after the merge.
9. **Every pull request:** follow [Weak spots / not verified](#weak-spots--not-verified) in the PR template.

## Rules of work

1. Read `SPEC.md` before implementing. **Decided** items are fixed. **Proposed default** items need an issue if they look wrong — do not invent alternatives. **Open (TD)** items do not block V1.
2. Use synthetic rider data only. Never commit real rider names, CSA IDs, or national ID numbers (POPIA).
3. Never commit secrets, passwords, tokens, or signing keys.
4. Update the matching role guide under `docs/user-guide/` when a feature changes that role's behaviour.
5. Conventional commits; link issues with `Closes #<n>` in PRs.
6. Branch from `main`: `feature/…`, `fix/…`, or `docs/…`.
7. **Test dates:** Never hard-code unpinned near-term calendar dates in tests or seeds. Pin the test clock or compute fixture dates relative to `now`. During PR review, flag unpinned literal date fixtures so calendar rollovers cannot break CI on `main`.

## Builder model tiers

Briefs and issues may tag work with a **model tier** (not a pinned model version). This is the single source of truth:

| Tier | Use for |
|---|---|
| **Grok** | Heavy or complex work: deep review, security spikes, multi-system debugging, large refactors |
| **Composer** | Standard feature and fix work: scoped issues, docs, tests, UI against `SPEC.md` |

When a brief line reads `Grok · high · HITL/Plan`, only the first word is the model tier; the rest is effort and supervision style.

## Builder self-verification (before opening a PR)

**UI / PWA pull requests:** Before opening or marking a UI PR ready for review:

1. Start the built app and open it in a browser (for example Playwright) at two **builder convention** viewports (not spec requirements): phone portrait at `375px` and big-screen at `1920px`, exercising the layouts described in SPEC.md section 6.5 (mobile-first officials' phones and TV/projector live screen).
2. Click through the affected official workflow end-to-end, including empty and error states.
3. Inspect rendered screenshots for layout, tap-target size, contrast/readability, and visual rough edges; fix the worst spots first.
4. Attach verification screenshots to the **pull request** (PR description or CI/agent artifacts). Do not commit them to `main` (see `docs/builder-verification/` in `.gitignore`).

Keep this to **one focused polish pass**. Do not run open-ended loops. Do not invent product or track-cycling rules outside `SPEC.md`; raise a `Decision needed:` comment instead.

### Weak spots / not verified

Every pull request must state plainly in the PR description (template section **Weak spots / not verified**) what is still weak, rough, or could not be verified in the build environment. Examples: real-phone sunlight contrast, offline venue Wi-Fi, or hardware not present on the VM. Use "Nothing known" only when that is accurate.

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
| `docs/load-test.md` | How to run the load test with 50 to 100 phones |
| `docs/releases.md` | Making a release, image tags, staging tests |
| `docs/sample-entries.csv` | Synthetic entries import sample |
