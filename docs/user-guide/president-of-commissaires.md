# President of the Commissaires Panel (PC)

**Status:** Skeleton. Fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 C.

## What this role does

Full race-day authority: override any race-day action, sign off, reopen official results for correction, lock records, adjust officials/QR for no-shows.

Standing rule (SPEC.md 5.6): **the PC can override or perform any race-day role's action.** One person can hold several roles at smaller events.

## Sign in

1. Scan your PC QR code.
2. Use the review screen per race.

## Permissions (V1)

Allowed (see SPEC.md 5.6):

- Everything a Race Secretary, Judge, or Judge Referee can do on race day (as override or primary)
- Sign off results and record flags
- **Reopen** an official result → corrected (PC only), then sign off again after correction
- Add/scratch riders after start list close; change category after racing starts
- Review and lock records
- Adjust officials and QR tokens on the day for no-shows

Not allowed:

- Change programme distances via **Edit** after publication (use **Shorten** on the programme page instead, before the race starts)
- Delete a race (nobody can in V1)
- Wipe laptop, full audit log, or admin-only demo mode (System Admin)

### Status legend

| Code | Meaning | Result |
|---|---|---|
| DNS | Did not start | Listed with the code, no place |
| DNF | Did not finish | Listed after placed riders, no place |
| DSQ | Disqualified | Listed after placed riders, no place; riders below move up; sprints already scored stand |
| WBC | Withdrawn by commissaires | Takes the last place still available on the track and counts as an official finish; the rider withdrawn first is placed lowest |
| REL | Relegated | Moves down to the given place (or the last place), in the final result only. If several riders are relegated to the same place, the one relegated first finishes lowest |
| WD | Withdrawn | Listed with the code, no place |
| DNQ | Did not qualify | Listed with the code, no place |

The same legend is shown under the start list on officials' screens. Use the **Rider status** panel to set or clear a code, add an optional note, and (for REL) the place the rider moves to. DNF, DSQ, WBC and REL need the race to be under way (PC can set them at any time). Every change is audited.

## V1 workflows

- [ ] Review entries, statuses, sprints, lap events, final-lap order, results and category split.
- PC may add or correct entries (override). CSA ID stays off public screens.
- [ ] Confirm or clear pending record flags on 1500.
- [ ] Sign off provisional → official.
- [ ] Reopen official → corrected when a fix is needed; sign off again after correction.
- [ ] Override add/scratch after start list close; adjust category when required. On the start list, **long-press the grip** to reorder after close (hold a moment, about 0.4 s, without sliding); the same **green drop line** as for the Race Secretary shows where the rider will land when you release. **Keyboard reorder:** focus the drag handle, then **Arrow up** / **Arrow down** to nudge order. If results are already entered, adding or removing a rider, or changing a category, updates the results and the category split at once. Check the sprints and orders afterwards: a removed rider's old places stay empty until you correct them.
- [ ] Shorten a published race before it starts (`scheduled` or `start_list`): on **Programme**, use **Shorten**, enter the new distance and a required reason (audit logged). Start list and live screen show the updated distance. Validation and API errors for **Shorten** appear **inline in the shorten panel** on the phone, not only under the page header.
- [ ] Lock records after review at setup: open **Records** for the meeting, check imported 1500 times and that Race Secretary category mapping is correct, then tap **Lock all records (PC)**. The app refuses lock when no records are imported yet (**422** `records_lock_empty`). Locking freezes both the record times and category mapping for the meeting; they cannot be edited on site, by import, or by mapping saves. Mapping uses a per-meeting **version** on `GET .../records/mapping`; officials must send it on `PUT` and handle **409** if someone else saved mapping first.
- [ ] When reviewing a re-import dry run, **`lockedUnchanged`** means a locked row kept its time while holder, location, or date on the file differ; **`lockedConflicts`** mean a locked time would change and block commit.
- [x] Re-issue or revoke QR tokens for no-shows at `/meetings/{meetingId}/officials` (PC backstop on `invalidate_qr_token` when Race Secretary or Race Director are unavailable).

### Review a race result

