# System Admin & Deployment Guide

**Status:** V0.1 deployment, backup CLI, System Admin login, first-run setup, demo role switcher, and audit log are documented.  
**Spec:** SPEC.md sections 2.2–2.6, 5.4–5.5, 8.3, 9.4.

## What this role does

Laptop and cloud ops outside race-day roles: first setup, admin login, demo mode, backup/restore, wipe, audit log. Not a trackside officiating role.

SPEC.md 9.4 describes Docker Compose on a cloud host or race laptop. Options 3 (Raspberry Pi) and 4 (Termux) are **experimental** until the maintainer accepts them as supported deployment paths.

## Sign in

1. Set `TCS_ADMIN_PASSWORD` in the environment (admin login returns 503 if unset or empty).
2. Open `/admin/login` and sign in with that password.
3. From `/admin`, open first-run setup, the audit log, or (when enabled) the demo role switcher.

Failed admin attempts are rate-limited (slowed, not locked out). After 10 failures from one IP in a minute, further attempts wait about one second before the password is checked. A wrong guess then returns 429; a correct password still signs in. At most eight password checks wait in line; extra attempts return 429. Client IP from forwarded headers is trusted only when `TCS_TRUST_PROXY` names the reverse proxy (SPEC.md 5.4). A System Admin session lasts 12 hours. Successful logins, failed logins (except already rate-limited floods), and logouts are written to the audit log.

## Environment variables

Source of truth: SPEC.md 2.3 and `.env.example`. Secrets never go in the image, the repo, or logs.

| Variable | Purpose | Default |
|---|---|---|
| `TCS_MODE` | `cloud` or `local` | `local` |
| `PORT` | HTTP listen port (compose publishes host `${PORT:-8080}` → container `8080`) | `8080` |
| `HOST` | Bind address (container/runtime) | `0.0.0.0` |
| `TCS_DATA_DIR` | SQLite file, backups, signing key | `/data` in Docker; local npm scripts use `./data` when unset |
| `TCS_ADMIN_PASSWORD` | System Admin password | unset → admin login disabled |
| `TCS_DEMO_MODE` | Enabled only when exactly `true`; any other value is off | `false` |
| `TCS_PUBLIC_URL` | URL encoded into QR codes; must be the address of the device that runs the meeting | required at setup |
| `TCS_BACKUP_DIR` | Second backup location on a different disk (e.g. USB at `/backup`) | unset → warning in `local` mode |
| `TCS_BACKUP_HOST_DIR` | Compose-only: host path bind-mounted at `/backup` | `./.tcs-backup-unused` |
| `TCS_TRUST_PROXY` | Reverse proxy whose forwarded client IP is trusted | unset → ignore forwarded headers |
| `TCS_SESSION_SECRET` | Signs session cookies | generated and stored under `TCS_DATA_DIR` if unset |
| `TCS_COOKIE_SECURE` | Session cookie `Secure` flag (`true`/`false` or `1`/`0`) | `true` in cloud mode and when `TCS_PUBLIC_URL` is `https://`; see Session cookies below |
| `TCS_SAMPLE_ENTRIES_CSV` | Readable path served by `GET /api/v1/entries/sample.csv` | `docs/sample-entries.csv` in the repo or image when unset |

Copy `.env.example` to `.env` for compose. Never commit `.env`.

The server refuses to start when the resolved sample CSV path is missing. If `TCS_SAMPLE_ENTRIES_CSV` is set but the file does not exist, startup fails immediately (no fallback to the default path). The Docker smoke check verifies `docs/sample-entries.csv` is present in the production image.

### Session cookies (`TCS_COOKIE_SECURE`)

Session cookies are HttpOnly and SameSite=Strict. They also carry the `Secure` attribute by default, except local plain HTTP (SPEC.md 5.2).

