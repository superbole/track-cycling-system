# Track Cycling System — V1 Technical Specification

**Repository:** `superbole/track-cycling-system`
**Status:** Draft v0.1 — stack, packaging/live sync, auth & local HTTPS, and testing **Decided (24 Dec 2026)**; remaining items still under review
**Audience:** Cursor (builder) and Claude (pull-request reviewer). Both work from this file.
**Source of truth:** the Google Doc "Track Cycling System — Officials' App Notes", read in full on 24 Dec 2026 (last edited 24 Dec 2026, 22:43 SAST). Where this spec and the notes disagree, this spec wins once the maintainer approves it, and the notes stay as the history.

**How to read this spec**

- **Decided** means the maintainer settled it in the notes. Each such rule cites the date it was decided.
- **Proposed default** means a technical or minor behavioural choice the notes left open. It is a sensible default for the maintainer to approve or change. If you are building and find a proposed default that looks wrong, raise an issue; don't guess.
- **Open (TD)** means it waits on the Technical Director (TD) or the technical commissioner. None of these block V1 (see section 10).
- Version tags: **V1** = pilot / proof of concept, **EF** = end-Feb 2027 release (fixes the results problems from the 2026 SA nationals, at least for results), **Later** = after EF.
- Priority tags: **must**, **should**, **could**.
- **Design review** marks a change from the review of 24 Dec 2026, made before building #2–#8. It becomes decided when the maintainer merges it.

---

## 1. Project Overview & Version Scope

### 1.1 Purpose

The Track Cycling System officials' app lets track cycling officials record and show race results from their phones at the venue. **V1 is a pilot or proof of concept** whose job is to win buy-in from the officials and other role players before more money, tokens or time go into it (decided).

V1 facts that shape everything else (decided):

- **Events:** the standard Points Race, the standard Scratch Race, and the 1500m. The 1500m is a special kind of scratch race (a South African bunch race, not a time trial). Every category rides 1500 m, or as close to it as the track allows, and the 1500m has national records.
- **No timing hardware in V1.** Officials enter results on their phones: finishing order, sprint points, lap gains and losses, and the 1500m winner's time from a stopwatch.
- **Results output in V1 is the live screen only.** Printed or PDF result sheets and CSV exports are later features.
- **One package, two places:** one Docker container that runs the same way on a small cloud server (pilot and demos) and on a local race laptop with no internet.
- **Pilot timing:** no target event or date. Milestones move with readiness.

### 1.2 Feature scope table

