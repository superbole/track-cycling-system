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
| REL | Relegated | Moves down to the given place (or the last place), in the final result only. If several riders are relegated to the same place, the one relegated first finishes lowest |
| WD | Withdrawn | Listed with the code, no place |
| DNQ | Did not qualify | Listed with the code, no place |

The same legend is shown under the start list on officials' screens. Use the **Rider status** panel to set or clear a code, add an optional note, and (for REL) the place the rider moves to. DNF, DSQ, WBC and REL need the race to be under way (PC can set them at any time). Every change is audited.

## V1 workflows

### Points Race

Open **Programme**, then **Enter points** on the Points Race. The race must be `racing`, `provisional` or `corrected`; before that the screen is read-only. In a reopened race (`corrected`) the screen first asks for the reason for the correction.

1. **Sprints.** Each intermediate sprint has four slots (1st to 4th). Tap rider numbers in order; each tap fills the next empty slot. Tap a slot first to change just that place. A rider can only hold one place per sprint. Places may be left empty. Press **Save sprint**. Riders who have left the race (DNS, WD, DNQ, DNF, DSQ or WBC) cannot be given a new sprint place or a lap; places saved before they left stand.
2. **Final sprint.** There is no form for it. Its points come from the first four riders in the final-lap order who are still in the race. If one of them is later given DNS, WD, DNQ, DNF, DSQ or WBC, they lose the final sprint points and the next riders move up. Points from earlier sprints stand.
3. **Running points.** The table at the top updates after every save.
4. **Final-lap order.** On the final lap, tap **every** rider still on track in the order they cross the line. To fix a mistake, drag the rider by the ⠿ handle (touch or mouse; a line shows where they will land), use the ↑ ↓ buttons, type a place number in the box beside a rider, or press ✕ to remove them. Riders not yet in the list are shown under "Not in the order yet". Riders who have left the race cannot be added; one saved before they left is marked with the status and can stay. Press **Save final-lap order**; the points include the final sprint straight away.
5. **Move to provisional.** Under **Finish the race**, tap **Move to provisional**. If riders are missing from the final-lap order, a warning lists them; tap **Move to provisional anyway** only if that is correct.
6. **Other Points races.** When the day has several Points races, a **Points races** list at the bottom shows each with its state and links to its entry screen. Races of another day are left out. If the open race has no day set, every Points race in the meeting is listed.
7. If someone else saved first, the screen shows the latest values and asks you to check and save again.

Lap gains and losses are not on the Judge screen (Judge Referee / PC).

### Scratch / 1500

- [ ] Enter finishing order (top 3 required; every finisher in a combined race).
- [ ] Mark draws when riders cannot be separated.
- [ ] Enter the winner's time for 1500 (required); optional for Scratch in V1.
- [ ] In a combined 1500, add a time for each category winner if you have one, shown by category name such as "Elite Men winner" (optional; combined races cannot set records).

How to enter results on your phone:

1. Open the **Programme**, find the Scratch or 1500 race and tap **Enter** (the race must be `racing`).
2. Under **Riders not placed**, tap each rider as they cross the line. They join the **Finishing order** list from the top.
3. Fix a mistake with **Up**, **Down** or **Remove** on that rider. Moving a rider clears the draws around it, so mark them again.
4. For a draw, tap **Draw** on the second rider. They share the place above and the next rider skips one: 21 = 1, 22 = 2, 23 = 2, 24 = 4 (shown as `2=`).
5. Tap **Save finishing order**. The screen says **Not saved** until you do.
6. Type the winner's time from the stopwatch as `m:ss.fff`, for example `1:58.420`, and tap **Save winner's time**. In a draw for first in the 1500, both riders get this time. In a combined 1500 you can add a time for each category winner; these are for information only.
7. Tap **Move to provisional**. A warning lists any rider missing a place; tap **Move to provisional anyway** only if that is correct.

What the system checks:

- When the PC has reopened the race (`corrected`), the screen asks for the **reason for the correction**. Type it once; it is kept in the audit log with every change you save there. Without it nothing is saved.
- Results can be entered while the race is `racing` or `provisional`, and again when the PC has reopened it (`corrected`). Nothing can be changed while it is `official` or `cancelled`.
- Riders with DNS, WD, DNQ, DNF, DSQ or WBC cannot be given a place. A relegated rider (REL) can still be placed; the relegation is applied in the final result.
- Moving a 1500 to `provisional` is blocked until the winner's time is in.
- Moving a Scratch or 1500 to `provisional` with places missing (top 3, or any finisher in a combined race) shows the warning described above.
- Two phones saving at once: the second save gets "This was changed by <role>; reload and check" and shows the latest saved order.
- The Race Secretary can enter 1500 times from the timesheets but not the finishing order. Scratch winner's times are for the Judge, Judge Referee and PC.

## Connection

A small pill at the bottom right of every meeting screen shows the connection:

- **Connected** (green): live updates are flowing.
- **Reconnecting…** (amber): the phone lost the connection or heard nothing for about 40 seconds. It retries by itself with growing pauses and picks up what it missed. It also re-checks when you unlock the phone.
- **Offline — results are not saved** (red): several retries failed, or the phone has no network.
- **Signed out — scan your QR code** (red): your QR code was cancelled or your session ended. Saving is blocked, and what you typed stays on the phone. Ask the Race Secretary for a new code and scan it on the same phone.

While **Offline**, saving is disabled and the form shows **Offline — not saved**. Nothing is queued silently, so never assume an offline result was recorded. Wait for **Connected**, then save again. On reconnect the screen reloads the latest state but never overwrites what you have typed and not yet saved (SPEC.md 6.4). The Points Race and Scratch / 1500m result screens follow the same rule: the save, lap and void buttons are disabled while **Offline**, and the drafts stay on the screen. When another official saves, your screen reloads the server copy; if it differs from your unsaved draft, both are shown side by side and you choose **Keep my draft** or **Use server copy**.

If a lap gain or loss gets no answer from the server, it stays on the phone as **Not confirmed**, even after a reload. **Retry save** sends it again with the same key, so the lap cannot be counted twice.

## Screenshots

_TODO_

### If your work is not saved yet

The same rules apply to the finishing order, the winner's time and (for Points Race) each sprint and the final-lap order:

- Anything you have entered but not saved is kept on the phone as a draft marked **Not saved**. It survives a dropped connection and a page reload. It is deleted when you save, choose **Use server copy**, or log out, and is never sent automatically.
- If another official saved the same thing first, the screen says "This was changed by <role>; reload and check" (also after a page reload) and shows **Your draft** beside the **Server copy**. Choose **Keep my draft** (save again on top of the new version) or **Use server copy**.
- If a save gets no answer, or the server does not reply within 15 seconds, the screen shows **Not confirmed** and your draft stays. Tap **Retry save**; it uses the same key, so it cannot save twice.
