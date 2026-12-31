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

Open **Programme**, then **Enter points** on the Points Race. The race must be `racing`, `provisional` or `corrected`; before that the screen is read-only.

1. **Sprints.** Each intermediate sprint has four slots (1st to 4th). Tap rider numbers in order; each tap fills the next empty slot. Tap a slot first to change just that place. A rider can only hold one place per sprint. Places may be left empty. Press **Save sprint**.
2. **Final sprint.** There is no form for it. Its points come from the first four riders in the final-lap order.
3. **Running points.** The table at the top updates after every save.
4. **Final-lap order.** On the final lap, tap **every** rider still on track in the order they cross the line. To fix a mistake, use the ↑ ↓ buttons, type a place number in the box beside a rider, or press ✕ to remove them. Riders not yet in the list are shown under "Not in the order yet". Press **Save final-lap order**; the points include the final sprint straight away.
5. If someone else saved first, the screen shows the latest values and asks you to check and save again.

Lap gains and losses are not on the Judge screen (Judge Referee / PC).

### Scratch / 1500

- [ ] Enter finishing order (top 3 required; every finisher in a combined race).
- [ ] Mark draws when riders cannot be separated.
- [ ] Enter the winner's time for 1500 (required); optional for Scratch in V1.
- [ ] In a combined 1500, add a time for each category winner if you have one (optional; combined races cannot set records).

_TODO: fill when Scratch / 1500 entry screens land._

## Connection

If the phone shows **Offline**, do not enter results. Wait for reconnect; the screen reloads server state. Writes are never queued silently (SPEC.md 6.4).

## Screenshots

_TODO_
