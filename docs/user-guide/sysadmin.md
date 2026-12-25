# System Admin

**Status:** Skeleton — fill in as features land.  
**Spec:** SPEC.md sections 2.3–2.5, 5.4–5.5, 8.3, 9.4.

## What this role does

Laptop and cloud ops outside race-day roles: first setup, admin login, demo mode, backup/restore, wipe, audit log. Not a trackside officiating role.

## Sign in

1. Set `TCS_ADMIN_PASSWORD` in the environment (admin login disabled if unset).
2. Open the admin login screen and sign in with that password.
3. Demo mode only works when `TCS_DEMO_MODE=true` **and** you are signed in as System Admin.

## Common tasks

### First setup

- [ ] Copy `.env.example` to `.env` and set only the values you need (never commit secrets).
- [ ] Start with `docker compose up --build -d`. Data is stored on the `tcs-data` volume at `/data`.
- [ ] Create the meeting on the device that will run it (or import a setup bundle prepared in the cloud).
- [ ] Add the Race Secretary as an official and print their QR code. They do the rest.

### Demo mode

- [ ] Enable `TCS_DEMO_MODE=true` only for demos; turn it off at real events.
- [ ] Switch into each role screen without scanning; every switch is audited.

### Backup and restore

- [ ] Confirm automatic snapshots under `/data/backups`.
- [ ] Set `TCS_BACKUP_DIR` to an encrypted USB drive and confirm copies arrive there.
- [ ] After restoring onto a spare laptop, check the list of active tokens before officials log in.
- [ ] If the laptop was lost or stolen, restore with a new signing key and re-issue every QR code.
- [ ] Restore with `docker compose exec tcs npm run restore -- <backup-file>` when needed.
- [ ] Test restore before the dry run.

### Local HTTPS (race laptop)

- [ ] At home: mkcert or Caddy `tls internal`.
- [ ] Install the local CA on officials' phones before race day.
- [ ] Never rely on mid-race certificate install.

### Audit and wipe

- [ ] Read the audit log (System Admin only).
- [ ] Wipe laptop data only with confirmation; never mid-meeting without a restore plan.
- [ ] Wipe the USB backups and any cloud copy separately.

## Secrets

Never put passwords, session secrets or signing keys in the image, the repo or logs. Keys live under `/data` with restrictive file mode.

## Screenshots

_TODO_
