# Race Secretary

**Status:** Skeleton. Fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 A, 7.1.

## What this role does

Entries, CSV import, start lists, day entries, WD on the start list, officials list and QR tokens, programme setup before publication.

## Sign in

1. Scan your Race Secretary QR code (or open the login link from the phone camera).
2. Confirm the meeting name and your role on the home screen.

QR codes are generated on the device that runs the meeting (SPEC.md 2.6). There is no password for this role.

The home screen rechecks your session every 15 seconds. If the server cannot be reached, or it returns an error other than "signed out", you stay signed in on screen and a red "Offline or session not confirmed" banner appears under **Your session**. The banner clears by itself once a recheck succeeds. If the server says you are signed out, the session block disappears and you need to scan your QR code again.

## Permissions (V1)

Allowed (see SPEC.md 5.6 for the full matrix):

- View races, start lists and results
- Enter manual 1500 times from handwritten timesheets
- Mark WD on the start list (swipe); open/close start lists; drag to reorder and add eligible riders
- Add or scratch riders before a relevant start list closes; change category before a relevant start list closes and before racing starts; correct rider details (names, club, race number, CSA ID) after close
- Edit meeting details and build programme/schedule/distances **before publication**
- Cancel a race before racing starts (proposed)
- Import entries CSV or records; manage officials and QR tokens; invalidate leaked tokens
- Import a setup bundle (manual refresh of laptop cached server data)
- Print/export result sheets when that feature exists (EF)

Not allowed:

- Result sign-off, reopen of official results, DNF/DSQ/WBC/REL, lap gains/losses
- Most race-day scoring edits (sprint places, finishing order, final-lap order)
- Changing distances after publication
- Audit log, wipe, or demo mode (System Admin)

## Quick walkthrough: from programme to start lists

The home screen and the **Programme** screen show a **Meeting checklist**. It ticks off each step and links to the next one. The steps, in order:

1. **Check meeting details.** Name, dates, venue and track length. The System Admin sets these when the meeting is created.
2. **Build the programme.** Open **Programme**, tap **Add race**, and enter event number, group, categories and distance for every race.
3. **Add entries.** Open **Entries** to add riders one at a time, or **Import CSV**. A rider can go on a race's start list only when their category is one of that race's categories and their events include that race's discipline.
4. **Publish the programme.** Before you publish, **Programme** lists what publishing locks (adding or editing races, distances, sprint intervals and meeting details) and what it does not lock (entries, and start lists). Publishing does **not** create start lists. Start lists can also be prepared before you publish.
5. **Prepare start lists.** After publishing, the screen tells you the next step. Each race has its own start list: tap **Start list** in that race's row (it shows how many riders are listed and how many are waiting to be added), then tap **Add N riders**. To do every race at once, tap **Add eligible riders to all open start lists** on **Programme** and confirm. This adds only eligible riders who are not already listed, keeps the existing order and rider statuses, and skips closed start lists. If one race fails, the others are still saved and the screen names the race that was not changed.
6. **Close start lists** when each order is final.

If a start list is empty, it says how many entries are eligible. If none are, it explains the category and discipline rule and links to **Entries**.

## V1 workflows

### Meeting and programme

