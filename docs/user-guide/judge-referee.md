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

## V1 workflows

- [ ] On the start list, swipe **right** (or use the desktop control) to mark **DNS** before the start; clear DNS from the scratch section when needed.
- [ ] Set DNF, DSQ, WBC (and REL when used) on the race screen.
- [ ] For REL, set the place the rider is relegated to. Each relegated rider ends exactly on their own place. If two riders are relegated to the same place, the one who finished higher keeps it, the other goes one place lower, and a warning is shown. Relegating a rider out of a drawn place gives the remaining riders a strict order (ties by entry id) until the TD rules otherwise (#18).
- [ ] Record lap gains and losses on Points Race (confirm with PC/TD if unsure).
- [ ] Review computed results and category split.
- [ ] Sign off provisional → official; confirm record flags on 1500m when shown.
- [ ] Assist with sprint / finish / final-lap entry when covering for a judge (proposed).

### Signing off

You can sign off a provisional race, and confirm record flags with it. If you were looking at older results the sign-off is refused and you see the new ones. If riders are missing from the final-lap order or have no place, you are shown the list and must confirm it before signing off; the confirmation is audited. Once official, the race is locked for everyone: only the PC can reopen it. You cannot reopen.

On the results page (**Programme** → **Results**), the **Race state** box shows the state. While the race is **Provisional**, tap **Sign off as official**. If a 1500m record flag is waiting, tick **Confirm the record flags** first. If the page lists gaps, tick the confirmation and tap the button again. If you are told the results changed, check the new results, then sign off again.

## Screenshots

_TODO_
