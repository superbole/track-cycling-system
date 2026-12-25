# System Admin & Deployment Guide

**Status:** V0.1 deployment options documented; admin UI workflows fill in as features land.  
**Spec:** SPEC.md sections 2.2–2.6, 5.4–5.5, 8.3, 9.4.

## What this role does

Laptop and cloud ops outside race-day roles: first setup, admin login, demo mode, backup/restore, wipe, audit log. Not a trackside officiating role.

## Sign in

1. Set `TCS_ADMIN_PASSWORD` in the environment (admin login is disabled if unset).
2. Open the admin login screen and sign in with that password.
3. Demo mode only works when `TCS_DEMO_MODE=true` **and** you are signed in as System Admin.

Failed admin attempts are rate-limited (slowed, not locked out). Client IP from forwarded headers is trusted only when `TCS_TRUST_PROXY` names the reverse proxy (SPEC.md 5.4).

## Environment variables

Source of truth: SPEC.md 2.3 and `.env.example`. Secrets never go in the image, the repo, or logs.

| Variable | Purpose | Default |
|---|---|---|
| `TCS_MODE` | `cloud` or `local` | `local` |
| `PORT` | HTTP listen port (compose publishes host `${PORT:-8080}` → container `8080`) | `8080` |
| `HOST` | Bind address (container/runtime) | `0.0.0.0` |
| `TCS_DATA_DIR` | SQLite file, backups, signing key | `/data` in Docker; local npm scripts use `./data` when unset |
| `TCS_ADMIN_PASSWORD` | System Admin password | unset → admin login disabled |
| `TCS_DEMO_MODE` | `true` / `false` | `false` |
| `TCS_PUBLIC_URL` | URL encoded into QR codes; must be the address of the device that runs the meeting | required at setup |
| `TCS_BACKUP_DIR` | Second backup location on a different disk (e.g. USB at `/backup`) | unset → warning in `local` mode |
| `TCS_BACKUP_HOST_DIR` | Compose-only: host path bind-mounted at `/backup` | `./.tcs-backup-unused` |
| `TCS_TRUST_PROXY` | Reverse proxy whose forwarded client IP is trusted | unset → ignore forwarded headers |
| `TCS_SESSION_SECRET` | Signs session cookies | generated and stored under `TCS_DATA_DIR` if unset |

Copy `.env.example` to `.env` for compose. Never commit `.env`.

## Health check

```bash
curl -sS http://127.0.0.1:8080/api/v1/health
```

Expected JSON shape: `{ "status": "ok", "version": "...", "uptime": <seconds> }`.

The Docker image defines a `HEALTHCHECK` against the same path. Compose publishes host port `${PORT:-8080}` to container port `8080`.

## SQLite WAL, backups and restore

- The database uses SQLite **WAL** mode via `better-sqlite3` (SPEC.md 2.2). Foreign keys are on.
- Data lives on the named volume `tcs-data` at `/data` in Docker, or under `TCS_DATA_DIR` for bare Node.
- Numbered migrations run on start. Upgrades take an automatic pre-migration backup first.
- Automatic snapshots: every 15 minutes while a meeting is open, after sign-off (design review), and before upgrades; kept under `$TCS_DATA_DIR/backups` (last 48). Snapshots use SQLite's online backup API so they stay consistent in WAL mode.
- Each backup bundle includes the SQLite snapshot, the QR signing key and the session secret (file mode 600). Prefer an encrypted USB for the second copy.

### Manual backup / restore

```bash
# Host (local npm) — default data dir ./data
npm run backup
npm run restore -- ./data/backups/<timestamp>

# Docker
docker compose exec tcs npm run backup
docker compose exec tcs npm run restore -- /data/backups/<timestamp>
```

If the server is running, restore leaves a request in the data directory and the server applies it (so `docker compose exec` does not need to stop the container). If the server is stopped, restore runs immediately. Every restore prints the active tokens (official name and roles) for you to check before officials log in.

Revocations from the database being replaced are carried over so revoked tokens stay revoked. If the laptop was lost or stolen, restore with a **new** signing key and re-issue every QR code.

### Second-disk (USB) backups with Docker

1. Mount and encrypt the drive on the host.
2. Give the container user write access: `sudo chown 10001:10001 /mnt/usb-backup` (image runs as uid `10001`).
3. In `.env` set `TCS_BACKUP_HOST_DIR` to that host path and `TCS_BACKUP_DIR=/backup`.
4. Recreate: `docker compose up -d`. Confirm copies appear under the USB path.

## Demo mode

- Enable only for demos: `TCS_DEMO_MODE=true`.
- Requires System Admin sign-in. Lets you open each role screen without scanning.
- Every demo-mode role switch is audited. Turn it off (`false`) at real events. The pilot uses QR codes on officials' phones.

## Common admin tasks

### First setup