| # | Feature | Version | Priority | Notes |
|---|---|---|---|---|
| 1 | Points Race, Scratch Race and 1500m as straight finals (one race per category or combined group) | V1 | must | Decided |
| 2 | Manual result entry on phones (no timing hardware) | V1 | must | Decided |
| 3 | Combined live screen for commentator and spectators | V1 | must | Decided |
| 4 | Signed QR-code login per official, bound to role and event, checked offline, revocable | V1 | must | Decided |
| 5 | Admin-only demo mode for an all-in-one laptop demo | V1 | must | Decided |
| 6 | CSV entries import with downloadable sample, plus add/edit rider form for day entries | V1 | must | Decided |
| 7 | Start lists with start positions set by the Race Secretary | V1 | must | Decided |
| 8 | Points Race scoring (5/3/2/1, final 10/6/4/2, +20/−20 laps, full final-lap order tiebreak) | V1 | must | Decided |
| 9 | Scratch Race and 1500m results (top 3, or every place in a combined race; winner's time required for 1500m) | V1 | must | Decided |
| 10 | Combined races scored as one race, split into original categories at the end | V1 | must | Decided |
| 11 | U23-within-Elite sub-classification data model (generated, never retyped) | V1 | should | Data in V1, display EF |
| 12 | All seven rider status codes: DNS, DNF, DSQ, WBC, REL, WD, DNQ | V1 | must | Decided 24 Dec |
| 13 | Race states as a simple dropdown enum, plus cancelled with reason | V1 | must | Decided 21 and 24 Dec |
| 14 | Provisional results public on the live screen until PC or Judge Referee signs off | V1 | must | Decided |
| 15 | Manual import of national records (Excel or CSV), 1500m record auto-flag with commissaire sign-off | V1 | must | Decided |
| 16 | Provincial records loaded the same way when available | V1 | should | Provincial sources still open |
| 17 | Server-side role permissions as in the 24 Dec matrix | V1 | must | Decided |
| 18 | Audit log of who changed which result or decision, and when | V1 | must | Viewable by System Admin only |
| 19 | Single Docker container, cloud and offline laptop; backup and restore | V1 | must | Decided |
| 20 | Bright-sunlight readable phone and big-screen layouts | V1 | must | Decided goal |
| 21 | CI on every PR; Docker image to GHCR on tagged release; staging deploy with scripted API/UI tests | V1 | must | Decided 24 Dec |
| 22 | Winner's time for Points Race and Scratch Race (optional) | V1 | could | Decided optional |
| 23 | Load test with 50–100 phones | V1 | should | Reliability goal |
| 24 | End-user guide per role and sysadmin guide | V1 | should | Needed before the dry run |
| 25 | Result sheets: PDF per event and per day; consistent titles, places, legends, sign-off block | EF | must | Fixes 2026 nationals problems |
| 26 | CSV/Excel and JSON exports | EF | must | |
| 27 | Club/province and licence (CSA ID) columns on result sheets (internal sheets only) | EF | should | |
| 28 | Record detail on sheets: previous record, holder, date, ratified | EF | should | Ratification status Later |
| 29 | Sprint-by-sprint points, laps gained/lost, laps down on result sheets | EF | should | |
| 30 | Status code legend printed on result sheets | EF | must | Codes themselves V1 |
| 31 | Gaps to winner on 1500m sheets | EF | could | Needs per-rider times |
| 32 | Linking riders across series rounds by CSA ID | Later | could | |
| 33 | Heats and finals (e.g. when fields exceed track limits) | Later | could | |
| 34 | ESP32 timing hardware, tape switches, firmware, timing simulator | Later | could | Deferred from V1 CI/CD, 24 Dec |
| 35 | Separate commentator and spectator views | Later | could | |
| 36 | Multi-judge sprint consensus | Later | could | Needs TD confirmation |
| 37 | Per-event permission overrides | Later | could | Parked for V2 |
| 38 | Automatic record fetching | Later | could | "Far-off need" |
| 39 | Personal bests | Later | could | Not tracked in V1, 24 Dec |
| 40 | Omnium classification (e.g. Day 4 of 2026 nationals) | Later | could | Unless the maintainer wants it for 2027 |
| 41 | Madison, Keirin, Elimination, Tempo, Match Sprint, Time Trial, Pursuits, Team events | Later | could | |

### 1.3 Explicitly out of scope for V1

1. **ESP32 hardware, firmware build, over-the-air firmware updates and the fake-ESP32 timing simulator** (deferred out of V1 CI/CD, 24 Dec).
2. **Heats** and qualifying rounds.
3. **PDF and CSV exports or printed result sheets.** The only exception is the downloadable sample entries CSV.
4. **Separate commentator and spectator views.** V1 has one combined live screen.
5. **Multi-judge sprint consensus.** In V1 one judge calls all four sprint places on a single form.
6. **Per-event permission overrides** (parked for V2).
7. **Automated record fetching.** Records are imported manually.
8. **Personal bests (PRs).**
9. Also not in V1: national ID numbers (never stored), omnium, and every discipline other than Points, Scratch and 1500m.

---

## 2. Architecture & Tech Stack

> **Decided (24 Dec 2026).** Stack, packaging, live sync, auth tokens, local HTTPS and test tooling below are approved. The notes also fixed: a PWA opened in the phone's mobile browser; signed QR login; one Docker package that runs on a cloud server and on a local laptop from day one; pilot on a small cloud server; local HTTPS solved before relying on the laptop at an event with no signal; a touchscreen laptop can act as the all-in-one demo device.

### 2.1 Overview

```
 Officials' phones (PWA)  ─┐
 Combined live screen     ─┼── venue Wi-Fi / LAN ──►  One Docker container
 Touchscreen laptop       ─┘                         ├─ Node.js API (REST) + SSE
                                                     ├─ React/Vite PWA static files
                                                     └─ SQLite (WAL) on a data volume
```

- **One container, one process, one port.** The same image runs in the cloud behind a normal HTTPS domain and on the race laptop.
- **Offline first at the track.** After home setup the laptop needs no internet. Nothing depends on a cloud service on race day.
- **Server holds all state.** Phones are thin clients; a phone that drops off Wi-Fi reloads state from the server when it reconnects.

### 2.2 Decided stack (24 Dec 2026)

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere (server and client), Node.js 22 LTS | One language, strong typing for the scoring rules, easy for AI builders and reviewers |
| Server | Fastify | Small, fast, well documented, schema validation built in |
| Validation | Zod schemas shared between server and client | One definition of each payload |
| Database | SQLite via `better-sqlite3`, **WAL mode**, foreign keys on | Zero admin, single file, fine for 50–100 phones, easy backup |
| Migrations | Numbered SQL migrations run automatically on start, after an automatic pre-migration backup | Safe upgrades and rollback |
| Frontend | React + Vite, installable PWA (service worker caches the app shell only, never results) | Mainstream, AI-friendly |
| Live updates | **Server-Sent Events (SSE)** with `Last-Event-ID` replay | One-way push is all the live screen and officials need; simpler than WebSockets through proxies; auto-reconnect built into browsers |
| Auth tokens | Signed tokens using **Ed25519** (`jose` library), public key on the laptop | Asymmetric signatures, small keys, offline verification |
| QR | Server renders QR images; phone scans with the camera (needs HTTPS) or with the phone's normal camera app, which opens the login link | Two ways in if in-app scanning fails |
| Container | Multi-stage `Dockerfile`, Node 22 slim base, **non-root user**, data in `/data` | Small, secure image |
| Local HTTPS | **Caddy** as a sidecar with its local CA (`tls internal`), or **mkcert** certificates installed on phones | Phone cameras need a secure context to scan QR codes |
| Tests | **Vitest** (unit + integration), **Playwright** (end-to-end per role), **k6** (load) | Decided 24 Dec 2026 |
| Lint / format | ESLint + Prettier, `tsc --noEmit` | CI checks |

### 2.3 Configuration (environment variables)

| Variable | Purpose | Default |
|---|---|---|
| `TCS_MODE` | `cloud` or `local` | `local` |
| `PORT` | HTTP port inside the container | `8080` |
| `TCS_DATA_DIR` | SQLite file, backups, signing key | `/data` |
| `TCS_ADMIN_PASSWORD` | System Admin password (section 5.4) | none; admin login disabled if unset |
| `TCS_DEMO_MODE` | `true` or `false`; enables demo mode (section 5.5) | `false` |
| `TCS_PUBLIC_URL` | URL encoded into QR codes; must be the address of the device that will run the meeting (section 2.6) | required at setup |
| `TCS_BACKUP_DIR` | Second backup location on a different disk, e.g. a USB drive (section 2.4) | none; the app warns the System Admin if unset in `local` mode |
| `TCS_TRUST_PROXY` | Address of the reverse proxy whose forwarded client IP is trusted (section 5.4) | none; forwarded headers ignored |
| `TCS_SESSION_SECRET` | Signs session cookies | generated and stored in `/data` if unset |
| `TCS_COOKIE_SECURE` | Session cookie `Secure` attribute (section 5.2) | `true` in cloud mode and when `TCS_PUBLIC_URL` is `https://`; `false` only for local plain HTTP (isolated venue LAN / `localhost`) |
| `TCS_SAMPLE_ENTRIES_CSV` | Readable path for `GET /api/v1/entries/sample.csv` (section 6.2) | `docs/sample-entries.csv` in the image when unset; startup fails if missing; when set, the path must exist (no silent fallback) |

Secrets never go in the image, the repo or logs.

### 2.4 Data persistence, backup and restore (decided 24 Dec 2026)

- The SQLite file lives on a named Docker volume (for example `tcs-data`) mounted at `/data`, so restarts and upgrades keep data.
- **Automatic backups:** a snapshot every 15 minutes during a meeting, after every sign-off (**design review**) and before every upgrade, kept as timestamped files in `/data/backups`, last 48 kept. The newest backup from just before an update is kept as well, outside that count, until the next update (#529). Snapshots use SQLite's online backup API, so they are consistent in WAL mode.
- **Second location (design review):** each backup is also copied to `TCS_BACKUP_DIR`, on a different disk. A backup kept only on the laptop's own disk is lost with the laptop. If the copy fails, the app keeps running and shows the System Admin a warning.
- **Backup contents (design review):** a backup is a bundle of the SQLite snapshot, the QR signing key and the session secret. The keys are separate files, so a database snapshot alone does not include them. Bundles are written with file mode 600, and the USB drive should be encrypted.
- **Restore:** `docker compose exec tcs npm run restore -- <backup-file>` (System Admin on the laptop). Restore stops writes, takes a backup of the current state, swaps the database, ends all sessions, then restarts. It is logged in the audit log of the restored database.
- **Revoked tokens stay revoked (design review):** restoring an older backup must not bring a revoked token back to life. Restore carries over revocations from the database it replaces. When that database is not available (spare laptop), restore lists all active tokens for the System Admin to check before officials log in.
- Race-day failure plan: if the laptop fails mid-session, restore the latest bundle from `TCS_BACKUP_DIR` onto the spare laptop. Officials re-scan their existing QR codes if the spare uses the same address (`TCS_PUBLIC_URL`); otherwise print new ones. At most 15 minutes of unsigned results need re-entering.
- **If the laptop is lost or stolen**, restore with a new signing key and re-issue every QR code, because the old key may be in someone else's hands.

### 2.5 Local HTTPS guidance (decided 24 Dec 2026)

1. At home, create a local certificate authority with mkcert (or use Caddy's `tls internal`).
2. Issue a certificate for the laptop's LAN name and IP (for example `tcs.local` and `192.168.10.1`). Browsers send no server name for an IP address, so the proxy must fall back to the IP certificate (`TCS_HTTPS_IP`).
3. Install the local CA certificate on each official's phone once (Android: Settings → Security → Install certificate; iPhone: install profile, then enable full trust). This is done at home or at the officials' briefing, never relied on mid-race.
4. Fallback: the phone's built-in camera app opens the QR login link; if the browser warns about the certificate, the official can still use the normal camera flow only if the certificate is trusted, so test this at the dry run.
5. Cloud pilot: use the cloud provider's normal HTTPS certificate; no phone setup needed.

### 2.6 Which device owns a meeting (design review)

- **One device runs a meeting and is the only authority for it.** For a race at the track that is the laptop; for a cloud pilot it is the cloud server. There is no two-way sync.
- If a meeting is prepared in the cloud, it moves to the laptop once, at home, as a **setup bundle**: meeting, categories, officials and roles, riders and entries, programme, start lists, records and branding (#499). The bundle never contains tokens, sessions, signing keys or the audit log.
- "Manual refresh of laptop cached server data" (section 5.6) means importing a newer setup bundle. It shows the changes before applying them, and is refused once any race in the meeting has gone past `start_list`.
- **QR codes are generated on the device that will run the meeting**, after the import, because each QR contains that device's address and is signed with its key.

---

## 3. Data Model & Schema

### 3.1 Identity rules (decided 21 Dec 2026)

- **National ID numbers are never captured**, stored or imported (POPIA and privacy).
- **CSA ID** (the sports body ID issued by Cycling SA) is **optional** and is the **stable cross-event key** when present.
- **Race number is the event-day ID.** For unlicensed riders at smaller events, **race number plus name** is the working identity for that day. A CSA ID can be attached later, when the rider appears licensed at a later event.
- Internally every rider row has a UUID, because printed race numbers have been wrong or duplicated in past results (e.g. one number printed for two riders). The race number is unique **within a meeting**, enforced on import and on manual add.

### 3.2 Entities

Types below are SQLite storage types. All tables have `created_at` and `updated_at` (UTC ISO-8601) and, where rows can be edited concurrently, an integer `version` for optimistic locking.

**Meeting** — one event or championship

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| name | TEXT | e.g. "Pilot Meeting" |
| start_date, end_date | TEXT date | |
| venue | TEXT | |
| track_length_m | REAL | 250 or 457 (333.33 also allowed for completeness). Not an integer: 333 would pick the wrong sprint interval (section 4.1) |
| level | TEXT enum | `national` \| `provincial` |
| province | TEXT nullable | For provincial meetings, the province whose records apply |
| published_at | TEXT nullable | Once set, race distances are locked (section 3.3) |
| closed_at | TEXT nullable | QR tokens expire when the meeting closes |
| start_list_use_rail_sides | BOOLEAN | Meeting-wide; when true, start lists use Rail and Blue band sections (default false). May be changed after publication until any race in the meeting has started (`racing`, `provisional`, `official`, or `corrected`; a race cancelled before start does not lock). When false, the UI hides sides but stored `start_side` values are kept |
| version | INTEGER | |

**Category** — canonical categories

| Field | Type | Notes |
|---|---|---|
| id | TEXT | e.g. `elite-men`, `u23-women`, `u17-boys`, `masters-men-45-49` |
| name | TEXT | Display name |
| gender | TEXT | `M` \| `W` \| `X` |
| age_band | TEXT nullable | |
| parent_category_id | TEXT nullable | e.g. U23 Men → Elite Men, for sub-classifications |
| is_sub_classification | BOOLEAN | true for U23 |
| record_category | TEXT nullable | Mapping to the records workbook category (section 7.2) |

U23-within-Elite is a South African national-level-only sub-classification (not an international UCI track category). The generic optional `parent_category_id` / `is_sub_classification` link supports it without hardcoding it as an international rule.

**Rider**

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | Internal key |
| first_name | TEXT | |
| last_name | TEXT | |
| gender | TEXT | `M` \| `W` \| `X` (column keeps `X` for compatibility; **V1 entry forms, CSV import, and POST/PATCH entry APIs accept `M` or `W` only** — Open/mixed rider gender is deferred) |
| csa_id | TEXT nullable, unique when present | Cross-event key; never shown publicly |
| — | — | **No national ID field exists.** |

**Entry** — a rider entered in a meeting

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| meeting_id | TEXT FK | |
| rider_id | TEXT FK | |
| race_number | TEXT | Event-day ID; unique per meeting |
| category_id | TEXT FK | The rider's original category |
| province_or_club | TEXT | |
| events | TEXT (JSON list) | Disciplines entered, e.g. `["points","scratch","1500m"]` |
| version | INTEGER | |

**Race** — one race on the programme

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| meeting_id | TEXT FK | |
| event_no | INTEGER | Programme event number, global per meeting |
| day | INTEGER nullable | Day of the meeting, 1 for the first; at most the number of days in the meeting (400 `day_outside_meeting`, #516). Meeting dates cannot be shortened past the day of a race that is not cancelled (409 `races_outside_meeting`, naming the races, #578) |
| discipline | TEXT enum | `points` \| `scratch` \| `1500m` |
| round | TEXT nullable | e.g. "Final" |
| race_group | TEXT | Display name of the group, e.g. "Elite & U23 Men" |
| categories | TEXT (JSON list of category ids) | The categories riding together |
| distance_value | REAL | |
| distance_unit | TEXT enum | `m` \| `km` \| `laps` |
| laps | INTEGER | Computed from distance and track length (section 4.1) |
| ridden_distance_m | REAL | Distance actually ridden. Defaults to laps × track length; set by hand when the start line is moved to make the exact distance (must stay within one lap of laps × track length). Locked with the distance. Used for record checks (section 4.4) |
| sprint_interval_laps | INTEGER nullable | Points Race only; default from track length, configurable per race |
| start_time | TEXT nullable | Scheduled time |
| status | TEXT enum | `scheduled`, `start_list`, `racing`, `provisional`, `official`, `cancelled`, `corrected` |
| cancel_reason | TEXT nullable | Required when status is `cancelled` |
| start_list_closed_at | TEXT nullable | Controls add/scratch permissions |
| final_lap_order_version, finish_order_version, winner_time_version | INTEGER | One version for each whole list or value, starting at 0 (section 6.1) |
| results_version | INTEGER | Goes up by 1 on every write that can affect the result; checked at sign-off (section 6.1) |
| version | INTEGER | Race setup fields only |

**StartListEntry**

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| race_id | TEXT FK | |
| entry_id | TEXT FK | |
| start_position | INTEGER | Assigned by the Race Secretary on the day (combined races: no fixed rule, 21 Dec) |
| start_side | TEXT nullable | `rail` \| `blue_band`; used when `Meeting.start_list_use_rail_sides` is true |
| status | TEXT enum nullable | `DNS`, `DNF`, `DSQ`, `WBC`, `REL`, `WD`, `DNQ` or null |
| status_note | TEXT nullable | e.g. lap of withdrawal |
| rel_to_place | INTEGER nullable | For REL, the place relegated to |
| rel_sequence | INTEGER nullable | For REL, the order of relegation in the race (1 = relegated first); set by the server |
| version | INTEGER | |

**SprintResult** — Points Race intermediate sprints. The final sprint is not stored here; it is worked out from `FinalLapOrder` (section 4.2)

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| race_id | TEXT FK | |
| sprint_no | INTEGER | 1..N−1, where sprint N is the final sprint |
| lap_no | INTEGER | Laps remaining or lap number, stored as laps completed |
| first_entry_id, second_entry_id, third_entry_id, fourth_entry_id | TEXT FK nullable | Places may be left empty when fewer riders contest |
| version | INTEGER | |

`(race_id, sprint_no)` is unique.

**LapEvent** — Points Race lap gains and losses

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| race_id | TEXT FK | |
| entry_id | TEXT FK | |
| delta | INTEGER | `+1` (gained) or `-1` (lost) |
| lap_no | INTEGER nullable | |
| recorded_by | TEXT | Token id / role |
| voided | BOOLEAN | Corrections void, never delete |

**FinalLapOrder** — every rider across the line on the Points Race final lap (required, 21 Dec). Its first four riders are also the final sprint places

| Field | Type | Notes |
|---|---|---|
| race_id | TEXT FK | |
| entry_id | TEXT FK | |
| position | INTEGER | 1..number of riders still on track |

Saved as a whole list in one transaction, versioned by `Race.final_lap_order_version`. `(race_id, entry_id)` is unique.

**FinishOrder** — Scratch and 1500m finishing order

| Field | Type | Notes |
|---|---|---|
| race_id | TEXT FK | |
| entry_id | TEXT FK | |
| position | INTEGER | Shared position allowed for a draw |
| is_draw | BOOLEAN | |

Saved as a whole list in one transaction, versioned by `Race.finish_order_version`. `(race_id, entry_id)` is unique.

**RaceResult** — computed, stored per rider per race

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| race_id | TEXT FK | |
| entry_id | TEXT FK | |
| overall_place | INTEGER nullable | Place in the race as ridden (combined race = whole field) |
| category_place | INTEGER nullable | Place within the rider's original category. For a rider in a sub-classification (U23) this is the place in the **parent** category (Elite), counting parent and U23 riders together |
| sub_classification_place | INTEGER nullable | Place among the sub-classification's own riders (e.g. U23 only), generated from the same order; null for other riders |
| total_points | INTEGER nullable | Points Race |
| finish_order_final_lap | INTEGER nullable | Points Race tiebreak input |
| winner_time_ms | INTEGER nullable | Stored on the winner's row, or on both rows in a draw for first; required for 1500m. In a combined 1500m it can also be stored for the winner of each category (optional) |
| record_flag | TEXT enum | `none`, `provincial_equalled`, `provincial_broken`, `national_equalled`, `national_broken` |
| record_signed_off | BOOLEAN | false until a commissaire signs off |
| status | TEXT nullable | Copy of the rider status at result time |
| version | INTEGER | |

**Record**

Each row belongs to one meeting (`meeting_id`). After import, the PC reviews and locks records for that meeting (section 7.2); while `locked` is true, those rows cannot be edited on site.

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| meeting_id | TEXT FK | Meeting this record row belongs to |
| scope | TEXT enum | `national` \| `provincial` |
| province | TEXT nullable | For provincial records |
| gender | TEXT | |
| record_category | TEXT | Normalised, e.g. `U13`, `Elite`, `45-49`, `Open Masters` |
| discipline | TEXT | V1: `1500m` |
| time_ms | INTEGER | |
| holder_name | TEXT nullable | Internal only |
| location | TEXT nullable | |
| date_set | TEXT nullable | |
| locked | BOOLEAN | Locked after PC review at setup |
| source_file | TEXT | Import file name |

**Official** — one person (or one anonymous live screen) at a meeting

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| meeting_id | TEXT FK | |
| person_name | TEXT nullable | Named for important roles; null for anonymous live-screen tokens |

**OfficialAssignment** — a role held by an official

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | |
| official_id | TEXT FK | |
| role | TEXT enum | `race_secretary`, `judge`, `judge_referee`, `pc`, `race_director`, `live_screen` |
| note | TEXT nullable | |

One person can hold several roles (several rows). These rows are the authority for what a session may do (section 5.2).

**QrToken**

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | Token id (`jti`) |
| official_id | TEXT FK | One token per person, whatever number of roles they hold |
| meeting_id | TEXT FK | |
| issued_at, expires_at | TEXT | |
| revoked_at | TEXT nullable | Revocation |
| revoked_by | TEXT nullable | |
| replaced_by | TEXT nullable | New token id after re-issue |

**Session** — one logged-in device (design review)

| Field | Type | Notes |
|---|---|---|
| id | TEXT UUID | Random; carried in the signed session cookie |
| token_id | TEXT FK nullable | Null for System Admin |
| device_label | TEXT nullable | e.g. "Android, Chrome" |
| created_at, last_seen_at, expires_at | TEXT | |
| ended_at | TEXT nullable | Set by logout, token revocation, re-issue or restore |

**IdempotencyKey** — makes retries safe (design review)

| Field | Type | Notes |
|---|---|---|
| session_id, key | TEXT | Primary key together |
| request_hash | TEXT | Method, path and body; the same key with a different request is rejected with 422 |
| response_status, response_body | INTEGER, TEXT | Returned again on a retry |
| created_at | TEXT | Removed after 24 hours |

**DeviceProofNonce** — numbers already used in a device proof (section 5.2)

| Field | Type | Notes |
|---|---|---|
| nonce | TEXT | Primary key |
| created_at | TEXT | Never removed, except by a laptop wipe |

**AuditLog** — append-only (section 8.3)

| Field | Type | Notes |
|---|---|---|
| id | INTEGER | |
| at | TEXT | Server time, UTC |
| meeting_id, race_id | TEXT nullable | |
| actor_token_id | TEXT nullable | Null for System Admin |
| actor_role | TEXT | Includes `system_admin` |
| actor_name | TEXT nullable | |
| action | TEXT | e.g. `sprint.update`, `race.sign_off`, `token.revoke` |
| entity, entity_id | TEXT | |
| before, after | TEXT JSON | |
| reason | TEXT nullable | |

**SignOff** — who signed off a race and when

| Field | Type | Notes |
|---|---|---|
| race_id | TEXT FK | |
| signed_off_by_role, signed_off_by_name | TEXT | |
| signed_off_at | TEXT | |
| results_version | INTEGER | The version of the results that was signed off |
| record_flags_confirmed | BOOLEAN | Commissaire confirms record flags |

### 3.3 Data rules

1. Race number plus name is the working day identity for unlicensed riders; CSA ID can be attached later (21 Dec).
2. Race number is unique within a meeting.
3. **U23-within-Elite sub-classification** (a South African national-level-only sub-classification, not an international UCI track category; enabled by the generic optional `parent_category_id` link on `Category`) is generated from the one finishing order of the combined race, **never retyped**. U23 riders also keep their place among the Elites.
4. **Distances are locked once the programme is published** (`Meeting.published_at` set), including `sprint_interval_laps` on Points Races (defaults from track length per section 4.1; editable per race only before publication). Exception: the PC may shorten a published race before it starts (`scheduled` or `start_list` only), with a required reason and an audit row (section 5.6). Shorten keeps `sprint_interval_laps` unchanged; the ridden lap count must stay **≥** the sprint interval or the API returns **422** `shorten_below_sprint_interval`.
5. **Races are never deleted.** A race that will not run is marked `cancelled` with a `cancel_reason` (e.g. insufficient entries), and the record is kept.
6. Corrections void or supersede earlier entries (e.g. `LapEvent.voided`); nothing that affects a result is hard-deleted.
7. Results store both `overall_place` (race as ridden) and `category_place`, plus `sub_classification_place` for U23 riders.
8. All times are stored as integer milliseconds.

---

## 4. Event Rules & Scoring Engine

The scoring engine is a pure TypeScript module with no I/O, fully unit-tested with the worked examples in section 8.6.

### 4.1 Distance to laps and sprint laps

- Laps = distance in metres ÷ track length, rounded to the nearest whole lap (**proposed default**; distances are configurable per race, pending TD approval of the distances table).
- If the distance is given in laps, use it directly.
- **Points Race sprint interval defaults:** every 10 laps on tracks under 333 m (so every 10 laps on 250 m), every 8 laps on tracks from 333 m up to 334 m (the nominal 333.33 m track), every 5 laps on longer tracks (so every 5 laps on 457 m). Configurable per race.
- Sprints fall on laps that are multiples of the interval counting back from the finish, with the last sprint on the final lap (**proposed default**, matching UCI practice).

### 4.2 Points Race

| Item | Points | Decided |
|---|---|---|
| Intermediate sprint | 1st 5, 2nd 3, 3rd 2, 4th 1 | Yes |
| Final sprint | 1st 10, 2nd 6, 3rd 4, 4th 2 | Yes |
| Gaining a lap | +20 | Yes |
| Losing a lap | −20 | Yes, confirmed 21 Dec |

- Total points = sprint points + 20 × laps gained − 20 × laps lost.
- **Tiebreaker (21 Dec):** if two riders finish on the same total points, the rider placed higher across the line on the final lap wins the position.
- **Therefore V1 must capture every rider's position across the line on the final lap**, not just the top four sprint places. If the final-lap order is incomplete, the race cannot move to `provisional` without a warning, and ties that cannot be resolved are flagged for the commissaires (**proposed default**).
- One judge calls all four sprint places on a single form (V1).
- **The final sprint is not entered separately (decided 24 Dec 2026).** The judge enters the final-lap order once, and its first four riders score the final sprint. The two can then never disagree. The points show as soon as the first four riders are saved. Only riders still on track count: a rider with DNS, WD, DNQ, DNF, DSQ or WBC cannot be added to the order (422 `rider_out_of_race`). One saved before leaving the race may stay in it, but scores no final sprint points, and the next riders move up (#496).
- Lap gains and losses: recorded by the Judge Referee (maintainer's understanding, to confirm) with PC override (**proposed default** until confirmed).
- Winner's time is optional in V1.
- Riders with DNS, WD or DNQ do not appear in the result order. DNF and DSQ riders are listed after placed riders without a place. WBC riders take the last position still available on the track (section 4.5).

### 4.3 Scratch Race

- Finishing order; **top 3 positions required**, all positions optional but nice to have in V1.
- **In a combined race, every finisher's place is required (decided 24 Dec 2026)**, so that every category gets a full result. This applies to any race with more than one category, including Elite with U23. If places are missing, the race cannot move to `provisional` without a warning that lists the missing riders, as for the final-lap order (section 4.2).
- Winner's time optional in V1.
- **Draws supported:** riders judged too close to separate share a place (e.g. two riders both 2nd, next rider 4th) (**proposed default** for how shared places are numbered).
- Lapped riders are placed after riders on the lead lap, in the order they were lapped (last lapped placed higher) (**proposed default**).

### 4.4 1500m

- **Winner's time required** (manual stopwatch entry), top 3 positions required, all positions optional. In a combined race every finisher's place is required, as for Scratch.
- Draws supported as for Scratch. **In a draw for first place, both riders get the winner's time and the same record flag (decided 24 Dec 2026).**
- **Record comparison (24 Dec):**
  - The app **automatically flags** a manually entered winner's time as a national record or provincial record when it **matches or beats** the relevant record.
  - **Exact ties count as equalling** the record (`national_equalled` / `provincial_equalled`).
  - **The commissaire must still sign off** before an equalled or broken record is officially marked. Until then the flag is shown as pending (e.g. "Record? — awaiting sign-off").
  - **Personal bests are not tracked in V1.**
  - **Only a full 1500 m counts (design review).** The check runs only when `Race.ridden_distance_m` is within 1 m of 1500. On a 457 m track, 1500 m rounds to 3 laps, which is 1371 m, and a time over that distance must never be flagged. The screen shows "Not checked against records: distance ridden 1371 m".
- Which record applies: the record for the rider's mapped record category and gender. At a national meeting the national record is checked; the rider's provincial record is checked too when provincial records are loaded. At a provincial meeting both apply. Missing records never block a race. `province_or_club` may hold a club, so at a national meeting it counts as the rider's province only when it names a province whose records are loaded (case and spacing ignored); otherwise only the national record is checked (#423), and the results review (not the live screen) says: Provincial record not checked: no province on this rider's entry (it says "Club A"). The note shows only when a provincial record is loaded for the winner's category and no national record is flagged (decided 2 Jan 2027, #524).
- **If a time matches or beats both a national and a provincial record, the national flag is stored and shown (decided 25 Dec 2026).**
- **No records in a combined 1500m (decided 24 Dec 2026).** When a race has more than one category, no rider in it can set or equal a record, whatever their category. The screen shows "Not checked against records: combined race".
- In a combined 1500m the judge may also enter a time for the winner of each category. These times are optional, for information only, and never raise a record flag.
- Whether Elite with U23 counts as combined for records is a question for the TD (section 10, item 13). **Until it is answered it counts as combined**, so no record is flagged by mistake.

### 4.5 Rider status codes (all seven in V1, decided 24 Dec)

| Code | Meaning | Placement behaviour (proposed default unless noted) | Who can set |
|---|---|---|---|
| DNS | Did not start | Listed as DNS, no place | Judge Referee before the race starts (`scheduled` or `start_list`, including after the start list is closed); PC also during `racing` and `provisional` (Starter is out of the V1 app; JR/PC record DNS on the starter's behalf) |
| DNF | Did not finish | Listed as DNF after placed riders, no place | Judge Referee, PC |
| DSQ | Disqualified | Listed as DSQ, no place; riders below move up | Judge Referee, PC |
| WBC | **Withdrawn by Commissaire** | Takes the **last position still available on the track**; **counts as an official finish** (decided) | Judge Referee, PC |
| REL | Relegated | Moved down to the place set by the commissaires (`rel_to_place`): a chosen place (back of a bunch) or the last place (back of the race). When several riders are relegated to the same place, the rider relegated **first** finishes **lowest** (decided 1 Jan 2027, #411); the order is recorded in `rel_sequence`. A rider who does not end on the requested place gets a `rel_place_conflict` warning naming the place given | Judge Referee, PC (**proposed**) |
| WD | Withdrawn | Listed as WD, no place | Race Secretary before start; PC (**proposed**) |
| DNQ | Did not qualify | Listed as DNQ, no place (mainly relevant once heats exist) | Race Secretary, PC (**proposed**) |

Every code has a legend shown on officials' screens in V1 (printed legend on sheets is EF).

### 4.6 Combined races (decided 21 Dec)

- During the race a combined race is **ridden and scored as one single race**. Any rider across the line earns sprint points or lap points regardless of original category. A Points Race is never judged by category mid-race.
- **Only at the end** does the app subdivide the final results into each rider's original category (`category_place`), and into sub-classifications such as U23 within Elite (`sub_classification_place`). U23 riders get both: their place among the Elites and their place among the U23s.
- The category split keeps the relative order of the overall result.
- **Default distance for a combined group = the shortest distance of the combined categories** (suggested default; distances configurable).
- Start positions for combined bunch races: no fixed rule for V1; the Race Secretary assigns the privileged front-against-the-rail position on the day (21 Dec).

### 4.7 Race states (decided 21 and 24 Dec)

`scheduled`, `start_list`, `racing`, `provisional`, `official`, `corrected`, plus `cancelled` (with reason). Stored as a simple dropdown enum; **no full state machine is needed for V1**, apart from permission checks on who may change the state (section 5.6) and these four rules (**design review**), without which sign-off could be bypassed:

1. `official` is set only by the sign-off endpoint, which also writes the `SignOff` row.
2. `corrected` is set only by the reopen endpoint (PC only).
3. An `official` race leaves that state only through reopen.
4. While a race is `official` or `cancelled`, every write that affects its result is rejected with 409 (`race_locked`), for every role. The PC reopens an official race first. This includes an entry change that would alter the result: the category of a rider on the start list, or the province or club of a rider in a 1500m (record check, section 4.4). Reopening works the result out again in the same transaction, so records or categories that changed while the race was official are picked up; `results_version` goes up only if the result changed (#511).

The dropdown offers only the other states.

**Signing off with gaps (decided 25 Dec 2026):** if the final-lap order or required places are incomplete, sign-off lists the missing riders and the official must confirm them. The confirmation is written to the audit log.

Typical flow (guidance, not enforced): scheduled → start list → racing → provisional → official; official → corrected when the PC reopens; corrected → provisional, then signed off again.

Only the **PC** may move a race from `racing` or `provisional` back to `scheduled` or `start_list` (section 5.6).

Results appear on the live screen as soon as they are entered, marked **Provisional**, and stay public until signed off.

---

## 5. Authentication, Signed QR Tokens, Demo Mode & Role Permission Matrix

### 5.1 Signed QR tokens (decided design)

- QR codes are generated during **home setup**, on the device that will run the meeting (section 2.6).
- Each official gets a unique **signed token bound to their role and to that specific meeting**. Tokens are part of the cached server data.
- On race day the laptop (or cloud server) **checks signatures locally**; no internet is needed.
- Tokens for important roles are assigned to a **named person** for accountability: PC, Judge Referee, judges, Race Secretary, Race Director, commentator.
- The combined live screen uses an **anonymous token** not bound to a name, or a displayed QR at the venue (**proposed**: a read-only live-screen token in a QR shown at the venue).
- **If a token leaks**, it can be revoked and that person re-scans a fresh code. A leaked token only ever works for that meeting and role.
- Tokens expire when the meeting closes or at a set time.
- No passwords or pre-created accounts for officials.
- **First setup (design review):** the System Admin creates the meeting, adds the first official (normally the Race Secretary) and prints that official's QR code. The Race Secretary does the rest. Without this nobody could log in to issue the first code. The admin UI reads `GET /api/v1/admin/setup/status` (System Admin only; section 6.2) to detect an empty system before that flow.
- **Role slot codes (decided, #208).** The Race Secretary (or Race Director; the PC as backstop, section 5.6) picks a role and a number of slots, and the system mints one **single-use code per slot** (for example three Line Judge codes, one PC code, one Commentator code). The live screen keeps its anonymous read-only token and is not minted this way.
  - **No personal data at mint time:** no names, phone numbers or device IDs. Each slot is an anonymous `Official` with the role assigned. An **optional label** (initials, a number such as "Judge 1") may be set; the generation screen suggests the least information needed (POPIA). Phone numbers are never required.
  - **First scan claims the code and binds it to that device** (`QrToken.claimed_at`, `QrToken.device_public_key`). Any later scan, from any device, is refused (`token_already_claimed`). A photo of a code therefore cannot be used once the real device has scanned it.
  - **Device binding is an in-browser key, not an IMEI.** A browser or PWA cannot read an IMEI or hardware ID. At scan time the app creates an ECDSA P-256 key pair (WebCrypto, private key non-extractable, kept in IndexedDB) and registers the public key with the claim. The browser keeps one key and uses it again for later codes, so scanning another code never locks out the login it has. Clearing browser data or switching browsers loses the binding; the Race Secretary or PC re-issues that slot.
  - **Replaces the printable QR sheet (decided, #208).** The sheet and its endpoint are removed. The Officials page lists the issued slot codes on request (`GET .../slot-codes`): an unused code with its QR and link, so it can be printed or shared again; a code in use or expired without them. A named person's code works more than once, so it is shown only when it is made; if it is lost, re-issue it. The live-screen code can always be shown again.
  - **Re-scan after losing the cookie is refused (decided, #208).** If the same device scans its own code again (for example after the session cookie is lost), the scan is still refused with `token_already_claimed`. Allowing it would need a signed challenge from the device key, which is not planned. The official asks the Race Secretary or PC to **re-issue** the slot.
  - **Revoke and re-issue per slot.** Re-issuing revokes the old code, its device binding and its sessions, and mints a fresh single-use code with the same label.
  - **Audit:** every mint (`token.issue`), claim (`auth.claim`), rejected scan (`auth.login_failed` with a `code`), revoke and re-issue (`token.revoke`) is written to the audit log.
  - **Status:** minting, claiming, rejection and re-issue are implemented. The Officials page mints, lists, prints and re-issues codes. Every write, and the list of issued codes, proves that the device holds its key (section 5.2).
- **A photographed QR code works like the original** (for legacy per-person codes), so each login is recorded as a `Session` (**design review**). The officials screen shows how many devices use each token and when each was last seen. Revoking or re-issuing a token ends all of its sessions.

### 5.2 Token format (decided 24 Dec 2026)

- Compact JWS signed with **Ed25519**. Claims: `iss` = "tcs", `jti` (token id), `mid` (meeting id), `roles` (list), `name` (optional), `iat`, `exp`.
- **The database is the authority for roles (design review).** `roles` and `name` in the token are for display only. On every request the server reads the official's current roles from `OfficialAssignment`, so the PC can change a role on the day without a new QR code.
- The QR encodes a URL such as `https://<host>/login#t=<token>`. The fragment keeps the token out of server access logs.
- For a single-use slot code the login request must also carry `devicePublicKey` (JWK, P-256). The server claims the code atomically (`UPDATE ... WHERE claimed_at IS NULL`), so of two simultaneous first scans only one succeeds.
- **Device proof on writes (#208).** On a login made with a single-use slot code, every request that changes something, and the list of issued codes (`GET .../slot-codes`, which returns unused login links), must carry `X-Device-Proof: <nonce>.<signature>`. The nonce is at least 128 random bits (base64url), new for every request sent. The signature is the device key's ECDSA P-256 / SHA-256 signature (raw `r||s`, base64url) over six lines: `tcs-device-proof-v2`, the method, the path with its query, the `Idempotency-Key` (empty if none), the SHA-256 of the body in lower-case hex, and the nonce. A missing or wrong proof gets `403 device_proof_failed`, and the first one per session is audited as `auth.device_proof_failed`. So a copied session cookie cannot change anything or claim another code.
  - **Each proof works once (#543).** The server stores the nonce of every proof it accepts (`DeviceProofNonce`) for as long as the database exists, and refuses it a second time with `403 device_proof_replayed`, audited once per session as `auth.device_proof_replayed`. So a captured write or list of codes cannot be sent again, also after the stored reply has expired.
  - No clock is involved, because phones and the race laptop may run without internet. A real retry keeps its idempotency key but is signed again with a new nonce, so it gets the stored reply. The app does this by itself, once, when a browser resent a request after a dropped connection.
  - Other reads, the live-update stream and logout need no proof, so a copied cookie can still read until the code is revoked. Named-person codes and the System Admin have no device key and are not affected.
- The login endpoint verifies the signature, meeting, expiry and revocation list, then sets an HttpOnly, SameSite=Strict session cookie.
- **Session cookie `Secure`:** cookies require the `Secure` attribute by default, except local plain HTTP. `TCS_COOKIE_SECURE` accepts only `true` / `false` / `1` / `0` (case-insensitive) and fails closed on any other value. Defaults: `true` when `TCS_MODE=cloud` or when `TCS_PUBLIC_URL` is `https://`; otherwise `false` when `TCS_MODE=local` and `TCS_PUBLIC_URL` is unset or `http://`. `TCS_COOKIE_SECURE=false` is **refused** when `TCS_MODE=cloud`. Setting it `false` (or relying on that local-HTTP default) is permitted **only** on an isolated local venue LAN or `localhost` plain-HTTP deployment where local HTTPS (section 2.5) is not configured. Prefer local HTTPS so `Secure` stays on; never disable it on public, internet-facing or cloud hosts. The running code refuses `false` in cloud mode; it does not detect an internet-facing host while `TCS_MODE=local`.
- Signing key pair: generated at first setup and stored in `/data` with file mode 600. Only the public key is needed to verify.
- Revocation list: `QrToken.revoked_at` and `Session.ended_at`, checked on every request, so revocation takes effect immediately. Revocation also closes that token's open live-update streams.

### 5.3 Roles

| Role | In V1 app? | Summary |
|---|---|---|
| Race Secretary | Yes | Entries, imports, start lists, day entries, WD and DNQ on the start list |
| Judge | Yes | Records sprint places, finishing orders, final-lap order, 1500m times |
| Judge Referee | Yes | Second in charge to the PC; DNS on the start list (before start); DNF, DSQ, WBC; sign-off; lap gains/losses (to confirm) |
| PC (President of the Commissaires Panel) | Yes | Can do anything on race day |
| Race Director | Yes (limited) | View everything, schedule and setup before publication; no result edits |
| Combined live screen | Yes, view only | Commentator and spectators |
| System Admin | Yes, outside race-day roles, not trackside | First setup, demo mode, laptop wipe, audit log |
| Starter / Assistant Starter | No (out of app for now) | Pending TD check on line-side powers |
| Program Director | No | Pending TD confirmation (nationals / later) |
| Corner judges, lap scorer | No | Left out of the app for now |

### 5.4 System Admin login (decided 24 Dec)

- System Admin signs in with a **password set by environment variable** (`TCS_ADMIN_PASSWORD`), compared in constant time; failed attempts are rate-limited.
- **Rate limits (design review):** count failed attempts only, and slow down rather than lock out. Officials at one venue can share a single IP address, so a QR login limit by IP alone must never block a valid token. The client IP comes from the proxy's forwarded header only when `TCS_TRUST_PROXY` names that proxy.
- A **separate environment flag** `TCS_DEMO_MODE` enables or disables demo mode, so demo mode can be cleanly switched off at real events.

### 5.5 Demo mode (decided)

- For an all-in-one laptop demo, admin-only demo mode lets the laptop open each role's screen without scanning.
- Available only when `TCS_DEMO_MODE=true` and the user is signed in as System Admin. Every demo-mode role switch is written to the audit log.
- The real pilot uses QR codes scanned on officials' phones.

### 5.6 Role permission matrix (decided 24 Dec unless marked)

Standing rules: **the PC can override or perform any race-day role's action**; one person can hold several roles at smaller events; per-event permission overrides are parked for V2.

Legend: **Yes** = allowed; **No** = not allowed; **Override** = allowed as PC override; **Backstop** = allowed if the primary roles are unavailable.

| Action | Race Secretary | Judge | Judge Referee | PC | Race Director | Live Screen | System Admin |
|---|---|---|---|---|---|---|---|
| View races, start lists, results | Yes | Yes | Yes | Yes | Yes | Yes (public fields only) | Yes |
| Enter manual 1500m stopwatch times | Yes (from handwritten timesheets) | Yes | Yes | Yes | No | No | No |
| Enter sprint places (top 4) | No | Yes | Yes (proposed) | Yes | No | No | No |
| Enter Points Race final-lap order (all riders) | No | Yes | Yes (proposed) | Yes | No | No | No |
| Enter Scratch / 1500m finishing order | No | Yes | Yes (proposed) | Yes | No | No | No |
| Record lap gains / losses | No | No (proposed) | Yes (maintainer's understanding, to confirm) | Yes | No | No | No |
| Sign off results (provisional → official) | No | No | Yes | Yes | No | No | No |
| Sign off record flags | No | No | Yes | Yes | No | No | No |
| Reopen official result → corrected (and corrected → provisional) | No | No | No | Yes (only) | No | No | No |
| Set DNF, DSQ, WBC | No | No | Yes | Yes | No | No | No |
| Set REL (proposed) | No | No | Yes | Yes | No | No | No |
| Set DNS (start list before start; PC while racing/provisional) | No | No | Yes | Yes | No | No | No |
| Set WD or DNQ on the start list **until the race starts** (including after the list is closed; distinct from add/scratch after close) | Yes | No | No | Yes | No | No | No |
| Open/close start list, seed/reorder start list, assign start positions | Yes | No | No | Override | No | No | No |
| Add/scratch a rider **before** start list closes | Yes | No | No | Yes | No | No | No |
| Add/scratch a rider **after** start list closes | No | No | No | Yes | No | No | No |
| Change rider's category **before** a relevant start list closes and before racing starts | Yes (with entry-time validation) | No | No | Yes | No | No | No |
| Change rider's category **after** a relevant start list closes **or** after racing starts on a relevant race | No | No | No | Yes | No | No | No |
| Create a meeting (design review) | No | No | No | No | No | No | Yes |
| Edit meeting details **before publication** (design review) | Yes | No | No | Yes | Yes | No | Yes |
| Build programme, schedule and distances **before publication** | Yes (proposed) | No | No | Yes | Yes | No | No |
| Publish programme (`Meeting.published_at`) | Yes | No | No | Yes | Yes | No | No |
| Change distances **after publication** | No | No | No | Yes (shorten only, `scheduled`/`start_list`, reason required) | No | No | No |
| Move a race between `scheduled` and `start_list` (proposed) | Yes | No | No | Override | No | No | No |
| Move a race to `racing` or `provisional` (decided 25 Dec) | No | Yes | Yes | Yes | No | No | No |
| Cancel a race (with reason) | Yes (proposed, before racing) | No | No | Yes | Yes (proposed, before publication) | No | No |
| Delete a race | No | No | No | No | No | No | No |
| Invalidate leaked QR token / force re-scan | Yes | No | No | Backstop | Yes | No | Yes (design review) |
| Import entries CSV or records file | Yes | No | No | Override | Yes | No | No |
| View record holder names (records list; public/live screen omits holder) | Yes | Yes | Yes | Yes | Yes | No | Yes |
| Review and lock records | No (proposed) | No | No | Yes | No | No | No |
| Manage event officials list and role assignments, and generate QR tokens | Yes | No | No | Yes (adjust on the day for no-shows) | Yes | No | Yes (first setup, design review) |
| Print/display official result sheet and export CSV (when built, EF) | Yes | No | No | Override | Yes | No | No |
| Set per-meeting branding: event name, logo, colours, sponsor logos (decided, #272) | Yes | No | No | Override | Yes | No (read-only) | Yes |
| Manual refresh of laptop cached server data (import a setup bundle, section 2.6) | Yes | No | No | Yes | Yes | No | Yes (first setup, design review) |
| Admin-only demo mode | No | No | No | No | No | No | Yes |
| Reset/wipe laptop | No | No | No | No | No | No | Yes (only) |
| Access audit log | No | No | No | No | No | No | Yes (only) |

**Replacing a status** (decided PR #191): swapping one start-list rider status for another requires permission to clear the existing code and to set the new one. For example, Race Secretary cannot overwrite Judge Referee DNS with WD or DNQ; Judge Referee cannot overwrite WD or DNQ with DNS. PC may replace any status. An official with multiple roles may replace between statuses their combined roles allow. Setting a status when none is set, and clearing a status, are unchanged.

**Entry and rider writes vs race state (decided 28 Dec 2026):** An entry is one row per rider per meeting; start lists and race status are per race. **Relevant races** are non-`cancelled` races in the same meeting whose programme categories include the entry's category and whose discipline appears in the entry's `events` list (same rule as start-list eligibility). When evaluating a write, use the **union** of the stored snapshot and the requested snapshot (current and new category/events) so officials cannot bypass locks by dropping events or changing category out of a closed race.

**Structural** writes (create entry, change `events`, change `categoryId`) apply `add_scratch_before_close` vs `add_scratch_after_close` when any relevant race in that union has a non-null `start_list_closed_at` **or** has status `racing`, `provisional`, `official`, or `corrected` (racing counts as closed for add/scratch even if the list was never formally closed). Re-sending an unchanged `categoryId` or `events` on PATCH is not a structural write. Category changes also use `change_category_before_racing` vs `change_category_after_racing` when any relevant race in the union is programme-locked or has racing started. Gender cannot be changed while category change is locked.

**Corrections** (race number, names, province/club, CSA ID) stay open to the Race Secretary after a relevant start list closes; only structural writes need the after-close add/scratch permission. Province/club on a rider in an `official` 1500m is the exception: it is locked until the PC reopens the race (section 4.7 rule 4). Race Director CSV import uses `import_entries_or_records` before close and PC override after close, with the same per-row structural rules and full rollback on denial.

Guards run inside the write transaction where practical so race state cannot change between check and persist. Cancelled races are ignored for these checks.

Pending TD notes:
- **Starter / Assistant Starter** line-side powers: adding a missing, legitimately entered rider at the start pen and marking DNS for no-shows. Pending TD check on the exact title. Not in the V1 app.
- **Program Director** (nationals / later): may delay, reorder or reshuffle events on the day for crashes or weather, and will get the power to shorten published races like the PC (#216); V1 leaves that to the PC only. Pending TD confirmation.
- Long term: the TD sets seeding rules up front, enforced on the day by the Race Secretary with PC override.
- Items marked "proposed" are defaults where the notes do not name a role; maintainer to confirm.

---

## 6. API, Real-Time Sync & UI Screen Specs

> Live sync mechanics in 6.1 (optimistic locking), 6.3 (SSE) and 6.4 (offline write blocking) are **Decided (24 Dec 2026)**. Other API and screen details remain proposed defaults unless marked decided.

### 6.1 Conventions

- REST JSON under `/api/v1`. Errors: `{ "error": { "code": "...", "message": "..." } }` with proper HTTP status.
- Every write needs a valid session and passes **server-side role checks** (section 5.6). The UI hides what a role cannot do, but the server is the authority.
- Every editable resource carries `version`. Writes send `If-Match: <version>` (or `version` in the body). A stale version gets **409 Conflict** with the current server copy, and the phone shows "This was changed by <role>; reload and check". **Optimistic locking: Decided (24 Dec 2026).**
- **What each version covers (design review):**
  - Each sprint, start-list row, and whole list (final-lap order, finishing order), and the winner's time, has its own version. A Judge saving a sprint therefore does not clash with a Judge Referee recording a lap gain.
  - Something not saved yet has version `0`. If two phones both create sprint 3, the second gets 409.
  - Lap events only add rows, so they need an idempotency key but no version.
  - Every write that can affect the result also raises `Race.results_version`. Sign-off must send the `results_version` the official was looking at; if it has changed, sign-off gets 409 and shows the new results.
- **Retries (design review):** every write carries an `Idempotency-Key`. The server checks it **before** the version, so a retry of a save that succeeded returns the original answer and not a 409. Permissions are still checked first. **Required on every write, with no exceptions:** race create, race shorten and meeting publish reject a missing header with **400** `bad_request`; every other write route (race `PATCH`, race status `PATCH`, entry import commit, entry create, entry `PATCH`, rider `PATCH`, meeting `PATCH`) rejects it with **400** `idempotency_key_required`.
- The change, its audit row and its idempotency row are saved in **one transaction**.
- Every write is recorded in the audit log.
- Times in API payloads are ISO-8601 UTC; the UI shows local time (SAST).

### 6.2 Endpoints

**Auth and admin**

| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | `/api/v1/auth/qr` | anyone with token | Exchange a QR token for a session |
| POST | `/api/v1/auth/logout` | any session | End session |
| GET | `/api/v1/auth/me` | any session | Role(s), name, meeting |
| POST | `/api/v1/admin/login` | System Admin | Password login |
| GET | `/api/v1/admin/setup/status` | System Admin | First-run bootstrap status: whether the system is empty, meeting count, whether demo mode is on, whether `TCS_PUBLIC_URL` is configured, and whether an interrupted restore left the database empty (#577; the app then warns on Admin home and First-run setup, and only the server log names files). Response: `{ "empty": boolean, "meetingCount": number, "demoMode": boolean, "publicUrlConfigured": boolean, "restoreInterrupted": boolean }` |
| POST | `/api/v1/admin/demo/switch-role` | System Admin, demo on | Open a role's screen without scanning |
| GET | `/api/v1/admin/audit` | System Admin | Read audit log (filters) |
| POST | `/api/v1/admin/backup`, `/api/v1/admin/restore` | System Admin | Backup / restore |
| POST | `/api/v1/admin/wipe` | System Admin | Reset laptop data. Body needs the phrase `WIPE THIS LAPTOP` and the System Admin password re-entered (**decided 31 Dec**); a wrong password returns 403 `invalid_password`, is audited as `admin.wipe_failed`, and wipes nothing |
| GET | `/api/v1/meetings/{id}/setup-bundle` | as "Manual refresh" in 5.6 | Export a setup bundle (section 2.6) |
| POST | `/api/v1/setup-bundle/import?dry_run=true` | as "Manual refresh" in 5.6 | Preview or import a setup bundle |

**Meetings, entries, records, officials**

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET/POST/PATCH | `/api/v1/meetings`, `/api/v1/meetings/{id}` | System Admin create; `view_races` + `edit_meeting_before_publication` or `manage_start_list` on PATCH | Create (System Admin) and edit meetings |
| POST | `/api/v1/meetings/{id}/publish` | `build_programme_before_publication` | Publish programme; locks distances |
| GET | `/api/v1/entries/sample.csv` | `import_entries_or_records` | Download sample entries CSV (decided). Path override: `TCS_SAMPLE_ENTRIES_CSV`. |
| POST | `/api/v1/meetings/{id}/entries/import?dry_run=true` | `import_entries_or_records` | Validate CSV (`dry_run` query `true` or `1` only), return row errors |
| POST | `/api/v1/meetings/{id}/entries/import` | `import_entries_or_records` + entry write rules per row | Commit import (max 5 MiB CSV UTF-8; `ENTRIES_IMPORT_MAX_ROWS` = 5_000 data rows on dry run and commit) |
| GET | `/api/v1/programme/sample.csv` | `build_programme_before_publication` | Download sample programme CSV (section 7.3) |
| POST | `/api/v1/meetings/{id}/programme/import?dry_run=true` | `build_programme_before_publication` | Validate and preview a programme file (`{ fileName, fileBase64 }`), return races and row errors |
| POST | `/api/v1/meetings/{id}/programme/import` | `build_programme_before_publication` | Commit the programme import, all-or-nothing (section 7.3) |
| GET | `/api/v1/categories` | `view_races` | List canonical category definitions |
| GET | `/api/v1/meetings/{id}/categories` | `view_races` | List categories for the meeting's level |
| GET | `/api/v1/meetings/{id}/entries` | `view_races` | List entries for the meeting |
| GET | `/api/v1/meetings/{id}/entries/{entryId}` | `view_races` | Get one entry |
| POST | `/api/v1/meetings/{id}/entries` | `add_scratch_before_close` or `add_scratch_after_close` (see entry write rules above) | Create a day entry |
| PATCH | `/api/v1/meetings/{id}/entries/{entryId}` | same + category change permissions | Update entry fields. Optional `riderVersion` on the body when embedded rider fields change (optimistic lock on Rider). Responses include `riderVersion`. |
| GET | `/api/v1/meetings/{id}/riders` | `view_races` | List riders entered in the meeting |
| GET | `/api/v1/meetings/{id}/riders/{riderId}` | `view_races` | Get one rider (must be entered in this meeting) |
| PATCH | `/api/v1/meetings/{id}/riders/{riderId}` | `add_scratch_before_close` or `add_scratch_after_close` | Update rider identity fields |
| POST | `/api/v1/meetings/{id}/records/import` | `import_entries_or_records` | Import national (or provincial) records |
| GET/PUT | `/api/v1/meetings/{id}/records/mapping` | `import_entries_or_records` | Map event categories to record categories |
| POST | `/api/v1/meetings/{id}/records/lock` | `review_and_lock_records` | PC locks records |
| GET | `/api/v1/meetings/{id}/branding`, `.../branding/images/{imageId}` | `view_races` | Meeting branding and its images (#272) |
| PUT | `/api/v1/meetings/{id}/branding`, `.../branding/logo` (`DELETE` removes the logo) | `manage_meeting_branding` | Event name, colours and logo. PNG, JPEG or WebP, max 256 KiB and 4096 x 4096 pixels; no SVG. One version covers all branding |
| POST/PATCH/DELETE | `/api/v1/meetings/{id}/branding/sponsors`, `.../sponsors/{sponsorId}` | `manage_meeting_branding` | Up to 8 sponsor logos, in order |
| GET/POST/PATCH | `/api/v1/meetings/{id}/officials` | `manage_officials_and_qr` | Officials list and role assignments (anonymous live-screen row created with the meeting) |
| GET/POST | `/api/v1/meetings/{id}/slot-codes` | `manage_officials_and_qr` | List issued slot codes and the live-screen code, or mint slot codes (section 5.1). Each read that shows a live login link is audited |
| POST | `/api/v1/meetings/{id}/tokens/generate` | `manage_officials_and_qr` | Generate QR tokens |
| POST | `/api/v1/tokens/{id}/revoke` | `invalidate_qr_token` | Revoke and optionally re-issue |

**Officials writes:** `PATCH .../officials/{id}` on the anonymous live-screen official (name or roles) returns **409** with code `live_screen_immutable`. `GET .../slot-codes` writes an `official.codes_view` audit row only when it returns at least one working login link.

Entry and rider GET responses include **CSA ID only for official roles** (not Live Screen). Live SSE and live-screen payloads **never** include CSA ID (sections 6.3 and 6.5 D).

**Races and start lists**

| Method | Path | Purpose |
|---|---|---|
| GET/POST/PATCH | `/api/v1/meetings/{id}/races`, `/api/v1/races/{id}` | Programme and race setup |
| PATCH | `/api/v1/races/{id}/status` | Change state dropdown (permission checked); `cancelled` needs reason; cannot set `official` or `corrected` (section 4.7) |
| GET/PUT | `/api/v1/races/{id}/start-list` | Build, seed, reorder, set start positions |
| POST | `/api/v1/races/{id}/start-list/close` / `open` | Close or reopen the start list |
| PATCH | `/api/v1/races/{id}/riders/{entryId}/status` | Set status code |

**Start list PUT when closed:** A Race Secretary (or any role without PC override) who PUTs the start list (order and membership) while `start_list_closed_at` is set gets 409 `start_list_closed`. The PC may still edit a closed start list. Rider status PATCH is governed by section 5.6 (WD and DNQ remain available to the Race Secretary after close until the race starts; DNS before start for Judge Referee; PC override as in the matrix). Repeat close or open requests that leave the list in the same state return 200 with the current race without bumping `version`, changing `start_list_closed_at`, or writing an audit row.

**Scoring**

| Method | Path | Purpose |
|---|---|---|
| PUT | `/api/v1/races/{id}/sprints/{sprintNo}` | Enter or correct the four places of an intermediate sprint; the final sprint is rejected, because it comes from the final-lap order |
| POST | `/api/v1/races/{id}/lap-events` | Record +1 / −1 lap |
| POST | `/api/v1/races/{id}/lap-events/{lapEventId}/void` | Void a lap event |
| PUT | `/api/v1/races/{id}/final-lap-order` | All riders across the line on the final lap |
| PUT | `/api/v1/races/{id}/finish-order` | Scratch / 1500m order, draws |
| PUT | `/api/v1/races/{id}/winner-time` | Winner's time (manual stopwatch); in a combined 1500m, optionally one for each category winner |
| GET | `/api/v1/races/{id}/results` | Computed results incl. category split |
| POST | `/api/v1/races/{id}/sign-off` | Provisional → official; confirms record flags |
| POST | `/api/v1/races/{id}/reopen` | PC: official → corrected |

**Live**

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/live/{meetingId}/events` | SSE stream |
| GET | `/api/v1/live/{meetingId}/snapshot` | Full current state for (re)load |

### 6.3 Real-time updates (SSE) — Decided (24 Dec 2026)

- Events: `race.updated`, `results.updated`, `status.updated`, `record.flagged`, `meeting.updated`, and `heartbeat` every 15 s.
- Each event has an increasing id. On reconnect the browser sends `Last-Event-ID`; if the server cannot replay, the client fetches the snapshot.
- Event ids are `<server start id>-<n>`. When the server cannot replay (unknown prefix after a restart, or the id is older than the replay buffer) it sends a `resync` event and the client fetches the snapshot, then streams with `?after=<snapshot lastEventId>`.
- Payloads for the live screen never include CSA ID or internal ids beyond what the screen shows.

**Reconnect, restart and revocation rules (design review):** these close the gaps where updates would otherwise be lost without anyone noticing.

1. **Server restart.** Event ids are kept in memory and would start again from 1, so a phone holding id 500 would look up to date. Every id therefore carries a prefix that is new for each server start (`<start id>-<n>`). An unknown prefix means the server cannot replay: the client fetches the snapshot.
2. **No gap between snapshot and stream.** The snapshot includes the id of the last event it contains (`lastEventId`), and the client opens the stream with `?after=<lastEventId>`. The browser sends `Last-Event-ID` only on its own automatic reconnects, so the first connect must use `?after=`. When both are present, `Last-Event-ID` wins because it is newer.
3. **Error responses.** The browser's `EventSource` stops for good on a non-200 response such as the 502 Caddy returns while the app restarts. The client must not rely on automatic reconnects: it closes the failed stream and reconnects itself, with increasing delays (capped), and shows "reconnecting" (SPEC.md 6.4).
4. **Silent connections.** If no event, heartbeat included, arrives for about 40 s (more than two missed 15 s heartbeats), the client shows "reconnecting" and starts the stream again. It also checks the stream when the phone is unlocked or the tab becomes visible again.
5. **Revoked token.** Revoking (or re-issuing) a token closes that token's open streams at once. Streams of other tokens stay open, and the client does not retry with the revoked token: after a failed stream it first asks `GET /api/v1/auth/me`, and on 401 it stops, shows "Signed out — scan your QR code" and blocks saving. Drafts stay on the phone.
6. **Several tabs.** Browsers allow about six HTTP/1.1 connections per site, and each open stream uses one, which matters for the all-in-one demo laptop. In production, HTTP/2 through Caddy avoids the limit. On plain HTTP/1.1 (local demo), keep to one live tab per browser; streams are not shared between tabs in V1.

Each rule has a test when live updates are built, including a server restart behind Caddy.

### 6.4 Flaky Wi-Fi behaviour — Decided (24 Dec 2026)

- The phone shows a clear connection indicator (connected / reconnecting / offline).
- **While offline, result entry is disabled** with a visible "Offline — not saved" message rather than queued silently, so officials never believe an unsaved result was recorded. Retrying a save is safe because writes carry the resource version and an idempotency key (`Idempotency-Key` header).
- On reconnect the screen reloads the latest state automatically, **but never over work the official has not saved (design review)**. A half-entered form stays on the phone as a draft, clearly marked "Not saved", through a dropped connection, a page reload, a 409 or a live update. The new server copy is shown beside it, and the official chooses which to keep. Drafts are never sent automatically.
- If a save gets no answer, the phone shows "Not confirmed" and retries with the same idempotency key.
- The PWA caches only the app shell; results always come from the server. Drafts are the only race data kept on the phone, and are deleted on save, discard or logout.

### 6.5 Screen specs

General: mobile-first, large tap targets (at least 48 px), high contrast, large rider numbers, readable in bright sunlight, works on phone portrait and laptop.

**A. Race Secretary**
1. Meeting setup: name, dates, venue, track length, level.
2. Entries: download sample CSV, import CSV with dry-run error report, list, add/edit rider form (day entries and corrections), attach CSA ID.
3. Records: import national records file, category mapping, view imported records, request PC lock.
4. Programme and races: create races, set discipline, group, categories, distance; combined-group distance suggestion (shortest).
5. Start list: add eligible riders, drag to reorder (rail/blue band optional per meeting), close start list, swipe WD (RS) or DNS (Judge Referee; PC either).
6. Officials: officials list, role assignments, generate and print QR sheet, revoke/re-issue tokens.

**B. Judge (+ Judge Referee actions)**
1. Race picker: today's races with state.
2. Points Race: sprint form with four place slots for each intermediate sprint, tap rider numbers; running points table; final-lap order entry for **all** riders (tap in order, drag to fix, or type places), which also gives the final sprint.
3. Scratch / 1500m: finishing order entry (top 3 required, every finisher in a combined race), draw toggle, winner's time entry (required for 1500m; optional for each category winner in a combined 1500m).
4. Judge Referee actions (shown only for that role or PC): lap gain/loss buttons per rider, mark DNS on the start list before the start, set DNF, DSQ, WBC, REL on the race screen, sign off.

**C. PC**
1. Review screen per race: entries, statuses, sprints, lap events, final-lap order, computed results, category split, record flags pending sign-off.
2. Corrections with reason; every change audited. While a race is `corrected`, the server requires the reason from every role on every screen (400 `correction_reason_required`, #482). This includes a category or province change on **Entries** that affects the race (#504).
3. Sign off (provisional → official), confirm record flags.
4. Reopen official → corrected.
5. Override any race-day role action; adjust officials/QR on the day.

**D. Combined live screen**
1. Header: meeting name, race name, category/group, distance, round, and a large state banner: **PROVISIONAL** (amber) until signed off, **OFFICIAL** (green), **CORRECTED**, **CANCELLED** with reason.
2. Current race: running Points Race table (position, race number, full name, category, province/club, points, last sprint), sprint number; Scratch/1500m order with winner's time.
3. Record banner when a 1500m time matches or beats a record, marked "awaiting sign-off" until confirmed.
4. Next races list.
5. **Shows race number, full name, category and province/club for all riders, including youth. Never shows CSA ID** (decided 24 Dec).
6. Big-screen layout (TV/projector) and phone layout; high contrast for bright sunlight.
7. Per-meeting branding (#272, #273): event name and logo in a header band in the event's colours, and a footer strip where sponsor logos take turns. The results area keeps its standard colours.

---

## 7. Import Formats (Entries CSV, National Records & Programme)

### 7.1 Entries CSV (decided 24 Dec)

Header, exact order:

```
race_number,first_name,last_name,gender,category,province_or_club,csa_id,events
```

| Column | Required | Rules |
|---|---|---|
| race_number | Yes | 1–4 digits (proposed); unique within the meeting |
| first_name | Yes | Non-empty, trimmed |
| last_name | Yes | Non-empty, trimmed |
| gender | Yes | `M`, `W` (also accept `Men`/`Women`, proposed). `X` and Open/mixed aliases are **rejected** with a row error (deferred for V1) |
| category | Yes | Must match a known category (case-insensitive, with aliases such as "Under 17 Boys" → U17 Boys) |
| province_or_club | No (proposed) | Free text |
| csa_id | No | Optional; never shown publicly |
| events | Yes | Disciplines separated by `|` or `;` (proposed): `points`, `scratch`, `1500m` |

- **National ID numbers are never imported.** A column that looks like a national ID (13 digits) is rejected with a clear error.
- Encoding UTF-8 (BOM tolerated), comma-separated, RFC 4180 quoting.
- Import is **dry-run first**: the screen lists every row error (row number, column, problem) and commits only if the user confirms. Proposed re-import behaviour: merge by race number, show changes before applying.
- A downloadable sample is provided: `docs/sample-entries.csv` (synthetic names only).

### 7.2 National records import (V1: manual)

- Source: the Cycling SA national records workbook ("Revision: August 2025") or a CSV saved from it. V1 reads `.xlsx` directly and CSV.
- Sheets used: `SA Records-Men` and `SA Records-Women`. Find the block whose title is `Men's 1500m (Rolling Start)` or `Women's 1500m (Rolling Start)`, then read rows under the header `Category, Time, Competitor, Province, Location, Date` until the next blank row or next block title.
- **Time formats to handle:** text or numeric cells; `1:33.44`, `02:12.2`, `2:07.079`; comma decimals (`1:33,44`) as a safety measure (proposed). Normalise to milliseconds.
- **Empty records** shown as `-` are skipped (no record).
- **Category normalisation:** `U/13` → `U13`, `U/17` → `U17`, trim spaces, case-insensitive.
- **30-34 rows:** the copy the maintainer reviewed carried a "Remove – no longer age group" note, but that note is the maintainer's review note, not official data. Whether the official list still has 30-34 is open (section 10). **Proposed default:** import 30-34 if present and let the Race Secretary exclude it in the mapping screen.
- **Women's masters:** women have a single `Open Masters` band, men have 5-year bands. The mapping handles this.
- The Race Secretary maps each event category to a record category; the mapping is saved per meeting.
- Provincial records use the same format when a province supplies them.
- Records are reviewed by the PC and then locked; locked records cannot be edited on site.

---

### 7.3 Programme import (V1, proposed default)

- Races can be bulk-added from an `.xlsx` (first sheet) or `.csv` file on the draft Programme page (**Import programme**). Same people and rule as building the programme by hand: `build_programme_before_publication`, refused with **409** `programme_locked` once the programme is published.
- Columns (header row, case-insensitive): `event_no`, `discipline` (`points`, `scratch`, `1500m`), `group_name` (optional), `categories` (one or more category ids or names, separated by `;`), `distance`, `unit` (`m`, `km`, `laps`), `sprint_interval` (optional, Points Race only), `day` (optional; 1 is the first day, and it may not be past the last day of the meeting). An empty `group_name` is built with the shared naming rule of issue #293: one category keeps its name ("Elite Men"); categories ending in the same word merge ("Elite & U23 Men"); anything else is joined with " / ". The Programme form uses the same rule as an editable suggestion.
- Dry run first: previews every race with computed laps and ridden distance, and lists every row/column error (invalid values, unknown categories for the meeting level, duplicate event numbers in the file or against the existing programme). Nothing is saved until the official confirms.
- Commit re-validates against the current programme and creates all races in one transaction (all-or-nothing). It needs an `Idempotency-Key` (**400** `idempotency_key_required` when missing) and writes one `programme.import` audit row. Import only adds races; it never edits or replaces existing ones.
- Limits: 4 MiB upload (base64 JSON body), 16 MiB uncompressed `.xlsx` (counted while unpacking, not taken from the sizes the file declares), `PROGRAMME_IMPORT_MAX_ROWS` = 500 races per file.
- A downloadable sample is served by the API (`GET /api/v1/programme/sample.csv`); it works fully offline.

## 8. Security, POPIA, Audit Trail & Non-Functional Requirements

### 8.1 Security

- Follow the **OWASP Top 10** and the **OWASP ASVS** checklist (level 1 minimum for the pilot, proposed).
- Server-side authorisation on every write; deny by default.
- Input validation with shared schemas; output escaping by React defaults; parameterised SQL only.
- Security headers: Content-Security-Policy, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`.
- Cookies HttpOnly, SameSite=Strict, and Secure by default (section 5.2; local plain-HTTP exception only). Rate-limit login and admin login.
- Dependencies scanned by Dependabot; code scanned by CodeQL (section 9).

**Short threat model**

| Threat | Mitigation |
|---|---|---|
| A spectator on the venue Wi-Fi tries to change results | Signed role tokens; server-side RBAC; live-screen token is read-only; HTTPS on the LAN |
| A leaked QR token | Bound to one role and one meeting; revocable immediately; re-issue; audited |
| A spoofed ESP32 timing unit | Not applicable in V1 (no timing hardware); revisit when hardware is added |
| Tampering with results | Permissions, optimistic locking, append-only audit log, sign-off, PC-only reopen |
| Lost or stolen laptop | Data limited to rider names, numbers, categories, clubs; no national IDs; disk encryption recommended |

### 8.2 POPIA

- **Never store national ID numbers.**
- Store only: first name, last name, gender, category, province/club, race number, optional CSA ID.
- **CSA ID is never shown publicly.**
- The public live screen shows race number, full name, category and province/club for all riders, including youth (decided 24 Dec).
- Retention (proposed): keep meeting data until results are published and archived, then export and wipe from the laptop; System Admin performs wipes.
- **Wipe confirmation (decided 31 Dec):** besides the typed phrase, the System Admin re-enters their password, so an unattended unlocked admin session cannot wipe the laptop. A wrong password is rejected with 403, written to the audit log (`admin.wipe_failed`, no password stored), counts toward the admin-login failure limit (section 5.4), and nothing is removed. Once that limit is reached the check is slowed down, as for admin login: a wrong password gets 429 without another audit row, and the correct password still wipes (#542).
- **What a wipe covers (design review):** the database including the audit log, `/data/backups`, sessions and signing keys. The app then lists what it cannot reach: the copies in `TCS_BACKUP_DIR` and any cloud copy, which are wiped separately.
- **Test, demo and CI data is synthetic only — never real rider names.** Older templates contain real rider names and must not be used as test data.

### 8.3 Audit trail

- Append-only table (no UPDATE or DELETE through the app), enforced in the database with SQLite triggers (**design review**).
- A full laptop wipe is the only way audit rows are removed, because they contain personal data. The new audit log starts with an entry recording the wipe (**design review**).
- Records who (token, role, name), what (action, entity, before/after), when (server time), and reason where given.
- Logged: result entries and corrections, status changes, state changes, sign-offs, reopens, imports, token issue/revoke, record locks, demo-mode switches, backups, restores, wipes.
- **Entry and rider write actions (V0.2):** `entry.create`, `entry.update` (structural programme change), `entry.correct` (correction fields only), `entry.change_category`, and `entries.import`. Programme bulk import writes `programme.import`. Rider `PATCH` corrections use the same `entry.*` action names (not `rider.update`), with `entity` `rider` where the rider row changed.
- **Viewable by System Admin only** (decided 24 Dec).

### 8.4 Non-functional requirements

| Area | Target (proposed unless noted) |
|---|---|---|
| Load | **50–100 concurrent phones** (decided goal); live updates visible within 2 s at p95 on venue Wi-Fi |
| Availability | Runs a full race day without restart; survives phone disconnects |
| Backup | Automatic snapshots; restore tested before the dry run |
| Browsers | Current and previous major versions of Chrome on Android, Safari on iOS/iPadOS, Chrome/Edge/Firefox on desktop |
| Readability | High contrast, large type, checked outdoors in bright sunlight |
| Time | Server clock is the reference; laptop clock checked at setup |

### 8.5 Testing — Decided (24 Dec 2026)

- **Vitest:** unit tests for the scoring engine (all worked examples below) and integration tests for the API, permissions and imports.
- **Playwright:** end-to-end tests per role screen (Race Secretary, Judge, Judge Referee, PC, live screen).
- **k6:** load test with simulated phones (50–100 concurrent). Run with `npm run test:load`, not in CI; a small Node script holds the live streams open, which k6 cannot do.
- Scripted API/UI test runner for staging (replaces the timing simulator in V1).

### 8.6 Acceptance criteria and worked examples

All example riders are synthetic.

**Example 1 — Points Race, 250 m track, 10 km (40 laps), sprint every 10 laps (sprints at laps 10, 20, 30, 40)**

| Sprint (lap) | 1st | 2nd | 3rd | 4th |
|---|---|---|---|---|
| 1 (10) | 11 | 12 | 13 | 14 |
| 2 (20) | 12 | 11 | 15 | 13 |
| 3 (30) | 11 | 15 | 12 | 16 |
| Final (40) | 15 | 11 | 12 | 13 |

Lap events: rider 16 gained a lap (+20); rider 14 lost a lap (−20).

Final-lap order across the line (all eight riders): 15, 11, 12, 13, 17, 18, 16, 14

| Rider | Sprint points | Laps | Total | Final-lap position | Place |
|---|---|---|---|---|---|
| 16 | 1 | +20 | 21 | 7 | 1 |
| 11 | 5 + 3 + 5 + 6 = 19 | 0 | 19 | 2 | 2 |
| 15 | 2 + 3 + 10 = 15 | 0 | 15 | 1 | 3 |
| 12 | 3 + 5 + 2 + 4 = 14 | 0 | 14 | 3 | 4 |
| 13 | 2 + 1 + 2 = 5 | 0 | 5 | 4 | 5 |
| 17 | 0 | 0 | 0 | 5 | 6 |
| 18 | 0 | 0 | 0 | 6 | 7 |
| 14 | 1 | −20 | −19 | 8 | 8 |

Rider 16 totals 21 and wins; rider 11 is second with 19. Riders 17 and 18 are tied on 0, so the final-lap order decides. If riders 12 and 17 had both finished on 14 points, the one higher in the final-lap order would place ahead.

Acceptance:
- Given the sprints and lap events above, when results are computed, then totals and places match the table.
- Given an incomplete final-lap order, when the judge tries to finish the race, then a warning lists the missing riders.
- Given the final-lap order above, then the final sprint is 15, 11, 12, 13 without being entered separately.
- Given two riders on equal points, then the one higher in the final-lap order is placed ahead.

**Example 2 — Combined Points Race, Elite & U23 Men**

- During the race points are awarded by position across the line regardless of category.
- At the end, U23 riders get a U23 place generated from the same order; an U23 rider placed 2nd overall among a field where one Elite is ahead is 2nd in the Elite result (`category_place` 2) and 1st in the U23 sub-classification (`sub_classification_place` 1).

**Example 3 — 1500m record check**

- Record for the category: 1:50.00 (synthetic). The race has one category unless stated.
- Winner's time 1:49.80 → `national_broken`, pending sign-off.
- Winner's time 1:50.00 → `national_equalled`, pending sign-off.
- Winner's time 1:50.01 → `none`.
- Winner's time 1:40.00 on a 457 m track over 3 laps (1371 m) → `none`, with the "not checked against records" message.
- Winner's time 1:49.80 in a race combining Elite and Junior Men → `none` for every rider, with the "combined race" message.
- Two riders draw for first in 1:49.80 → both get 1:49.80 and `national_broken`, pending sign-off.
- After the PC or Judge Referee signs off and confirms, the flag becomes official on the live screen.
- Missing winner's time blocks moving the 1500m to provisional.

**Example 4 — Scratch Race draw**

- Order: 21, 22 and 23 judged a draw for 2nd, 24 next. Places: 21 = 1, 22 = 2, 23 = 2, 24 = 4.
- In a combined Scratch Race with ten finishers and only the top 3 entered, moving to provisional gives a warning that lists the other seven.

**Example 5 — Permissions**

- A Judge session calling sign-off gets 403.
- A Judge Referee session calling reopen gets 403; PC succeeds.
- A Live Screen session calling any write gets 403.
- Changing a distance after publication is rejected for every role.
- Setting `official` through the status endpoint is rejected for every role, including PC.
- Changing a sprint while the race is `official` gets 409 for every role; it works after the PC reopens the race.
- Signing off with an old `results_version` gets 409.
- On an empty system, the System Admin can create a meeting and issue the Race Secretary's QR code.

**Example 6 — Entries import**

- Importing `docs/sample-entries.csv` succeeds.
- A duplicate race number, an unknown category, or a 13-digit value in `csa_id` is reported with row and column and nothing is committed.

---

## 9. CI/CD, GitHub Security Baseline & Deployment

### 9.1 Hosting and planning (decided)

- The project stays on **GitHub (superbole)**. Optional, for learning: mirror to GitLab.com.
- Cursor builds; Claude reviews pull requests; both use this spec.
- Milestones per release, priority labels must/should/could, Projects board, Discussions for ideas.

### 9.2 GitHub security baseline (15 Dec 2026)

1. Passkey or 2FA on every account with access.
2. Protected `main`: pull requests and review required, no direct pushes, no force-push or deletion.
3. Pin third-party Actions to full commit SHAs; Dependabot keeps pins up to date.
4. Default `GITHUB_TOKEN` permissions read-only; extra permissions per job only when needed.
5. Require approval before workflows run on pull requests from forks or first-time contributors.
6. As few CI secrets as possible; environments with protection rules for deploy secrets; never print secrets or upload debug artifacts containing them.
7. Cursor and Claude apps get access to this repository only, with the fewest permissions possible; fine-grained tokens with expiry.
8. Keep the CodeQL Action at 4.39.7 or later; turn on secret scanning with push protection.
9. `CODEOWNERS` so changes under `.github/workflows` need @superbole's review.
10. Check for unexpected workflow runs, gaps in run numbers, or odd pull requests such as "docs: dependency audit notes".
11. Trivy Actions may run only at a commit SHA on the approved allowlist (`.github/trivy-action-allowlist.txt`); CI fails otherwise.

### 9.3 Pipelines

| Trigger | Jobs |
|---|---|---|
| Pull request | Install, lint, type check, unit + integration tests, Playwright e2e, build, CodeQL, dependency review |
| Merge to `main` | Same checks, build image, deploy to **staging**, run **scripted API/UI test runner** against staging |
| Tag `vX.Y.Z` | Build Docker image, push to **GHCR** (`ghcr.io/superbole/track-cycling-system`) with tags `X.Y.Z`, `X.Y`, `stable` or `beta`; create GitHub Release with notes and install instructions |
| Tag `vX.Y.Z-beta.N` | Same, tagged `beta` |

- **ESP32 firmware build and the fake-ESP32 timing simulator are deferred out of V1 CI/CD** (decided 24 Dec). Staging is tested with scripted API/UI results that go through the same API the phones use.
- Staging: a small cloud instance or spare laptop running the same image.

### 9.4 Deployment

- `docker compose` file with the app and optional Caddy for local HTTPS; data volume `tcs-data`.
- Cloud pilot: same compose file behind the provider's HTTPS.
- **Race laptop updates only at home, while online, during setup.** Never update at the track.
- **One-command rollback** to the previous image, which stays installed: e.g. `./tcs rollback`.
- Upgrades take an automatic backup before running migrations.
- **Release channels:** `stable` for organisers, `beta` for testing.
- Semantic versioning.

---

## 10. Open Officiating / TD Decisions (Non-Blocking for V1)

V1 treats these as configurable or uses the proposed defaults above.

| # | Item | Status | V1 handling |
|---|---|---|---|
| 1 | Distances table approval: youth distances, U23 distances, combined masters band distance, which UCI Points table nationals use | Comparison table to go to the TD | Distances configurable per race |
| 2 | U23 podium policy (U23 rides inside Elite; U23 rider placing among Elites also takes the Elite medal) | Observed 2026 practice | Sub-classification generated from one order |
| 3 | Whether Masters 30-34 exists, and whether it is in the official records | Check official workbook or CSA PDF | Import if present; mapping can exclude |
| 4 | Starter / Assistant Starter exact title and line-side powers | Pending TD | Not in V1 app |
| 5 | Program Director role | Pending TD | Not in V1 app |
| 6 | 3 or 5 stopwatches per effort, for later manual timing | To confirm with the technical commissioner | Not relevant to V1 (single manual winner's time) |
| 7 | Who records lap gains and losses (Judge Referee?) | Maintainer's understanding, to confirm | Judge Referee + PC override |
| 8 | Default front-against-the-rail start position for combined bunch races | Race Secretary decides on the day; TD may want a default later | Manual assignment |
| 9 | Non-Omnium bunch-race start order when no standings exist | Maintainer's proposal, to confirm | Manual assignment |
| 10 | Where provincial records come from | Open | Manual import when available |
| 11 | Junior individual pursuit distance questions | Open, not a V1 discipline | None |
| 12 | Open-source licence | Decided 24 Dec 2026: Apache-2.0 | `LICENSE` file |
| 13 | Whether Elite with U23 counts as a combined race for 1500m records | Pending TD | Counts as combined, so no records |

---

## Appendix A — Superseded notes

| Earlier note | Superseded by |
|---|---|---|
| "The rider's unique ID for an event is simply their race number." | 21 Dec rider identity: internal rider row, race number as event-day ID, optional CSA ID as cross-event key |
| "Scratch Race data: record the finishing position of every rider" | Winner's time and top 3 required; all positions optional, except in combined races, where every place is required (24 Dec) |
| "DNF, DSQ and WBC can be set by the judge and the PC" | Confirmed: Judge Referee and PC, not judges |
| "When riders are tied on points, their placing in the final sprint decides." | 21 Dec: higher placing across the line on the final lap; all riders' final-lap positions captured |
| ESP32 firmware built in the release pipeline; staging runs the timing simulator | 24 Dec: deferred out of V1 CI/CD |
| "Remove – no longer age group" notes on 30-34 record rows | Maintainer's review notes, not official data |
