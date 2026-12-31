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
- [ ] Record lap gains and losses on Points Race (confirm with PC/TD if unsure): on **Enter points**, tap the rider's number, then **Lap gain +1** or **Lap loss −1**. A mistake is corrected with **Void** next to the entry, which keeps it in the audit log; record the right one again. Points update at once.
- [ ] Review computed results and category split.
- [ ] Sign off provisional → official; confirm record flags on 1500m when shown.
- [ ] Assist with sprint / finish / final-lap entry when covering for a judge (proposed). The Points Race screen is described in the Judge guide.

_TODO: fill when Judge Referee actions and sign-off screens land._

## Screenshots

_TODO_