- **Default on:** cloud mode (`TCS_MODE=cloud`) and any deployment whose `TCS_PUBLIC_URL` is `https://`.
- **Default off:** `TCS_MODE=local` with `TCS_PUBLIC_URL` unset or `http://`, so isolated LAN / `localhost` sessions work without TLS. Override with `TCS_COOKIE_SECURE=true` once HTTPS is in front of the app.
- **Fail closed:** unknown values are rejected at startup. `TCS_COOKIE_SECURE=false` is refused when `TCS_MODE=cloud`. The server does not currently refuse non-Secure cookies just because the host looks public while `TCS_MODE=local`.
- **Local plain HTTP only:** `TCS_COOKIE_SECURE=false` is permitted only on an isolated venue LAN or `localhost` where local HTTPS is not configured. Browsers drop `Secure` cookies over plain HTTP, so a local dry-run without TLS needs the override (or the local-HTTP default when `TCS_PUBLIC_URL` is unset or `http://`).
- **Prefer local HTTPS** (SPEC.md 2.5 and Local HTTPS below) so `Secure` stays on. Never set `TCS_COOKIE_SECURE=false` on a public, cloud, or internet-facing host.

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
- Automatic snapshots: every 15 minutes while a meeting is open, after every sign-off, and before upgrades; kept under `$TCS_DATA_DIR/backups` (last 48, plus the one `./tcs update` took before the last update). Snapshots use SQLite's online backup API so they stay consistent in WAL mode.
- Each backup bundle includes the SQLite snapshot, the QR signing key and the session secret (file mode 600). Prefer an encrypted USB for the second copy.

### Manual backup / restore

```bash
# Host (local npm): default data dir ./data
npm run backup
npm run restore -- ./data/backups/<timestamp>

# Docker
docker compose exec tcs npm run backup
docker compose exec tcs npm run restore -- /data/backups/<timestamp>
```

If the server is running, restore leaves a request in the data directory and the server applies it (so `docker compose exec` does not need to stop the container). If the server is stopped, restore runs immediately.

The current restore CLI always prints the active tokens (id, official name and roles) after restore, so you can check them before officials log in. SPEC.md 2.4 requires that list when the replaced database is unavailable; printing it on every restore is the extra behaviour in the running code and in README.md.

**If a restore was interrupted** (for example a power cut), the app may start with an empty database. It then writes `WARNING: a restore was interrupted and the database is empty` to the log on every start (`docker compose logs tcs`). **Admin home** and **First-run setup** show a warning too, until the data is back. Enter nothing yet. The warning in the log names the backup taken just before the restore: run the restore command with that backup to get everything back, then restore the backup you wanted in the first place. The old data is also in the `tcs.sqlite.replaced-…` file in the data directory. Once all is well, delete that file, because it holds rider names; a laptop wipe deletes it too.

Revocations from the database being replaced are carried over so revoked tokens stay revoked.

### Updating and rolling back

Update the race laptop **only at home, while online, during setup. Never at the track.** Run these in the folder with `compose.yaml`:

```bash
./tcs update            # newest stable release (or: beta, 1.2.0, --build for this folder)
./tcs rollback          # back to the version from before the update
./tcs status            # which versions are installed
```

- `./tcs update` downloads first, takes a backup, then switches. If the download or the backup fails, nothing changes. The old version stays installed, so a rollback needs no internet.
- `./tcs rollback` keeps all data when the update did not change the database. Running it again goes forward to the newer version.
- **When the update changed the database,** the older version cannot read it. `./tcs rollback` then stops, changes nothing, and tells you so. `./tcs rollback --restore-data` goes ahead: it puts back the backup from just before the update. Anything entered since the update is gone from the app, but it is kept in a new backup. Everyone signs in again with the QR codes they already have.
- An older version refuses to start on a database from a newer one, and refuses to restore a newer backup. Keep the spare laptop on the same version as the race laptop.
- After an update, check Admin home, open the live screen, and do a practice race before you pack the laptop.

### Backup warnings on Admin home

Admin home (`/admin`) shows a red **Backup warning** box when backups are not safely on the second disk. The server checks at start-up, after every automatic or sign-off backup, and after **Back up now**. The state is kept in memory, so it resets when the server restarts and is re-checked at once.

