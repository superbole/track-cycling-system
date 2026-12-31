# Combined live screen (commentator & spectators)

**Status:** Skeleton. Fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 D.

## What this view does

Read-only display for the commentator and spectators: current race, provisional/official banner, Points table or finish order, record banners, next races.

V1 uses one combined live screen. Separate commentator and spectator views are a later feature (SPEC.md item 35).

## Open the screen

1. Scan the venue live-screen QR, or open the assigned live-screen login link.
2. Prefer a trusted HTTPS context on the big-screen device (cloud domain, or local CA installed). See [sysadmin.md](sysadmin.md) for local HTTPS.

The live-screen token is anonymous (not bound to a named person), or a displayed QR at the venue (SPEC.md 5.1).

## Permissions (V1)

Allowed:

- View races, start lists and results **public fields only** (race number, full name, category, province/club)

Not allowed:

- Any write. This token is view only.
- CSA ID is never shown (decided 24 Dec).

## What you see

- State banner: **PROVISIONAL** (amber), **OFFICIAL** (green), **CORRECTED**, or **CANCELLED** with reason.
- Race number, full name, category and province/club, including youth. **Never CSA ID.**
- Entry and rider reads for a live-screen session omit CSA ID.
- Points Race: running table (position, race number, name, category, province/club, points, last sprint).
- Scratch / 1500m: order with winner's time.
- 1500m record banner when a time matches or beats a record, marked awaiting sign-off until confirmed.
- Next races list.

_TODO: fill layout details and screenshots when the live screen lands._

## Live updates

The live screen updates by itself over a live connection (Server-Sent Events) and recovers after Wi-Fi drops or a server restart. The live screen view is not built yet; the connection and snapshot endpoints it will use are, and they never include CSA IDs.

## Layout tips

- Big-screen / projector layout for the infield display.
- Phone layout for a pocket check.
- High contrast for bright sunlight.

## Screenshots

_TODO_

## Look and feel

Officials' screens use one plain, high-contrast theme (text colours are checked against the WCAG AA contrast minimum). A meeting's own colours and font can change the live screen only. They never change the officials' screens.
