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

- [GitHub milestones](https://github.com/superbole/track-cycling-system/milestones) and [open issues](https://github.com/superbole/track-cycling-system/issues) — planning and backlog (see also `NEXT.md` and `BACKLOG.md`)
- [CONTRIBUTING.md](CONTRIBUTING.md) — workflow, branches, issues and pull requests
- [SECURITY.md](SECURITY.md) — how to report a vulnerability, and the GitHub security baseline
- [AGENTS.md](AGENTS.md) — short guide for AI builders and reviewers
- [docs/user-guide/](docs/user-guide/) — end-user guides per role (in-repo; GitHub wiki can mirror later)
- [docs/sample-entries.csv](docs/sample-entries.csv) — sample entries import file (synthetic data only)

## Status

Milestone **V0.1 - Scaffolding & Auth** is in progress. The TypeScript monorepo skeleton (shared schemas, Fastify API, React PWA), the single Docker image / compose setup, and SQLite (WAL) with numbered migrations and backup/restore for the V0.1 tables are in place.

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

Local npm scripts use `./data` (inside `packages/server`) when `TCS_DATA_DIR` is unset. The container default remains `/data`. The `dev`, `start`, `backup` and `restore` scripts also run in the Windows command prompt and PowerShell; only the way to set a variable differs there, for example `set TCS_DATA_DIR=C:\tcs-data` or `$env:TCS_DATA_DIR = "C:\tcs-data"` on its own line first.

### Production-style local build

```bash
npm run build
TCS_DATA_DIR=./data npm start -w @tcs/server
```

The server listens on `PORT` (default `8080`), serves `GET /api/v1/health`, and hosts the built PWA from `packages/web/dist` with SPA fallback. Set `TCS_DATA_DIR` to a writable directory for a custom data path (SPEC.md 2.3 default is `/data`). On start the server opens SQLite in WAL mode, runs numbered migrations (with a pre-migration backup when upgrading), and can snapshot to `TCS_BACKUP_DIR` when that is set.

```bash
npm run backup
npm run restore -- ./data/backups/<timestamp>
```

If the server is running, restore leaves a request in the data directory and the server applies it, so `docker compose exec` does not stop the container. If the server is stopped, restore runs immediately. Every restore prints the active tokens with official name and roles for the System Admin to check.


### Checks

```bash
npm run lint
npm run typecheck
npm test
```

### Docker

One image runs the API and the built PWA. Persistent data lives on the named volume `tcs-data` mounted at `/data` (SPEC.md 2.3, 2.4, 9.4). Secrets stay out of the image; pass them at runtime.

```bash
cp .env.example .env
# Edit .env as needed. Leave TCS_ADMIN_PASSWORD unset until admin login is needed.

docker compose up --build -d
curl -sS http://127.0.0.1:8080/api/v1/health
```

Stop without deleting data:

```bash
docker compose down
```

Data survives restarts and image rebuilds because it is on the `tcs-data` volume. To remove the container **and** the volume (wipes local data):

```bash
docker compose down -v
```

Useful commands:

```bash
docker compose logs -f tcs
docker compose exec tcs sh
docker compose build --no-cache
```

For a USB or second-disk backup, set `TCS_BACKUP_HOST_DIR` to the host mount, set `TCS_BACKUP_DIR=/backup`, and give that host path write access to uid `10001`. See `docs/user-guide/sysadmin.md`.

Configuration is by the environment variables in SPEC.md section 2.3 (see `.env.example`): `TCS_MODE`, `PORT`, `TCS_DATA_DIR`, `TCS_ADMIN_PASSWORD`, `TCS_DEMO_MODE`, `TCS_PUBLIC_URL`, `TCS_BACKUP_DIR`, `TCS_TRUST_PROXY`, `TCS_SESSION_SECRET`.

## Test data and privacy

Use synthetic data only. Never commit real rider names, CSA IDs or any national ID numbers. National ID numbers are never stored by the app.

## Licence

Copyright 2026 superbole. Licensed under the Apache License 2.0; see [LICENSE](LICENSE).