| Warning | Meaning | What to do |
|---|---|---|
| `TCS_BACKUP_DIR` is unset (local mode only) | Backups exist only on the laptop; losing the laptop loses them. | Set `TCS_BACKUP_DIR` to the second disk and restart. |
| `TCS_BACKUP_DIR` is missing | The folder does not exist (USB not plugged in or not mounted). The app does not create it. | Plug in and mount the drive, then tap **Back up now**. |
| Secondary backup copy failed | The copy to the second disk raised an error (full, read-only, permissions). | Read the message, fix the disk, then tap **Back up now**. |
| `TCS_BACKUP_DIR` is on the same disk as `TCS_DATA_DIR` | Both copies would be lost together. | Use a different physical disk. |
| Automatic backup failed | Even the local snapshot failed. | Check free space and the server log, then tap **Back up now**. |
| Could not read backup status | Admin home could not ask the server. | Reload; check the server is running. |

The warning clears after the next backup that reaches the second disk. Tap **Back up now** on Admin home to try at once; the same box shows when the last backup and the last second-disk copy were made. A backup made with `npm run backup` is just as good, but it runs outside the server, so it does not clear the warning. Treat any warning as a stop-and-fix before race day.

### Restore drill on a spare laptop

Run this at the dry run, before race day, with the real spare laptop and the real second disk. Use synthetic or test meeting data only.

1. On the main laptop, open Admin home and confirm there is no backup warning. Make a small change, then tap **Back up now** and check that **Last copy on the second disk** shows the time just now.
2. Unplug the second disk and plug it into the spare laptop. Confirm the newest bundle folder (a UTC timestamp) holds `tcs.sqlite`, `qr_signing_key`, `session_secret` and `manifest.json`.
3. On the spare, install the app as in Option 2 below, with the **same `TCS_PUBLIC_URL`** (the same address and port) and the spare's **own** local CA already trusted on the phones (see Local HTTPS, step 10). Start it once so `/data` exists, then stop it.
4. Restore the bundle: `npm run restore -- <path-to-bundle>` (Docker: mount the disk, then `docker compose exec tcs npm run restore -- /backup/<timestamp>`).
5. Start the server and check:
   - Meetings, entries and start lists match the last backup (at most 15 minutes older than the failure).
   - The restore printed the list of active tokens. Check it against the officials you expect and revoke anyone who should no longer have access.
   - Previously revoked tokens are still revoked.
   - Old browser sessions are ended; officials sign in again.
   - Signing key: an official re-scans an **existing printed QR code** on their phone and gets in. This works only because the bundle carries `qr_signing_key` and the address is unchanged. If `TCS_PUBLIC_URL` differs, print new QR codes instead.
6. Record the date, the bundle used, and anything that failed. Fix it before race day.

### Lost or stolen laptop

The old signing key may be in someone else's hands, so no old QR code can be trusted (SPEC.md 2.4). Restore the data, but with a **new** signing key, and re-issue every QR code.

Use `restore --new-key`. It restores the bundle, then replaces `qr_signing_key` and `session_secret` with new ones. The normal restore (without `--new-key`) keeps the bundle's keys, so existing QR codes still work.

1. Prepare the replacement laptop as in the restore drill, but do not start the server.
2. Make sure the server is **stopped**. `--new-key` refuses to run while the server holds the data directory.
3. Restore the latest bundle with a new key:
   - Local: `npm run restore -- <bundle> --new-key`
   - Docker: `docker compose run --rm tcs npm run restore -- /backup/<timestamp> --new-key`

   The command asks you to type `new key` to confirm (add `--yes` to skip the prompt in a script). Only someone with shell access to the laptop can run it, and the restore is recorded in the audit log (`backup.restore`, with `newKey: true`). Revoked tokens stay revoked. If `TCS_SESSION_SECRET` is set, it overrides the stored session secret at start-up, so change that value as well.
4. Start the server. Every old QR code now fails signature checks and every session is invalid. Sign in as System Admin, issue a new QR code for every official, and print them. Hand out the new codes and destroy the old paper.
5. Change `TCS_ADMIN_PASSWORD` if the stolen laptop held it.
6. Take a fresh backup (`npm run backup`) so the second disk holds the new keys.

### Second-disk (USB) backups with Docker

1. Mount and encrypt the drive on the host.
2. Give the container user write access: `sudo chown 10001:10001 /mnt/usb-backup` (image runs as uid `10001`).
3. In `.env` set `TCS_BACKUP_HOST_DIR` to that host path and `TCS_BACKUP_DIR=/backup`.
4. Recreate: `docker compose up -d`. Confirm copies appear under the USB path.

## Demo mode