- [ ] Copy `.env.example` to `.env` and set only the values you need.
- [ ] Start with one of the options below.
- [ ] Create the meeting on the device that will run it (or import a setup bundle prepared in the cloud — SPEC.md 2.6).
- [ ] Add the Race Secretary as an official and print their QR code. They do the rest.
- [ ] Set `TCS_PUBLIC_URL` to the address officials will open (cloud HTTPS URL, or local HTTPS name/IP).

### Local HTTPS (multi-device at a venue)

Phone cameras need a secure context to scan QR codes in-app (SPEC.md 2.5).

1. At home: create a local CA with **mkcert**, or use **Caddy** `tls internal`.
2. Issue a certificate for the server's LAN name and IP (for example `tcs.local` and `192.168.10.1`).
3. Install the local CA on each official's phone once (Android: Settings → Security → Install certificate; iPhone: install profile, then enable full trust). Do this at home or briefing — never rely on mid-race install.
4. Cloud pilots use the provider's normal HTTPS certificate; no phone CA install needed.
5. Fallback: the phone's built-in camera app opens the QR login link; the certificate must still be trusted for a clean login.

`localhost` is a secure context in browsers, so a solo phone opening `http://localhost:<port>` does **not** need a TLS certificate (see Option 4).

### Audit and wipe

- [ ] Read the audit log (System Admin only).
- [ ] Wipe laptop data only with confirmation; never mid-meeting without a restore plan.
- [ ] Wipe `TCS_BACKUP_DIR` (USB) and any cloud copy separately — the app lists what it cannot reach.

## Secrets

Never put passwords, session secrets or signing keys in the image, the repo or logs. Keys live under `TCS_DATA_DIR` with restrictive file mode.

---

## Deployment options

Pick one. Options 1–3 use the same Docker image and `compose.yaml`. Option 4 runs the Node.js server directly (no Docker).

| Option | Best for | Multi-device? | Needs TLS cert? |
|---|---|---|---|
| 1. Cloud pilot | Remote demos, staging | Yes (provider HTTPS) | Provider cert |
| 2. Local venue laptop | Race day with a laptop | Yes (venue Wi-Fi) | Local CA / Caddy |
| 3. Raspberry Pi + travel router | Portable venue server, 50–100 phones | Yes | Local CA / Caddy |
| 4. Solo Android (Termux) | One-phone offline demo | No (same phone only) | No (`localhost`) |

### Option 1: Cloud pilot (Docker / Compose)

Same image behind the provider's HTTPS. No phone CA setup.

```bash
cp .env.example .env
# Set at least:
#   TCS_MODE=cloud
#   TCS_ADMIN_PASSWORD=...   # choose a strong password; do not commit it
#   TCS_PUBLIC_URL=https://your.domain.example
#   TCS_TRUST_PROXY=<proxy address>   # if behind a reverse proxy
#   TCS_DEMO_MODE=false

docker compose up --build -d
curl -sS http://127.0.0.1:8080/api/v1/health
```

Point the provider (or Caddy/nginx) TLS termination at the published port. Officials open `TCS_PUBLIC_URL`. Data persists on volume `tcs-data`.

Useful commands:

```bash
docker compose logs -f tcs
docker compose down          # keep data
docker compose down -v       # wipe volume (destructive)
```

### Option 2: Local venue laptop (Docker / Compose)

Offline-capable race laptop. Same compose file; updates only at home while online (SPEC.md 9.4). Never update at the track.

```bash
cp .env.example .env
# Set at least:
#   TCS_MODE=local
#   TCS_ADMIN_PASSWORD=...
#   TCS_PUBLIC_URL=https://tcs.local   # or https://<laptop-lan-ip>
#   TCS_BACKUP_HOST_DIR=/mnt/usb-backup
#   TCS_BACKUP_DIR=/backup
#   TCS_DEMO_MODE=false

docker compose up --build -d
curl -sS http://127.0.0.1:8080/api/v1/health
```

1. Connect the laptop to venue Wi-Fi (or run an access point). Phones join the same LAN.
2. Install the local CA on officials' phones before race day (see Local HTTPS above).
3. Confirm health and a test QR login at the dry run.
4. Keep a spare USB with recent backup bundles for the failure plan (SPEC.md 2.4).

Race-day failure: restore the latest bundle from `TCS_BACKUP_DIR` onto a spare laptop. Officials re-scan existing QR codes if `TCS_PUBLIC_URL` is unchanged; otherwise print new ones.

### Option 3: Portable Raspberry Pi + power bank + travel router (Docker / Compose)

Pocket-sized venue server for **50–100 phones** without a laptop. Runs the same Docker image on a Pi 4, Pi 5, or Pi Zero 2 W (64-bit OS recommended), powered by a USB power bank, with a small travel router for the officials' Wi-Fi.

**Why this shape:** the Pi holds state; the travel router provides a stable AP for many clients. Prefer this over an Android hotspot for multi-device meets (see the hotspot note under Option 4).

Suggested kit:

- Raspberry Pi 4 / 5 (or Pi Zero 2 W for the smallest footprint) with 64-bit Raspberry Pi OS
- High-endurance microSD (or USB SSD on Pi 4/5)
- USB-C power bank that can sustain the Pi under load
- Travel router in AP mode (dedicated SSID for the meeting)
- Optional: encrypted USB stick for `TCS_BACKUP_HOST_DIR`

Steps:

1. Install Docker Engine and the Compose plugin on the Pi (`docker compose version` should work).
2. Clone or copy this repository onto the Pi.
3. Configure `.env` as in Option 2 (`TCS_MODE=local`, `TCS_PUBLIC_URL` = `https://` + Pi LAN name or IP on the travel-router network).
4. Build and start:

```bash
docker compose up --build -d
curl -sS http://127.0.0.1:8080/api/v1/health
```

5. Put the travel router on the same Ethernet/Wi-Fi bridge as the Pi (or use the Pi's Ethernet into the router's LAN). Officials join the travel-router SSID only.
6. Install the local CA on phones; print QR codes after `TCS_PUBLIC_URL` is final.
7. Disable unnecessary desktop services on the Pi; keep the box cool and powered for the whole meeting.
8. Mount the encrypted USB and set `TCS_BACKUP_HOST_DIR` / `TCS_BACKUP_DIR` as above.

Architecture note: use a 64-bit OS image so `node:22-bookworm` pulls `linux/arm64`. On rare 32-bit Pi installs, build time for native modules may be slower or unsupported — prefer arm64.

### Option 4: Solo Android phone via Termux (fully offline, no hotspot)

Run the **Node.js + SQLite server directly inside Termux** on one Android phone and open the PWA in Chrome on the **same** phone at `http://localhost:<port>`. No Docker, no Wi-Fi, no hotspot, no local TLS certificate.

**Why no Docker or TLS on localhost**

- Termux runs a normal Linux userland; the production path is `npm run build` then start `@tcs/server`, which already ships API + built PWA.
- Browsers treat `http://localhost` as a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts), so camera / PWA features that need a secure context work without installing a local CA.
- Docker is unnecessary overhead on a phone and is not required for this solo path.

**Android only.** iOS does not allow running a local Node.js + SQLite server in the same way, so this option is not available on iPhone.

Rough install (adjust as Termux packages change):

```bash
# In Termux
pkg update
pkg install nodejs-lts git clang make python

# Clone or copy the repo, then:
cd track-cycling-system
npm ci
npm run build

export TCS_MODE=local
export TCS_DATA_DIR="$HOME/tcs-data"
export TCS_DEMO_MODE=true          # convenient for a solo demo; turn off for real data
export TCS_ADMIN_PASSWORD='...'    # set a password; do not commit it
# TCS_PUBLIC_URL can be http://localhost:8080 for same-phone use

mkdir -p "$TCS_DATA_DIR"
npm start -w @tcs/server
```

Open Chrome on the same phone: `http://localhost:8080` (or the `PORT` you set). Health check: `curl -sS http://127.0.0.1:8080/api/v1/health` from a second Termux session.

#### Caveats (required reading)

1. **Disable Android battery optimization** for Termux (and any Termux:API helper). Otherwise the OS may kill or throttle the Node process when the screen locks.
2. **Enable a wake lock** so the CPU stays available: `termux-wake-lock` (from Termux:API). Release with `termux-wake-unlock` when finished.
3. Keep Termux in the foreground or as a persistent notification session during the demo; test screen-off behaviour before relying on it.
4. `better-sqlite3` is a native module — the `clang` / `make` / `python` packages above are for the compile during `npm ci`. Prefer a 64-bit Android device.
5. Backups: point `TCS_BACKUP_DIR` at a second folder if you can (Termux home vs shared storage). Encrypted external storage is still recommended for anything beyond a throwaway demo.
6. This path is for **solo** use (server and client on one phone). It is not a substitute for Options 2 or 3 at a multi-official meeting.

#### Small club night via Android hotspot (not recommended)

Sharing a Termux server over an Android phone hotspot can work for a **small** group only (~**8–10 devices** max on typical Android hotspot implementations). You then leave `localhost` and need real LAN HTTPS (local CA / camera rules) for QR scanning on other phones. **Raspberry Pi + travel router (Option 3) is strongly preferred** for multi-device events: higher client capacity, clearer network boundary, and the same Docker image as the laptop/cloud paths.

---

## Development quick reference (not race day)

Requires Node.js 22+ (see `.nvmrc`).

```bash
npm install
npm run dev
# API:  http://127.0.0.1:8080  (GET /api/v1/health)
# Vite: http://127.0.0.1:5173  (proxies /api to the server)

npm run build
TCS_DATA_DIR=./data npm start -w @tcs/server
```

## Screenshots

_TODO: admin login, demo role switch, backup/restore confirmation, wipe confirmation._