- [ ] Open the meeting the System Admin created and complete its details (name, dates, venue, track length, level).
- Track length must be 250 m, 333.33 m or 457 m. Level is `national` or `provincial`. Provincial meetings need a province.
- Meeting edits use `PATCH /api/v1/meetings/{id}` with `If-Match` / `version` and an `Idempotency-Key`. After publication, meeting details cannot be edited.
- [ ] Open **Programme** (`/meetings/{meetingId}/programme`) and add races (Points Race, Scratch Race, 1500 straight finals).
- [ ] Set event number, group name, categories, distance (value + unit `m`, `km`, or `laps`). Laps and ridden distance are computed from the meeting track length. The **group name** is the display name of the race (for example "Elite & U23 Men"); it appears in the Programme table, the start-list heading and the live screen. It is filled in for you from the selected categories and follows them until you type your own; **Restore generated name** brings the suggestion back. Editing a saved race keeps its saved name. The group name does not decide who can ride: the selected categories and discipline do. Press **?** beside a field for help (click, tap, or keyboard; Esc closes it).
- The Programme table's **Distance** column shows the entered distance and lap count (for example `10 km · 40 laps`, or `40 laps`). Tap, click, or press Enter or Space on the value (it is a button) to show or hide the full laps and ridden distance underneath; the editor preview shows the same. If the ridden distance differs from laps × track length (start line moved), a "Ridden … m" note appears under the value — check it before publication, because it is used for record checks.
- [ ] For Points Race, sprint interval defaults from track length (10 laps on 250 m, 8 on 333.33 m, 5 on 457 m) and can be overridden per race until publication; after publication it is locked like distance fields.
- [ ] For combined categories, use **Use shortest** when single-category races already exist in the programme (shortest ridden distance among those categories).
- [ ] Change race state with the status dropdown (`scheduled` through `cancelled`). `official` and `corrected` are set only via sign-off/reopen (not this screen). Cancelling requires a reason; you cannot change the reason by cancelling again. Races are never deleted.
- [ ] As Race Secretary you may move a race only between **`scheduled` and `start_list`**. Once a race is **`racing` or `provisional`**, you cannot move it back to `scheduled` or `start_list` on this screen (the API returns `403`). Only the PC may roll a race back from racing/provisional (override).
- [ ] After a race is **cancelled**, its row is locked like an official result: the programme screen disables **Edit** and the status dropdown, and the API rejects further setup or status changes with `race_locked`.
- [ ] **Who may cancel (SPEC.md 5.6):** Race Secretary before racing starts; Race Director before the programme is published; PC in any state. If you hold more than one of those roles, you may cancel when any of them allows it.
- [ ] In a meeting of more than one day, choose the **Day** of each race; the list offers the meeting's dates, and the Programme table shows the day. The Points Race picker then shows only the races of the same day. **Add several races** sets one day for all the races it makes, and **Duplicate** keeps the day. The meeting cannot be made shorter while a race is on one of the days being removed: the message names the races, so move them or clear their day first.
- [ ] **Reorder races** (before publication): on **Programme**, drag a race by the ⠿ handle (mouse or touch) to a new row; a line shows where it will land. Or use the **↑ / ↓** buttons. With the handle focused, **Arrow Up / Arrow Down** also move the race. The move is saved at once as one change: the programme's existing event numbers are handed out again in the new order, so numbers never clash. Gaps stay (a programme numbered 1, 3, 7 stays 1, 3, 7), and **cancelled races** are ordered like any other race and keep their start list and status. If someone else changed the programme meanwhile, you see a message, the programme reloads and nothing is moved. After publication the handles disappear; race-day reordering is not part of V1.
- [ ] **Publish programme** when ready (`POST /api/v1/meetings/{id}/publish` with `Idempotency-Key` and meeting `version`). After publication, distance fields are locked for every role.

- [ ] **Import programme** (button on the draft Programme page, `/meetings/{meetingId}/programme/import`): add many races from an `.xlsx` or `.csv` file. Download the sample, fill in `event_no`, `discipline`, `group_name` (leave empty to build it from the categories), `categories` (separate several with `;`), `distance`, `unit`, optional `sprint_interval` (Points Race only) and optional `day` (1 is the first day of the meeting). Run **Dry run** to preview every race with its computed laps and to see row and column errors (unknown categories, duplicate event numbers in the file or already in the programme). Nothing is saved until you press **Import programme**; the import is all-or-nothing and is refused after publication. Works offline at the venue. Limit: 500 races per file.
  - **Commas in a distance:** a comma followed by exactly three digits (`1,500`, `12,500`) is read as a thousands separator, so `1,500` is 1500, not 1.5. Any other single comma (`2,5`) is a decimal comma, so `2,5` is 2.5. A distance of 1.500 km written with a comma is therefore ambiguous: write it with a point (`1.5` or `1.500`) or give it in metres (`1500`). The unit column does not change this reading.