- Enable only for demos: `TCS_DEMO_MODE=true` (exact string; anything else is off).
- Sign in as System Admin, then use the demo banner on `/admin` or `/admin/setup` to open any official role screen without scanning.
- Every switch (including back to System Admin) is audited. The underlying session stays System Admin.
- Turn it off at real events. The pilot uses QR codes on officials' phones.
- When demo mode is off, demo API endpoints return 404. Non-admin sessions always get 403 on demo endpoints.

## Common admin tasks

### First setup

- [ ] Copy `.env.example` to `.env` and set only the values you need.
- [ ] Set `TCS_PUBLIC_URL` to the address officials will open (cloud HTTPS URL, or local HTTPS name/IP).
- [ ] Set `TCS_ADMIN_PASSWORD` and start with one of the options below.
- [ ] Sign in at `/admin/login`, then open `/admin/setup`.
- [ ] Create the meeting, add the first official (normally the Race Secretary) and generate their QR code. They do the rest: the System Admin only creates the meeting and first official; the Race Secretary continues the setup (entries, programme, start lists) from their own login.
- [ ] On step 3, "Hand out the login", pick whichever suits: **Print** the QR code, **Copy link** (a "Copied" note confirms) to send the login link, or **Open on this device** to open the link in a new tab. Printing is optional; the QR and link are already on screen.

**Warning:** "Open on this device" signs this browser in as that official. Use a private window if you want to stay signed in as System Admin. The same two buttons appear next to every login code on the Officials page; they do not print.

Admin home also links to the **Branding** screen of each meeting, where you can set the event name, logo, colours and sponsors if the Race Secretary has not.

### When something fails

Errors on forms (admin sign-in, the officials editor, QR actions, entries and records import, record lock and mapping) appear **inline next to the button or form that caused them**, not at the top of the page. A failed QR action shows under that official's card.

### Local HTTPS (multi-device at a venue)

Phone cameras need a secure context to scan QR codes in-app (SPEC.md 2.5).

`compose.yaml` includes an optional **Caddy** sidecar (profile `https`, config in `deploy/Caddyfile`). It terminates TLS with Caddy's local CA (`tls internal`) and proxies to the app on the compose network. Caddy's CA and certificate keys live on their own volume (`tcs-caddy-data`), not on `tcs-data`; the app never reads them. No keys or certificates are committed to the repo.

1. At home, set in `.env`:
   ```
   TCS_HTTPS_HOSTS=tcs.local, 192.168.10.1   # laptop LAN name and IP
   TCS_HTTPS_IP=192.168.10.1                 # the IP on its own, for phones that open it by IP
   TCS_PUBLIC_URL=https://tcs.local          # address encoded in the QR codes
   ```
   Give the laptop a fixed LAN IP (or DHCP reservation) so the certificate stays valid.
2. Start with `docker compose --profile https up -d`. Caddy listens on 443 (port 80 redirects to HTTPS). Check both `https://tcs.local/api/v1/health` and `https://192.168.10.1/api/v1/health` (your IP) from another device. If only the IP fails, `TCS_HTTPS_IP` is missing or wrong.
3. Export the local root certificate: `docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./tcs-root.crt`. This is the **public** certificate only; share it by USB or a local file share. Never copy `root.key`.
4. Install `tcs-root.crt` on each official's phone once, at home or the briefing, never mid-race:
   - **Android:** Settings → Security (or Security & privacy) → More security settings → Encryption & credentials → Install a certificate → **CA certificate** → choose the file (accept the warning).
   - **iPhone:** open the file (AirDrop/Files/local link) → Settings → "Profile Downloaded" → Install. Then Settings → General → About → Certificate Trust Settings → enable full trust for the Caddy local CA.