Open **Programme**, then **Results** next to the race (`/meetings/{meetingId}/races/{raceId}/results`). The page shows the **overall** result for the whole field as ridden, then the same order split by each rider's original category. In a combined race (for example Elite and U23 Men) the Elite table counts Elite and U23 riders together, and a **U23 sub-classification** table lists U23 riders only. All places come from the one overall order; nothing is retyped. Riders with a status (DNF, DNS and so on) show a dash instead of a place. Showing U23 places to spectators is a later release.

Below the results the page shows what the officials entered: **Entries and statuses**, and then **Sprints**, **Lap gains and losses** and **Final-lap order** for a Points Race, or **Finishing order** and **Winner's time** for a Scratch Race or 1500. Riders missing from an order are listed. When you correct an order, type a place in the box beside a rider and press Enter to move them straight there, or use **Up** and **Down**. The page updates by itself when another official saves; if the results changed, a notice asks you to check them before signing off.

### Correct a result with a reason

While the race is `racing`, `provisional` or `corrected`, each of those sections has a **Correct…** button (PC only):

1. Tap **Correct…** and change the values. For a lap gain or loss you can add one or void a recorded one.
2. Enter the **Reason for the correction**. It is required, and kept in the audit log with the old and new values.
3. Tap **Save correction**. Places and points are worked out again at once.

An unsaved correction stays on the device as **Not saved**, also after a reload. If someone else changed the same thing first, both copies are shown and you choose **Keep my draft** or **Use server copy**. While **Offline**, saving, **Sign off as official**, **Reopen for correction** and **Return to provisional** are blocked, and so are race status changes on the Programme. An `official` race has no correction buttons: reopen it first.

### Sign-off, reopen and race states

On the results page, the **Race state** box shows the state and offers the actions below: **Sign off as official** (provisional), **Reopen for correction** with a reason (official; the reason is kept in the audit log) and **Return to provisional** (corrected). If places are missing, **Return to provisional** shows the warning first; tap **Return to provisional anyway** if that is right. The rules:

- **Sign off** (provisional → official) is done by you or the Judge Referee. The request carries the results version you were looking at; if results changed since, it is refused and you see the new results.
- If any rider still has no final-lap position or place, sign-off lists them and you must confirm the gaps. The confirmation is written to the audit log.
- **Reopen** (official → corrected) is yours only, and needs a reason. Then move the race corrected → provisional (also yours only) and sign off again. Every sign-off is kept. Reopening works the result out again, so check it: records imported while the race was official can change a record flag.
- The status dropdown on **Programme** lists only the states your role can choose now. `official` and `corrected` are never in it; only sign-off and reopen set them.
- While a race is **official** or **cancelled**, nothing that affects its result can be changed by anyone. Reopen first. This also covers **Entries**: the category of a rider in an official race, and the province or club of a rider in an official 1500, cannot be changed until you reopen it. The message names the race.
- A signed-off race triggers an automatic backup.

### 1500m record flags

A 1500m winner's time that matches or beats the national record (and the provincial record, when provincial records are loaded) is flagged automatically. The flag shows as **Record? — awaiting sign-off** until you or the Judge Referee confirm it. If a time beats both, the national flag is kept. Draws for first share the time and the flag.

Records are checked only when the race is a single category and the distance ridden is within 1 m of 1500 m. Otherwise the results page says **Not checked against records: combined race** or **Not checked against records: distance ridden 1371 m** (the actual distance). At a national meeting the page also says **Provincial record not checked: no province on this rider's entry** when the winner's "province or club" field holds something else, such as a club; compare the time by hand, or correct the entry. Missing records never block a race. The check runs again whenever the winner's time, the finishing order or a rider's status changes, or when records are imported or the record mapping is saved (never for an official or cancelled race), and a confirmation is kept only if the time and flag it confirmed are unchanged.

Confirming a flag (`POST /api/v1/races/{id}/record-sign-off`, race `provisional` or `corrected`) marks it signed off. If the time or flag later changes, the confirmation is cleared and the flag is pending again.

## Audit

Once a race is reopened (`corrected`), every change to its results, start list or rider statuses needs a reason, from every role. So does changing the category of a rider in it on **Entries**, or the province or club of a rider in a reopened 1500: the form then shows a reason field. The server refuses it otherwise. The audit log itself is System Admin only.

## Screenshots

_TODO_