- [ ] **Add several races** (button on the draft Programme page): tick one or more disciplines and one or more categories, enter a distance for each discipline (and a sprint interval for Points Race if wanted), then press **Preview races**. One separate race is made for every discipline and category, numbered from the next free event number, with the category name as group name. In the preview you can change the event number, group name or distance of any race, or **Remove** a race, then press **Save**. Either all the races are saved or none are; pressing Save again after a network failure does not create them twice. For one race that combines several categories, use **Add race**.
- [ ] **Duplicate** (on each race row of a draft programme): opens a new race prefilled with that race's settings and the next free event number. Change what differs and save.

API: `GET /api/v1/programme/sample.csv`, `POST /api/v1/meetings/{id}/programme/import` (`?dry_run=true` to preview; commit needs `Idempotency-Key`). `GET/POST /api/v1/meetings/{id}/races`, `POST /api/v1/meetings/{id}/races/batch` (up to 60 races, needs `Idempotency-Key`), `GET/PATCH /api/v1/races/{id}`, `PATCH /api/v1/races/{id}/status`, `POST /api/v1/meetings/{id}/races/reorder` (full new order with each race `version`; all-or-nothing, audited as `race.reorder`). Programme edits need Race Secretary (or PC/Race Director) permission before publication; writes use optimistic locking and idempotency like entries.

### Entries

- Canonical categories are seeded, including U23 Men and U23 Women as national-level-only sub-classifications of Elite (`parent_category_id`).
- Race numbers are unique within a meeting. Leading zeroes do not count: `01` and `1` are the same number, and numbers are saved without leading zeroes.
- Optional CSA ID is stored for official use and is never shown on the live screen. National ID numbers are never stored.
- API: `GET/POST /api/v1/meetings/{id}/entries`, `PATCH /api/v1/meetings/{id}/entries/{entryId}`, and rider read/edit under `/riders`. Writes need Race Secretary (or PC) permission, meeting scope, `Idempotency-Key`, and a version on edits.
- [x] **Add or edit day entries** in the app at `/meetings/{meetingId}/entries` after QR sign-in (Race Secretary or PC).

#### Add / edit rider form (V0.2)

1. Open **Entries** from the home screen after QR login, or go to `/meetings/{meetingId}/entries`.
2. Tap **Add rider** or **Edit** on an existing row.
3. Fill in race number, names, gender (Men or Women), category, province/club, optional CSA ID, and events. **Build the programme first:** the form offers only the events (Points Race, Scratch Race, 1500) that have a non-cancelled race for the chosen category, and updates when the category changes. A new rider defaults to Points Race only if the category has one. If no programme exists yet, all three events are shown with a note and a link to **Programme**; entries and CSV imports still work, and riders appear as eligible once matching races are created. When editing, a stored event with no matching race stays selected and is marked "no matching race in the programme". There is no national ID field; a 13-digit lookalike in any text box is rejected. At a national meeting, type the province exactly as it was given for the provincial records import (capitals do not matter). A club name there means only the national record is checked for that rider.
   While you type the race number, the form checks it against the meeting: if another rider already has it, a message under the field names that rider and **Add entry** / **Save changes** stays disabled until you change it (typing `12` while `1` is used is fine). On a new rider, **Use next free number** fills in the lowest unused number. If the server still rejects a duplicate (for example two officials saving at once), the message appears under Race number and your other entries are kept.
4. **Category, gender, and events:** The app loads programme races and locks category, gender, and events when a relevant start list is closed or racing has started (same category and discipline eligibility as the start list). Race Secretary may still fix names, club, race number, and CSA ID after close. Only the PC may add or remove riders, change events, or change category or gender once locked. The province or club of a rider in an **official** 1500 cannot be changed until the PC reopens that race, because the record check uses it. In a reopened 1500 the form asks for a reason, which is kept in the audit log.
5. Tap **Save**. The app sends an `Idempotency-Key` and the entry `version` (and `If-Match`). The PATCH includes only fields you changed. When a rider field (name, gender, or CSA ID) changes, the request also sends `riderVersion` from the version you last loaded or reloaded from the server.

#### Safe saving and 409 conflicts