5. Name resolution: `tcs.local` needs mDNS on the venue LAN (iPhones support it; some Android versions do not). If it fails, set `TCS_PUBLIC_URL` to `https://` plus the laptop IP, which must also be in `TCS_HTTPS_HOSTS` and `TCS_HTTPS_IP`, and print new QR codes.
6. Cloud pilots use the provider's normal HTTPS certificate; no phone CA install needed, and the `https` profile is not used.
7. Fallback: the phone's built-in camera app opens the QR login link; the certificate must still be trusted for a clean login.
8. `TCS_TRUST_PROXY` is optional: forwarded client IPs are only trusted if you set it to Caddy's address on the compose network. Leave it empty if unsure.
9. If the laptop IP or name changes, update `TCS_HTTPS_HOSTS`, `TCS_HTTPS_IP` and `TCS_PUBLIC_URL`, restart, and print new QR codes.
10. **Spare laptop:** each laptop's Caddy makes its own certificate authority, so phones that trust the main laptop do not trust the spare. At home, start the spare once with the `https` profile, export its `root.crt` as in step 3, and install **both** certificates on every phone.
11. **Lost or stolen laptop:** whoever has it also has its certificate authority key. Ask every official to remove that laptop's certificate from their phone.

Without the `https` profile the app serves plain HTTP on port `8080`. If the venue provides a real domain with a publicly trusted certificate, use that in place of the local CA (no phone setup).

Until TLS is in front of the app, phones can still reach `http://<lan-ip>:8080` for a dry-run of health and page load. In-app camera QR scan needs HTTPS. Plain HTTP on an isolated LAN also needs `TCS_COOKIE_SECURE=false` (or the local-HTTP default) so session cookies stick; prefer finishing local HTTPS instead (see Session cookies above).

`localhost` is a secure context in browsers, so a solo phone opening `http://localhost:<port>` does **not** need a TLS certificate (see Option 4). The same plain-HTTP cookie rule applies.

### Move a meeting from the cloud to the race laptop (setup bundle)

One device runs a meeting; there is no two-way sync (SPEC.md 2.6). Do this once, at home, before race day.

1. **Export on the cloud server.** Signed in as System Admin, call `GET /api/v1/meetings/{id}/setup-bundle` and save the JSON. It holds the meeting, categories, officials and roles, riders and entries, programme, start lists, records and branding (event name, colours, logo, sponsors). It never holds QR tokens, sessions, signing keys or the audit log.
2. **Preview on the laptop.** Sign in as System Admin on the laptop and `POST` the file to `/api/v1/setup-bundle/import?dry_run=true`. The answer lists, for each section, how many rows would be added, changed, removed or left alone. Nothing is written. Leaving out `dry_run` is also a preview.
3. **Apply.** Once the preview looks right, send the same file with `dry_run=false`. The reply shows what changed, and the import is written to the audit log.
4. **Generate QR codes on the laptop, after the import.** Each QR contains the laptop's address and is signed with the laptop's key, so cloud QR codes will not work there.

Things to know:

- Import is **refused** (`409 import_refused_race_started`) once any race in the meeting on the laptop has gone past `start_list`, or if the bundle itself contains such a race. Race results are not part of a bundle.
- Entries, races, start lists and records for the meeting are replaced with the bundle's. Categories, riders and officials are added or updated, never deleted; officials on the laptop that are not in the bundle are left as they are (the preview warns you).
- Race Secretary, PC and Race Director may also run the export and import for their own meeting; System Admin is needed for first setup, when the meeting does not yet exist on the laptop.
- Re-importing the same bundle is safe: the preview then shows no changes.

### Audit and wipe

- [x] Open `/admin/audit` while signed in as System Admin to read the append-only audit log (who, what, when, before/after, reason). Other roles get 403; signed-out callers get 401.
- [x] Filter by action, entity, meeting, race and time, then select **Apply**. Action and entity must match exactly; the fields suggest values already seen on the page. Times are UTC, as in the table: South African time minus two hours. **Older** and **Newer** move through the log, 50 entries at a time.
- [x] `GET /api/v1/admin/audit` takes the same filters, plus `entity_id` and `actor_role`.
- [x] Audit rows cannot be edited or deleted in the app; only a full laptop wipe removes them (with the database file).

Laptop wipe (**Wipe this laptop** at the bottom of Admin home):

