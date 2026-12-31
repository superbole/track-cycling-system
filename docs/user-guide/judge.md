# Judge

**Status:** Skeleton. Fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 B, 4.2–4.4.

## What this role does

Record sprint places, finishing orders, Points Race final-lap order, and 1500m winner times.

## Sign in

1. Scan your Judge QR code.
2. Confirm the meeting and today's races.

## Permissions (V1)

Allowed (see SPEC.md 5.6):

- View races, start lists and results
- Enter sprint places (top 4), Points Race final-lap order, Scratch / 1500m finishing order
- Enter manual 1500m stopwatch times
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

### Scratch / 1500m

- [ ] Enter finishing order (top 3 required; every finisher in a combined race).
- [ ] Mark draws when riders cannot be separated.
- [ ] Enter the winner's time for 1500m (required); optional for Scratch in V1.
- [ ] In a combined 1500m, add a time for each category winner if you have one (optional; combined races cannot set records).

_TODO: fill when Scratch / 1500m entry screens land._

## Connection

A small pill at the bottom right of every meeting screen shows the connection:

- **Connected** (green): live updates are flowing.
- **Reconnecting…** (amber): the phone lost the connection or heard nothing for about 40 seconds. It retries by itself with growing pauses and picks up what it missed. It also re-checks when you unlock the phone.
- **Offline — results are not saved** (red): several retries failed, or the phone has no network.

While **Offline**, saving is disabled and the form shows **Offline — not saved**. Nothing is queued silently, so never assume an offline result was recorded. Wait for **Connected**, then save again. On reconnect the screen reloads the latest state but never overwrites what you have typed and not yet saved (SPEC.md 6.4). Result entry screens will follow the same rule as they land.

## Screenshots

_TODO_
