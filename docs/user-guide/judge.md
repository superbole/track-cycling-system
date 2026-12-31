# Judge

**Status:** Skeleton. Fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 B, 4.2–4.4.

## What this role does

Record sprint places, finishing orders, Points Race final-lap order, and 1500 winner times.

## Sign in

1. Scan your Judge QR code.
2. Confirm the meeting and today's races.

## Permissions (V1)

Allowed (see SPEC.md 5.6):

- View races, start lists and results
- Enter sprint places (top 4), Points Race final-lap order, Scratch / 1500 finishing order
- Enter manual 1500 stopwatch times
- Move a race to `racing` or `provisional` (decided 25 Dec)

Not allowed:

- Sign off or reopen official results
- Set DNF / DSQ / WBC / REL (Judge Referee / PC)
- Record lap gains / losses (Judge Referee / PC; pending TD confirmation)
- Edit start lists, entries, officials, or programme after publication
- Audit log, wipe, or demo mode (System Admin)

## V1 workflows

### Points Race

- [ ] Enter the four sprint places on each intermediate sprint form.
- [ ] Watch the running points table update on reconnect.
- [ ] Enter the **full** final-lap order (every rider still on track). Its first four also score the final sprint, so there is no separate form for that.

_TODO: fill when Points Race entry screens land._

### Scratch / 1500

- [ ] Enter finishing order (top 3 required; every finisher in a combined race).
- [ ] Mark draws when riders cannot be separated.
- [ ] Enter the winner's time for 1500 (required); optional for Scratch in V1.
- [ ] In a combined 1500, add a time for each category winner if you have one (optional; combined races cannot set records).

What the server already does (the phone screen is still to come, so this is for now only visible through the API):

- Results can be entered once the race is `racing` or `provisional`, and not after it is `official`, `corrected` or `cancelled`.
- A draw shares a place and the next rider skips it: 21 = 1, 22 = 2, 23 = 2, 24 = 4.
- Riders with DNS, WD, DNQ, DNF, DSQ or WBC cannot be given a place.
- The winner's time is saved in milliseconds. In a draw for first in the 1500, both riders get the winner's time.
- Moving a 1500 to `provisional` is blocked until the winner's time is in.
- Moving a Scratch or 1500 to `provisional` with places missing (top 3, or any finisher in a combined race) shows a warning that lists the missing riders. You can go ahead once you confirm the warning.
- Two phones saving at once: the second save gets "This was changed by another official; reload and check".

_TODO: fill in the screen steps when the Scratch / 1500 entry screens land._

## Connection

If the phone shows **Offline**, do not enter results. Wait for reconnect; the screen reloads server state. Writes are never queued silently (SPEC.md 6.4).

## Screenshots

_TODO_