- [x] Select **Wipe this laptop…**, type `WIPE THIS LAPTOP`, enter the System Admin password again, then select **Wipe everything**. You re-enter the password even though you are signed in, so an unattended laptop cannot be wiped by someone passing by.
- [x] A wrong phrase or password removes nothing and says so. Wrong passwords are written to the audit log and count toward the login limit (10 in a minute). After that each try is slower, but the correct password still works. No other role can see or use the wipe.
- [x] If the screen says the wipe was not confirmed, reload it and check what is left before trying again.
- [x] The wipe removes the database including the audit log, `/data/backups`, all sessions and the signing keys (QR signing key and session secret). Every QR code issued before the wipe stops working and everyone, including you, is signed out.
- [x] The new audit log starts with one `admin.wipe` entry.
- [x] The screen then lists what was removed and what the app cannot reach, which you must wipe yourself: the copies in `TCS_BACKUP_DIR` (the USB or second disk) and any cloud copy.
- [x] After a wipe the server shuts down so it can create new keys. The Docker Compose setup restarts it (`restart: unless-stopped`); if you run it by hand, start it again.
- [ ] Never wipe mid-meeting without a restore plan. Export results first (retention: SPEC.md 8.2).

The same wipe through the API (use your own session cookie):

```bash
curl -X POST http://localhost:8080/api/v1/admin/wipe \
  -H "Content-Type: application/json" -H "Cookie: tcs_session=<your session>" \
  -d '{"confirm":"WIPE THIS LAPTOP","password":"<TCS_ADMIN_PASSWORD>"}'
```

`docker compose down -v` also removes the named volume, but it does not tell you about other copies.

## Secrets

Never put passwords, session secrets or signing keys in the image, the repo or logs. Keys live under `TCS_DATA_DIR` with restrictive file mode.

---

## Deployment options

Pick one. Options 1–3 use the same Docker image and `compose.yaml`. Option 4 runs the Node.js server directly (no Docker). Options 3 and 4 are experimental (see status note at the top).

| Option | Best for | Multi-device? | Needs TLS cert? |
|---|---|---|---|
| 1. Cloud pilot | Remote demos, staging | Yes (provider HTTPS) | Provider cert |
| 2. Local venue laptop | Race day with a laptop | Yes (venue Wi-Fi) | Local CA / Caddy on the host |
| 3. Raspberry Pi + travel router (experimental) | Portable venue server | Intended for many phones; load not yet tested | Local CA / Caddy on the host |
| 4. Solo Android (Termux, experimental) | One-phone offline demo | No (same phone only) | No (`localhost`) |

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

**Hidden and backup files.** The app answers 404 for hidden files (except `/.well-known/`) and for database, backup, archive, log and `.env` files. If you run your own proxy in front of it, add the same rule there, so a mistake in the proxy's own folders cannot expose them either.

nginx:

```nginx
autoindex off;
location ~ /\.(?!well-known(/|$)) { return 404; }
location ~* \.(db|sqlite3?|sql|bak|old|dump|tar|tgz|gz|zip|env|log)$ { return 404; }
```

Caddy:

```caddyfile
@private {
	path_regexp (?i)(/\.|\.(db|sqlite3?|sql|bak|old|dump|tar|tgz|gz|zip|env|log)$)
	not path /.well-known/*
}
respond @private 404
```

Keep backups out of any folder a web server publishes. The app writes them to `/data/backups` and `TCS_BACKUP_DIR`, readable only by its own user (file mode `0600`). If you copy a backup somewhere by hand, run `chmod 600` on it.

Useful commands:

```bash
docker compose logs -f tcs
docker compose down          # keep data
docker compose down -v       # wipe volume (destructive)
```

### Option 2: Local venue laptop (Docker / Compose)

