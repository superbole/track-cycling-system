# Combined live screen (commentator & spectators)

**Status:** First slice built (issue #40). Branding and sponsor strip follow in #271 to #273.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 D.

## What this view does

Read-only display for the commentator and spectators: current race, provisional/official banner, Points table or finish order, record banners, next races.

V1 uses one combined live screen. Separate commentator and spectator views are a later feature (SPEC.md item 35).

## Open the screen

1. Scan the venue live-screen QR, or open the assigned live-screen login link. A live-screen login opens the screen at `/meetings/<meeting>/live` by itself.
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

Which race: the screen shows the race that is **racing** (lowest event number if several). When none is racing, it shows the most recent race with results. To pin one race, add `?event=<event number>` to the address, for example `/meetings/<meeting>/live?event=4`.

- **Header:** meeting name, race name and group, event number, distance and round.
- **Banner:** always written out as well as coloured. `RACING · PROVISIONAL` and `PROVISIONAL` are amber, `OFFICIAL` green, `CORRECTED` blue, `CANCELLED: <reason>` red, `NOT STARTED` outlined (only when a race is pinned before it starts).
- **Points Race:** running table with sprint number ("After sprint 2 of 4"). The *Last sprint* column shows the points each rider scored in the latest saved sprint.
- **Scratch / 1500:** finishing order, with the winner's time when it is known.
- **Combined races** (for example Elite and Junior together): one overall order while racing. The split by category appears only once the race is provisional or later. U23 places are not shown in V1.
- **Record banner:** a 1500 time that matches or beats a record shows "Record? — awaiting sign-off" until the Judge Referee or PC confirms it. Where a race is not checked against records, the reason is shown under the banner.
- **Next races:** up to six races still to come.

## Event branding

When the Race Secretary has set branding, a band at the top shows the event name and logo in the event's colours, and a strip at the bottom shows one sponsor logo at a time, changing every 8 seconds. On the big screen the strip always stays in view; on a phone it is at the end of the page. The results, banners and times always keep their standard colours. Changes appear by themselves.

## Long lists on the big screen

On the big-screen layout (window 1200px wide or more) a list longer than 10 riders rotates by itself, 10 riders per page, every 8 seconds. "Page 2 of 3" shows at the bottom right. No one needs to scroll, and every rider appears in turn. Category tables in a split race are paged one at a time. On a phone the whole list shows and you scroll as normal.

## Live updates

The live screen updates by itself over a live connection (Server-Sent Events) and recovers after Wi-Fi drops or a server restart. If the stream is down the screen reloads every 15 seconds by itself. The small indicator at the bottom right shows Connected, Reconnecting or Offline. The screen never writes anything.

## Layout tips

- Big-screen / projector layout for the infield display.
- Phone layout for a pocket check.
- High contrast for bright sunlight.

## Screenshots

Taken on the phone (375px) and big screen (1920px) in the pull request for issue #40.

## Look and feel

Officials' screens use one plain, high-contrast theme (text colours are checked against the WCAG AA contrast minimum). A meeting's own colours change only the band at the top of the live screen, never the results or the officials' screens.