- Every save uses an **Idempotency-Key** tied to that exact request body. If the network drops after the server saved but before your phone got the response, retry the same save (same fields) and the same key returns the original success instead of duplicating the change. If you change the form after a failed save, the app issues a new key so the server does not respond with `idempotency_key_reuse`.
- If someone else changed the same entry first, the server returns **409 Conflict** with the current entry (including fresh `version` and `riderVersion`).
- The app shows a **Conflict on save** banner with a one-line summary of the server copy (race number, name, entry version, rider version) above your draft. Choose **Keep my draft** (save again on top of the server version) or **Use server copy** (throw your draft away). There is no side-by-side field diff on this screen yet.
- A half-entered rider form is kept on the phone as a draft marked **Not saved**. It survives a dropped connection, a page reload (the form reopens with your draft) and a conflict. It is deleted when you save, tap **Discard draft**, or log out, and is never sent automatically. If the server changed the entry since you started the draft, you are asked to **Keep my draft** or **Use server copy**.
- If a save gets no answer, or the server does not reply within 15 seconds, the page shows **Not confirmed** and your draft stays. Tap **Retry save**; it reuses the same idempotency key, so it cannot save twice (SPEC.md 6.4).

#### Connection indicator and offline (V0.3)

A small pill at the bottom right of every meeting screen shows the connection:

- **Connected** (green): live updates are flowing.
- **Reconnecting…** (amber): the phone lost the connection or heard nothing for about 40 seconds. It retries by itself with growing pauses and picks up what it missed. It also re-checks when you unlock the phone.
- **Offline — results are not saved** (red): several retries failed, or the phone has no network.
- **Signed out — scan your QR code** (red): your QR code was cancelled or your session ended. Saving is blocked, and what you typed stays on the phone. Ask the Race Secretary for a new code and scan it on the same phone.

- While **Offline**, **Add entry / Save changes** is disabled and the form shows **Offline — not saved**. What you typed stays on screen. Save again once the indicator is **Connected**.
- The start list **Save**, **Add riders**, **Close / Reopen** buttons and the entries CSV **Import** button are disabled the same way and show **Offline — not saved**. So are the Programme buttons that save (**Save race**, **Publish programme**, race status, race order, shorten, cancel and the bulk actions) and, on **Officials and QR**, **Save**, **Generate / Re-issue QR**, **Revoke** and the slot codes.
- The setup screens used before the meeting (programme import, records import and mapping) do not block saving offline. A save that cannot reach the server fails and nothing is recorded.

#### Import entries CSV

- V1 import **adds new riders only**. A race number already in the meeting is rejected (dry run and commit). Merge-on-reimport is deferred to issue #146; correct existing rows on the **Entries** form instead.
- Download the sample CSV from **Import CSV** on the home screen or Entries page (`/meetings/{meetingId}/entries/import`), or `GET /api/v1/entries/sample.csv`. The server serves `docs/sample-entries.csv` unless the operator sets **`TCS_SAMPLE_ENTRIES_CSV`** to another readable path on the meeting device. Use synthetic data only in demos.
- Import accepts up to **5 MiB** of CSV text and a shared row cap (see API schema). Larger files are rejected before commit.
- Prepare your file with the exact header row from SPEC.md 7.1.
- Choose the file, run **Dry run**, fix every listed row/column error, then **Import entries** to commit (writes are idempotent and audited). Dry run also flags, per row: a **duplicate CSA ID** in the file, a **rider already entered** in this meeting (same stored CSA ID), or a **CSA ID tied to a different name or gender** than the row.
- API: `POST /api/v1/meetings/{id}/entries/import?dry_run=true` then `POST .../import` with `Idempotency-Key` and `{ "csv": "..." }` body. Race Secretary, Race Director and PC override may import.

#### National records (1500)