Offline-capable race laptop. Same compose file; update only at home while online, see [Updating and rolling back](#updating-and-rolling-back). Never update at the track.

```bash
cp .env.example .env
# Set at least:
#   TCS_MODE=local
#   TCS_ADMIN_PASSWORD=...
#   TCS_PUBLIC_URL=https://tcs.local   # or https://<laptop-lan-ip>
#   TCS_HTTPS_HOSTS=tcs.local, 192.168.10.1
#   TCS_HTTPS_IP=192.168.10.1
#   TCS_BACKUP_HOST_DIR=/mnt/usb-backup
#   TCS_BACKUP_DIR=/backup
#   TCS_DEMO_MODE=false

docker compose --profile https up --build -d
curl -sS http://127.0.0.1:8080/api/v1/health
```

1. Local HTTPS is the Caddy `https` profile above.
2. Connect the laptop to venue Wi-Fi (or run an access point). Phones join the same LAN.
3. Install the local CA on officials' phones before race day.
4. Confirm health at the dry run. QR login API is available (`POST /api/v1/auth/qr`); the phone login screen still lands with later UI work.
5. Keep a spare USB with recent backup bundles for the failure plan (SPEC.md 2.4).

Race-day failure: restore the latest bundle from `TCS_BACKUP_DIR` onto a spare laptop (see [Restore drill on a spare laptop](#restore-drill-on-a-spare-laptop)). Officials re-scan existing QR codes if `TCS_PUBLIC_URL` is unchanged; otherwise print new ones.

### Option 3: Portable Raspberry Pi + power bank + travel router (Docker / Compose)

**Experimental.** Pocket-sized venue server without a laptop. Runs the same Docker image on a Pi, powered by a USB power bank, with a small travel router for the officials' Wi-Fi.

The 50–100 phone target is SPEC.md item 23 (should, reliability goal) and the k6 load test in SPEC.md 8.5. Run it on the machine you will use ([load test](../load-test.md)): results from a fast laptop say nothing about a Pi. Prefer a **Pi 4 or Pi 5**. Pi Zero 2 W (512 MB RAM) can run the image on 64-bit OS, but treat it as a trial board only until the load test covers it.

**Why this shape:** the Pi holds state; the travel router provides a stable AP for many clients. Prefer this over an Android hotspot for multi-device meets (see the hotspot note under Option 4).

Suggested kit:

- Raspberry Pi 4 or 5 (Pi Zero 2 W only as an untested small-footprint trial) with 64-bit Raspberry Pi OS
- High-endurance microSD (or USB SSD on Pi 4/5)
- USB-C power bank that can sustain the Pi under load
- Travel router in AP mode (dedicated SSID for the meeting)
- Optional: encrypted USB stick for `TCS_BACKUP_HOST_DIR`

Steps:

1. Install Docker Engine and the Compose plugin on the Pi (`docker compose version` should work).
2. Clone or copy this repository onto the Pi.
3. Configure `.env` as in Option 2 (`TCS_MODE=local`, `TCS_PUBLIC_URL` = `https://` + Pi LAN name or IP on the travel-router network, after TLS is in front of 8080).
4. Build and start:

```bash
docker compose up --build -d
curl -sS http://127.0.0.1:8080/api/v1/health
```

5. Connect the travel router to the Pi (Ethernet into the router's LAN, or Wi-Fi client plus AP). Officials join the travel-router SSID only.
6. Install the local CA on phones; print QR codes after `TCS_PUBLIC_URL` is final (_TODO_ when QR issuance lands).
7. Disable unnecessary desktop services on the Pi; keep the box cool and powered for the whole meeting.
8. Mount the encrypted USB and set `TCS_BACKUP_HOST_DIR` / `TCS_BACKUP_DIR` as above.

Architecture note: use a 64-bit OS image so `node:22-bookworm` pulls `linux/arm64`. Prefer arm64 over 32-bit Pi installs.

### Option 4: Solo Android phone via Termux (fully offline, no hotspot)

**Experimental.** Run the **Node.js + SQLite server directly inside Termux** on one Android phone and open the PWA in Chrome on the **same** phone at `http://localhost:<port>`. No Docker, no Wi-Fi, no hotspot, no local TLS certificate.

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
4. `better-sqlite3` is a native module. The `clang` / `make` / `python` packages above are for the compile during `npm ci`. Prefer a 64-bit Android device.
5. Backups: point `TCS_BACKUP_DIR` at a second folder if you can (Termux home vs shared storage). Encrypted external storage is still recommended for anything beyond a throwaway demo.
6. This path is for **solo** use (server and client on one phone). It is not a substitute for Options 2 or 3 at a multi-official meeting.

#### Small club night via Android hotspot (not recommended)

Sharing a Termux server over an Android phone hotspot typically works only for a **small** group. A common practical cap is about **8–10 devices**; that figure is untested with this app. You then leave `localhost` and need real LAN HTTPS (local CA / camera rules) for QR scanning on other phones. **Raspberry Pi + travel router (Option 3) is strongly preferred** for multi-device events: higher client capacity, clearer network boundary, and the same Docker image as the laptop/cloud paths.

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
