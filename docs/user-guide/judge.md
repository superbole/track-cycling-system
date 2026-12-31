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
- Set DNF / DSQ / WBC / REL (Judge Referee / PC); the status legend below explains each code
- Record lap gains / losses (Judge Referee / PC; pending TD confirmation)
- Edit start lists, entries, officials, or programme after publication
- Audit log, wipe, or demo mode (System Admin)

### Status legend

| Code | Meaning | Result |
|---|---|---|
| DNS | Did not start | Listed with the code, no place |
| DNF | Did not finish | Listed after placed riders, no place |
| DSQ | Disqualified | Listed after placed riders, no place; riders below move up; sprints already scored stand |
| WBC | Withdrawn by commissaires | Takes the last place still available on the track and counts as an official finish; the rider withdrawn first is placed lowest |
| REL | Relegated | Moves down to the given place, in the final result only |
| WD | Withdrawn | Listed with the code, no place |
| DNQ | Did not qualify | Listed with the code, no place |

The same legend is shown under the start list on officials' screens. Use the **Rider status** panel to set or clear a code, add an optional note, and (for REL) the place the rider moves to. DNF, DSQ, WBC and REL need the race to be under way (PC can set them at any time). Every change is audited.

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

If the phone shows **Offline**, do not enter results. Wait for reconnect; the screen reloads server state. Writes are never queued silently (SPEC.md 6.4).

## Screenshots

_TODO_
