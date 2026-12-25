# Track Cycling System — Officials' App

A phone-friendly web app (PWA) for track cycling officials to record and show race results at the venue.

**V1 (pilot)** covers the Points Race, Scratch Race and 1500m, with results entered manually on officials' phones and shown on one combined live screen for the commentator and spectators. There is no timing hardware in V1. The app ships as one Docker container that runs the same way on a small cloud server and on a race laptop with no internet.

## Technical Stack, Packaging, Auth & Testing

Decided 24 Dec 2026 (full detail in [SPEC.md](SPEC.md) sections 2, 5, 6 and 8.5):

| Area | Decision |
|---|---|
| Stack | TypeScript everywhere, Node.js 22 LTS, Fastify, React + Vite PWA, SQLite with WAL via `better-sqlite3` |
| Packaging | Single non-root Docker image; data volume at `/data`; same image for cloud and offline laptop |
| Live sync | SSE with `Last-Event-ID` replay; optimistic locking (`If-Match` / version → 409); offline phones block writes (no silent queue) |
| Auth & HTTPS | Ed25519 QR tokens in the URL fragment; HttpOnly Secure SameSite=Strict session cookie; Caddy or mkcert for local HTTPS; `TCS_ADMIN_PASSWORD` and `TCS_DEMO_MODE` |
| Testing | Vitest (unit + integration), Playwright (e2e per role), k6 (load) |

Open or proposed items (scoring edge cases, TD decisions) stay marked in `SPEC.md` and do not block scaffolding.

## Specification

The single build spec for Cursor (builder) and Claude (pull-request reviewer) is [SPEC.md](SPEC.md). Read it before picking up an issue.

Other documents:

- [CONTRIBUTING.md](CONTRIBUTING.md) — workflow, branches, issues and pull requests
- [SECURITY.md](SECURITY.md) — how to report a vulnerability, and the GitHub security baseline
- [AGENTS.md](AGENTS.md) — short guide for AI builders and reviewers
- [docs/user-guide/](docs/user-guide/) — end-user guides per role (in-repo; GitHub wiki can mirror later)
- [docs/sample-entries.csv](docs/sample-entries.csv) — sample entries import file (synthetic data only)

## Status

Milestone **V0.1 - Scaffolding & Auth** is in progress. The TypeScript monorepo skeleton (shared schemas, Fastify API, React PWA) is in place, with SQLite (WAL), numbered migrations and backup/restore for the V0.1 tables.

## Workspace layout

```
packages/
  shared/   Zod schemas and shared TypeScript types (@tcs/shared)
  server/   Fastify API + static PWA hosting (@tcs/server)
  web/      React + Vite PWA (@tcs/web)
```

## Quickstart

Requires **Node.js 22+** (see `.nvmrc`).

### Local development

```bash
npm install
npm run dev
```

`npm run dev` builds `@tcs/shared`, then runs:

- Fastify API on `http://127.0.0.1:8080` (`GET /api/v1/health`)
- Vite PWA on `http://127.0.0.1:5173` (proxies `/api` to the server)

For local API data, set `TCS_DATA_DIR` (for example `TCS_DATA_DIR=./data npm run dev`).

### Production-style local build

```bash
npm run build
TCS_DATA_DIR=./data npm start -w @tcs/server
```

The server listens on `PORT` (default `8080`), serves `GET /api/v1/health`, and hosts the built PWA from `packages/web/dist` with SPA fallback. Set `TCS_DATA_DIR` to a writable directory (default `/data` matches the container). On start the server opens SQLite in WAL mode, runs numbered migrations (with a pre-migration backup when upgrading), and can snapshot to `TCS_BACKUP_DIR` when that is set.

```bash
TCS_DATA_DIR=./data npm run backup
TCS_DATA_DIR=./data npm run restore -- ./data/backups/<timestamp>
```

If the server is running, restore leaves a request in the data directory and the server applies it, so `docker compose exec` does not stop the container. If the server is stopped, restore runs immediately.


### Checks

```bash
npm run lint
npm run typecheck
npm test
```

### Docker

```bash
# TODO(V0.1 / Issue #2): build and run the single container
docker compose up --build
```

Configuration is by environment variables, for example `PORT` (default `8080`), `TCS_ADMIN_PASSWORD` (System Admin password) and `TCS_DEMO_MODE` (`true`/`false`). See SPEC.md section 2.3.

## Test data and privacy

Use synthetic data only. Never commit real rider names, CSA IDs or any national ID numbers. National ID numbers are never stored by the app.

## Licence

Copyright 2026 superbole. Licensed under the Apache License 2.0; see [LICENSE](LICENSE).
