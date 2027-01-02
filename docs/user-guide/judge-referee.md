# Judge Referee

**Status:** Skeleton. Fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 B–C, 4.5.

## What this role does

Second in charge to the PC on race day: DNS on the start list before the race starts (on the Starter's behalf; Starter is out of the V1 app), rider status codes (DNF, DSQ, WBC, REL) on the race screen, lap gains/losses (pending TD confirmation), and sign-off of provisional results and record flags.

## Sign in

1. Scan your Judge Referee QR code.
2. Open the race under review.

## Permissions (V1)

Allowed (see SPEC.md 5.6):

- View races, start lists and results
- Enter sprints / finishing order / final-lap order when covering for a judge (proposed)
- Record lap gains and losses (maintainer's understanding, to confirm with TD)
- Mark DNS on the start list until the race leaves `scheduled` / `start_list` (including when the list is closed)
- Set DNF, DSQ, WBC, and REL (proposed)
- Sign off results (provisional → official) and sign off record flags
- Move a race to `racing` or `provisional`

Not allowed:

- Reopen an official result (PC only)
- Edit start lists or programme as primary role (PC override where applicable)
- Wipe laptop or view the full audit log (System Admin)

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

- [ ] On the start list, swipe **right** (or use the desktop control) to mark **DNS** before the start; clear DNS from the scratch section when needed.
- [ ] Set DNF, DSQ, WBC (and REL, with its place) from the **Rider status** panel on the start list screen once the race is under way.
- [ ] For REL, set the place the rider is relegated to. Each relegated rider ends exactly on their own place. If two riders are relegated to the same place, the one who finished higher keeps it, the other goes one place lower, and a warning is shown. Relegating a rider out of a drawn place gives the remaining riders a strict order (ties by entry id) until the TD rules otherwise (#18).
- [ ] Record lap gains and losses on Points Race (confirm with PC/TD if unsure): on **Enter points**, tap the rider's number, then **Lap gain +1** or **Lap loss −1**. A mistake is corrected with **Void** next to the entry, which keeps it in the audit log; record the right one again. Points update at once.
- [ ] Review computed results and category split.
- [ ] Sign off provisional → official; confirm record flags on 1500m when shown.
- [ ] Assist with sprint / finish / final-lap entry when covering for a judge (proposed). The Points Race screen is described in the Judge guide; its **Move to provisional** button warns about riders missing from the final-lap order.

### Signing off

You can sign off a provisional race, and confirm record flags with it. If you were looking at older results the sign-off is refused and you see the new ones. If riders are missing from the final-lap order or have no place, you are shown the list and must confirm it before signing off; the confirmation is audited. Once official, the race is locked for everyone: only the PC can reopen it. You cannot reopen.

On the results page (**Programme** → **Results**), the **Race state** box shows the state. While the race is **Provisional**, tap **Sign off as official**. If a 1500m record flag is waiting, tick **Confirm the record flags** first. If the page lists gaps, tick the confirmation and tap the button again. If you are told the results changed, check the new results, then sign off again.

The same page lists the entries and statuses, sprints, lap gains and losses, final-lap order, finishing order and winner's time, so you can check them before you sign off. Only the PC can correct them there, with a reason. You correct on the entry screens and the start list. When the PC has reopened the race (`corrected`), the screen asks for the **reason for the correction**. Type it once; it is kept in the audit log with every change you save there. Without it nothing is saved.

## Screenshots

_TODO_

### Drafts, conflicts and retries

Sprint places and the final-lap order you have not saved are kept on the phone as **Not saved** drafts, with the same **Keep my draft / Use server copy** choice and **Not confirmed** retry described in the [Judge guide](judge.md#if-your-work-is-not-saved-yet). Lap gains and losses are added one at a time and never clash with a Judge saving a sprint; if a tap gets no answer, **Retry save** records it once.

## Connection and offline

The connection pill, the **Offline — not saved** message and the behaviour of unsaved drafts and unconfirmed lap events on the Points Race screen are the same as for the Judge: see [Connection in the Judge guide](judge.md#connection).