1. Open **Records** from the home screen or **Entries** nav (`/meetings/{meetingId}/records`).
2. **Import file:** upload the Cycling SA workbook (`.xlsx`) or a CSV export. V1 reads the men's and women's **1500 (Rolling Start)** blocks only. Use dry run, fix errors, then commit (audited, idempotent).
3. **Category mapping:** match each event category to a workbook category (for example Masters Women Open → Open Masters). Leave **Excluded** for bands you do not use (for example 30–34). Mapping is **gender-specific**: each event category is checked only against records for its own gender, so the table shows a **Gender** column (Men / Women), each choice reads e.g. "Elite (Women's records)", and the row shows the matching 1500 m record time. Men's categories cannot be mapped to women's records or the other way round. Finish mapping before the PC locks records.
   - If a default (or saved) band was not in your imported workbook for that gender (for example after a partial import), the row shows a red note and the band is labelled **not in imported records**. You can still save other changes; the unchanged value is kept. Choosing a different unavailable band is rejected with **400** `records_mapping_invalid`.
   - `GET .../records/mapping` returns a meeting-level **`version`**. Every `PUT` must send that `version`; if another official saved first, the server responds with **409 Conflict** and the current mapping so you can reload and retry (same pattern as meeting entry versions).
   - Only men's and women's event categories can be mapped to a workbook band; unknown category ids or record bands are rejected before save.
4. **Dry run** responses list **`lockedUnchanged`** when a locked record keeps the same time but incoming holder, location, or date differ (the row stays unchanged; this is informational, not a hard error). **`lockedConflicts`** still block a time change on a locked row.
5. After the PC locks records, mapping is read-only on site (same freeze as the record list). Locked rows cannot be changed by re-import or mapping edits. The PC cannot lock until at least one record has been imported (**422** `records_lock_empty`).

API: `POST /api/v1/meetings/{id}/records/import`, `GET/PUT .../records/mapping`, `GET .../records`, `POST .../records/lock` (PC). Upload limit 4 MB (typical national workbook ~2 MB).

### Start lists

Open **Programme**, then **Start list** on a race (`/meetings/{meetingId}/races/{raceId}/start-list`). Eligible riders are entries whose category is on the race and whose `events` include that race's discipline (combined races: all listed categories, positions assigned manually).

On **Programme**, tick **Use rail and blue band on start lists** when the meeting uses rail/blue band (off by default). Turning it off later does not erase stored sides in the database.

- [ ] **Add N riders** appears when eligible entries are not on the list yet (same seed behaviour as before). **Save** is enabled only when order (or rail/blue placement) changed.
- [ ] **Long-press** the grip on each row to pick it up and reorder (hold a moment, about 0.4 s, without sliding). Normal scrolling over the grip does not change order. While a rider is lifted, a **green drop line** shows exactly where they will land when you release, including between the last two riders and at the very bottom of the list (and across **Rail** and **Blue band** when that mode is on).
- [ ] **Keyboard reorder:** focus the drag handle on a row, then use **Arrow up** / **Arrow down** to move that rider one position (no long-press).
- [ ] Swipe a rider **left** for **WD** until the race starts; cleared scratch riders return to the list when permitted. **DNS** is recorded by the **Judge Referee** or **PC** (not Race Secretary; Starter is out of the V1 app). If another official changed the same rider first, your change is not saved: the list reloads and says which role made the change, so you can check it and try again.
- [ ] **Close start list** before racing when you are ready. Confirm if you have unsaved order changes. While closed, **Save** on the start list (PUT order/membership) returns **409** `start_list_closed` for Race Secretary; only the PC can reorder (override). **WD** swipes still work after close until the race starts (SPEC.md 5.6). Calling **close** or **reopen** again when the list is already in that state succeeds with **200** and does not advance the race `version` or change `startListClosedAt`. **Close** and **reopen** after the race is **racing** or **provisional** are **PC only**.
- [ ] **DNF**, **DSQ**, **WBC** and **REL** are set by the Judge Referee or PC; DNQ is set from the **Rider status** panel under the list (the status legend is shown beneath it).
- [ ] After close, adding or editing riders on **Entries** for that race's category and discipline is **PC only** (server-enforced; CSV import uses the same rule per row).
- [ ] If a status change fails because someone else saved the list first, reload and retry (common after a reorder bumps row versions).

API: `GET/PUT /api/v1/races/{id}/start-list`, `POST .../start-list/close` and `.../open` (race `version` + `Idempotency-Key`), `PATCH .../riders/{entryId}/status` (row `version`). `Race.startListClosedAt` is set on close for downstream entry checks.

