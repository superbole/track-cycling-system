# Contributing

## Who does what

- **@superbole** owns the product decisions and approves `SPEC.md` and workflow changes.
- **Cursor** builds: picks up issues, writes code and tests, opens pull requests.
- **Claude** reviews pull requests against `SPEC.md` before merging.

Both Cursor and Claude work from [SPEC.md](SPEC.md). If the spec is unclear or a *proposed default* looks wrong, open an issue instead of guessing. Items marked *Open (TD)* do not block V1.

## Workflow

Planning, priority, and backlog tracking use **GitHub Issues** and **GitHub Milestones** as the single source of truth ([open issues](https://github.com/superbole/track-cycling-system/issues), [milestones](https://github.com/superbole/track-cycling-system/milestones)). `NEXT.md` and `BACKLOG.md` only point there.

1. Pick an issue from the current milestone (or the Projects board).
2. Create a branch from `main`: `feature/<issue-number>-short-name`, `fix/<issue-number>-short-name` or `docs/<issue-number>-short-name`.
3. Build the change with tests. Update docs if behaviour changes. If the change affects a role's day-to-day use of the app, update that role's page under `docs/user-guide/`.
4. For every new or changed `/api/v1` endpoint, add Zod request/response schemas under `packages/shared/src/contracts/`, validate on the server, parse on the client, and assert live responses in integration tests (see [AGENTS.md](AGENTS.md) "Shared Zod API contracts").
5. Open a pull request using the template, and link the issue with `Closes #<issue-number>` so merging closes it. For UI changes, attach builder verification screenshots in the PR body (or CI artifacts); do not commit them under `docs/builder-verification/`.
6. CI must pass (lint, type check, unit, integration and end-to-end tests, security scans). A Trivy Action bump also needs the new commit SHA added to `.github/trivy-action-allowlist.txt` after review (see [SECURITY.md](SECURITY.md)).
7. Claude reviews. Address review comments in new commits.
8. @superbole merges (squash merge recommended).

Larger features can be split into sub-issues.

## Browser viewport checks (E2E)

Playwright (Chromium only) opens the key officials pages at phone (375×812) and big-screen (1920×1080) widths. Each page is checked for horizontal overflow, visible key controls (every matching control is at least 44px tall at 375px), console errors, and zero serious/critical axe-core violations. The server runs in demo mode on `127.0.0.1:4173` with a throwaway data directory and synthetic seed data (see `e2e/global-setup.ts`).

```bash
npm ci
npx playwright install chromium   # once; add --with-deps on a fresh Linux box
npm run build                     # the server serves packages/web/dist
npm run test:e2e
```

Screenshots are written to `e2e-results/screenshots/` (git-ignored; CI uploads them as an artifact). The saved login state and seed live in `e2e-results/.auth/`; Playwright's own output (traces) goes to `test-results/`, which Playwright clears at the start of a run, so keep the two apart. Visual-diff baselines are out of scope for now. Add new pages to `e2e/officials-pages.spec.ts` (or the programme and home specs beside it) using `checkPage` from `e2e/checks.ts`.

## Branch protection

- `main` is protected: changes only through pull requests with passing checks and a review.
- No direct pushes, no force-push, no deletion of `main`.

## Labels

- Priority: `priority:must`, `priority:should`, `priority:could`
- Version: `version:V1`, `version:end-feb-2027`, `version:later`
- Area: `area:backend`, `area:frontend`, `area:scoring`, `area:security`, `area:ci-cd`, `area:docs`
- `td-decision` for items waiting on the Technical Director

## Versioning and releases

- Semantic versioning: `MAJOR.MINOR.PATCH`; pre-releases use `-beta.N`.
- Each milestone is tagged as a GitHub Release with release notes and the Docker image on GHCR.
- Channels: `stable` for organisers, `beta` for testing.

## Dependency overrides

`package.json` pins `glob` to `^15.0.14` for `@fastify/static` only (npm `overrides`). `@fastify/static` 11 depends on `glob` ^14, and no patched 14.x exists, so `npm audit --omit=dev` fails on GHSA-ph72-6qx5-m2gq and GHSA-w4g8-mp59-hhc3 without it. Do not take the `npm audit fix --force` suggestion; it downgrades `@fastify/static` to 7.

**Remove the override** when a `@fastify/static` release depends on a `glob` version at or above 15.0.14. Then run `npm update @fastify/static`, confirm `npm ls glob` and `npm audit --omit=dev` are clean, and run the server tests.

## Data and privacy

- Use synthetic test data only. Never commit real rider names or CSA IDs.
- Never add national ID numbers anywhere.
- Never commit secrets, passwords, tokens or signing keys.
