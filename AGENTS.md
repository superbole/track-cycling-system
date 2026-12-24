# Agent guide — Track Cycling System

**Repo:** `superbole/track-cycling-system`  
**Source of truth for product and tech decisions:** [SPEC.md](SPEC.md)

## Roles

- **@superbole** owns product decisions and merges.
- **Cursor** builds from issues against `SPEC.md`.
- **Claude** reviews pull requests against `SPEC.md`.

## Rules of work

1. Read `SPEC.md` before implementing. **Decided** items are fixed. **Proposed default** items need an issue if they look wrong — do not invent alternatives. **Open (TD)** items do not block V1.
2. Use synthetic rider data only. Never commit real rider names, CSA IDs, or national ID numbers (POPIA).
3. Never commit secrets, passwords, tokens, or signing keys.
4. Update the matching role guide under `docs/user-guide/` when a feature changes that role's behaviour.
5. Conventional commits; link issues with `Closes #<n>` in PRs.
6. Branch from `main`: `feature/…`, `fix/…`, or `docs/…`.

## Stack (decided 24 Dec 2026)

TypeScript / Node.js 22 / Fastify / React + Vite PWA / SQLite WAL; single non-root Docker image with `/data` volume; SSE with replay; Ed25519 QR auth; Vitest, Playwright, k6. Details in `SPEC.md` sections 2, 5, 6, and 8.5.

## Docs map

| Path | Purpose |
|---|---|
| `SPEC.md` | Full V1 technical specification |
| `README.md` | Landing page and stack summary |
| `CONTRIBUTING.md` | Workflow and labels |
| `SECURITY.md` | Vulnerability reporting and baseline |
| `docs/user-guide/` | End-user guides per role |
| `docs/sample-entries.csv` | Synthetic entries import sample |