### Officials and QR

- [x] Open **Officials & QR** at `/meetings/{meetingId}/officials` after QR sign-in (Race Secretary, Race Director, PC, or System Admin per SPEC.md 5.6).
- [x] **Add official** with one or more roles. The combined live-screen row is created automatically when the meeting is created.
- [x] **Edit** name and roles; unchanged saves are a no-op and do not block later edits after the meeting closes.
- [x] **Generate QR** or **Re-issue QR** (revokes the previous active token and issues a new one). The new code appears below the list, with **Print** and **Copy link**. Hand it out then: a named person's code is not shown again. **Revoke** invalidates a leaked token without re-issuing. Both actions ask you to confirm and name the official; confirming your own login warns that you will be logged out on this device.
- [ ] Check active session counts on each token; more than one device may mean a copied QR code.

#### Single-use role codes

- [x] Under **Single-use slot codes**, pick a role and the number of slots, label each one if you like, then **Generate**: for example three Judge codes and one PC code. Codes are not tied to a person. Each one shows as a QR code with **Copy link**.
- [x] **Show issued codes** brings them back later, with the live screen code. Unused codes show their QR code again; a code in use shows since when and when it was last seen. **Print codes** prints the unused ones. Each viewing is written to the audit log.
- [x] The **first device that scans a code claims it**. The code is bound to that device, and every later scan, from any device, is refused with "This code has already been used".
- [x] **Labels are optional.** Use the least information that helps: a number such as "Judge 1" or initials. Avoid full names and never enter phone numbers (POPIA).
- [x] Only the phone that claimed the code can **save changes** or show the issued codes with it. If someone copies its login to another browser, that copy is refused with "This device could not prove that the login belongs to it". On the official's own phone, that message means the browser data was cleared: reload first, then re-issue the slot.
- [x] If a phone is lost, or the browser data is cleared, **Re-issue** that slot: the old code, its device binding and its sessions are ended and a fresh code is created.
- [x] The live screen keeps its own read-only code, which works on any number of screens.
- [x] If a phone scans its own code a second time (for example after the login cookie was lost), it is still refused. Do not try again: **Re-issue** the slot and give the official the new code.

QR login (API): scan opens `https://<host>/login#t=<token>` (fragment only). Writes use `Idempotency-Key`. Endpoints: `GET/POST/PATCH /api/v1/meetings/{id}/officials`, `GET/POST .../slot-codes`, `POST .../tokens/generate`, `POST /api/v1/tokens/{id}/revoke` (optional `reissue`).

## Meeting branding (event name, logo, colours, sponsors)

Race Secretary, Race Director, System Admin (and the PC as override) can set the meeting's branding; every other role, including the Live Screen, can only read it.

- Event name, primary and accent colour (`#rrggbb`). Text colour on each brand colour (black or white) is chosen automatically. If the accent is too close to the primary (WCAG AA, 3:1) the save is refused with `brand_contrast_failed`; pick a more distinct accent.
- Event logo and up to 8 sponsor logos: **PNG, JPEG or WebP only, 256 KiB and 4096 x 4096 pixels each**. SVG is not accepted. Images are stored on the laptop/server and shown without internet.
- Open **Branding** from Home or from **Officials & QR**. Each part (name and colours, logo, sponsors) is saved on its own. Use ↑ and ↓ to set the order of the sponsors. Check the result on the live screen: the event logo sits on the main colour, and the sponsor logos sit on white. Every change is written to the audit log.

## Tips

- Errors appear next to what caused them: a field error (for example a duplicate event number or rider number) sits under that field, and other errors sit beside the button or race row you just used. The field is highlighted and focused; your entered data is kept. New races start with the next free event number.
- National ID numbers are never imported; a 13-digit lookalike is rejected.
- After publication, distances cannot be changed by anyone.
- CSA ID is optional and never appears on the live screen.

## Screenshots

_TODO_

#### Display names

The app shows disciplines as **Points Race**, **Scratch Race** and **1500**, record scope and meeting level as **National** / **Provincial**, record gender as **Men** / **Women**, and race statuses in plain words (for example **Start list**). Import files and stored values are unchanged.
