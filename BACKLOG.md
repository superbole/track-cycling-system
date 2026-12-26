# BACKLOG — track-cycling-system
<!-- last-id: 49 -->

Everything worth doing that is NOT in `NEXT.md`'s Queue. Unbounded and unordered —
the ordering that matters lives in the Queue, which is capped at 5 and refilled from here.

Items marked `queued` are on the Queue right now and stay listed here until the work lands.
Where the repo has GitHub Issues, `tools/sync_backlog.py` mirrors this file to them; the
file is the writer and Issues is the copy that survives a lost machine.

## B1. Scaffold TypeScript monorepo (server + PWA)
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-24` · issue `#1` · closed `2026-12-24`
**Target milestone:** V0.1 - Scaffolding & Auth (milestones not yet created on GitHub; tracked with the `milestone:V0.1` label for now)

#### Goal
Create the project skeleton: Node.js 22 + TypeScript, Fastify API, React + Vite PWA, shared Zod schemas, ESLint, Prettier, Vitest.

**Spec reference:** SPEC.md 2.2

#### Acceptance criteria
- [ ] `npm install`, `npm run dev`, `npm run build`, `npm test`, `npm run lint` and `npm run typecheck` work from a clean checkout
- [ ] The server serves the built PWA and a `/api/v1/health` endpoint
- [ ] README quickstart updated with the real commands

## B2. Add single Docker image and docker compose setup
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#2` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth (milestones not yet created on GitHub; tracked with the `milestone:V0.1` label for now)

#### Goal
Package the app as one container that runs the same on a cloud server and a local laptop, with persistent data.

**Spec reference:** SPEC.md 2.3, 2.4, 9.4

#### Acceptance criteria
- [ ] Multi-stage Dockerfile, non-root user, data in `/data` on a named volume
- [ ] Configuration via the environment variables in SPEC.md 2.3; no secrets baked into the image
- [ ] Data survives container restart and image upgrade

## B3. Set up SQLite with WAL mode, migrations and automatic backups
`Grok 4.7` · effort `high` · `HITL/Auto` · added `2026-12-24` · issue `#3` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth

#### Goal
Create the database layer and the tables that V0.1 needs. Later issues add their own tables.

**Spec reference:** SPEC.md 2.2, 2.4, 3.2

#### Acceptance criteria
- [ ] WAL mode and foreign keys enabled
- [ ] Numbered migrations run on start, with an automatic backup taken first
- [ ] Only the tables V0.1 needs are created: Meeting, Official, OfficialAssignment, QrToken, Session, IdempotencyKey and AuditLog, as in SPEC.md 3.2
- [ ] No national ID column exists anywhere
- [ ] Backup and restore commands work and are tested, following SPEC.md 2.4: second location, keys included, revoked tokens stay revoked

## B4. Implement CI workflow for pull requests
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-24` · issue `#4` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth (milestones not yet created on GitHub; tracked with the `milestone:V0.1` label for now)

#### Goal
Run lint, type check, tests, build and security scans on every pull request, following the GitHub security baseline.

**Spec reference:** SPEC.md 9.2, 9.3

#### Acceptance criteria
- [ ] Workflow runs on pull_request and push to main
- [ ] Third-party actions pinned to full commit SHAs
- [ ] Top-level `permissions: contents: read`
- [ ] CodeQL analysis runs (CodeQL Action 4.39.7 or later)
- [ ] No ESP32 firmware or timing simulator jobs

## B5. Implement signed QR token login for officials
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-24` · issue `#5` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth

#### Goal
Officials log in by scanning a signed QR token bound to their role and meeting; verified offline; revocable.

**Spec reference:** SPEC.md 2.6, 3.2, 5.1, 5.2

**Depends on:** #3, #7, #8

#### Acceptance criteria
- [ ] Server functions create a basic meeting and an official with roles (moved forward from #9 and #15; #6 adds the screen)
- [ ] Tokens are Ed25519-signed JWS with meeting, role(s), optional name, issued and expiry times
- [ ] Login sets an HttpOnly, Secure, SameSite=Strict session cookie
- [ ] Revoked, expired, wrong-meeting or tampered tokens are rejected
- [ ] One person can hold several roles with one token
- [ ] Roles are read from the database on every request; roles in the token are for display only
- [ ] Each login is recorded as a session; revoking or re-issuing a token ends its sessions
- [ ] Rate limits never block a valid token because others share its IP address
- [ ] Token issue, login and revocation are written to the audit log
- [ ] QR encodes the token in the URL fragment

## B6. Add System Admin login and admin-only demo mode
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-24` · issue `#6` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth

#### Goal
System Admin signs in with the env-var password; demo mode lets an admin open each role's screen without scanning, only when enabled. System Admin also does the first setup, so that the first official can log in.

**Spec reference:** SPEC.md 5.1, 5.4, 5.5

**Depends on:** #5

#### Acceptance criteria
- [ ] On an empty system, System Admin can create a basic meeting, add the first official and print their QR code
- [ ] Admin login uses `TCS_ADMIN_PASSWORD`, constant-time compare, rate-limited; disabled if unset
- [ ] Demo role switching works only when `TCS_DEMO_MODE=true` and the user is System Admin
- [ ] With `TCS_DEMO_MODE=false`, demo endpoints return 404 or 403
- [ ] Demo role switches are audited

## B7. Add server-side role permission checks (RBAC)
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-24` · issue `#7` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth

#### Goal
Enforce the 24 Dec role permission matrix on every write, deny by default, with PC override.

**Spec reference:** SPEC.md 5.2, 5.6

**Depends on:** #3

#### Acceptance criteria
- [ ] A permission table matching SPEC.md 5.6 is defined in one place
- [ ] Every write endpoint checks permissions on the server
- [ ] Unit tests cover each row of the matrix, including PC override and live-screen read-only
- [ ] Audit log, wipe, demo mode and creating a meeting are System Admin only
- [ ] Checks use the official's current roles from the database, never the roles in the token

## B8. Add append-only audit log with System Admin view
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#8` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth

#### Goal
Record who changed what and when, viewable only by System Admin.

**Spec reference:** SPEC.md 8.3

#### Acceptance criteria
- [ ] Audit entries store time, actor token/role/name, action, entity, before/after and reason
- [ ] No app path updates or deletes audit rows
- [ ] Audit API returns 403 for every role except System Admin

## B9. Add meeting, category and rider data model with seed categories
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#9`
**Target milestone:** V0.2 - Entries, Records & Start Lists (milestones not yet created on GitHub; tracked with the `milestone:V0.2` label for now)

#### Goal
Implement meetings (track length, level), canonical categories including U23 as sub-classification, riders and entries.

**Spec reference:** SPEC.md 3.1, 3.2

#### Acceptance criteria
- [ ] Builds on the basic meeting created in V0.1 (#5): this issue adds editing, categories, riders and entries, with their tables
- [ ] Meeting has track_length_m and level national|provincial
- [ ] U23 categories reference their parent Elite category
- [ ] Race number unique within a meeting; optional CSA ID stored but never exposed publicly
- [ ] API to edit meetings, and to create and edit entries

## B10. Implement entries CSV import with downloadable sample
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#10`
**Target milestone:** V0.2 - Entries, Records & Start Lists (milestones not yet created on GitHub; tracked with the `milestone:V0.2` label for now)

#### Goal
Race Secretary and Race Director (PC override) import entries from the standard CSV template.

**Spec reference:** SPEC.md 7.1

#### Acceptance criteria
- [ ] Accepts exactly the header `race_number,first_name,last_name,gender,category,province_or_club,csa_id,events`
- [ ] `docs/sample-entries.csv` downloads from the app and imports without errors
- [ ] Dry run lists row and column errors; nothing is committed until confirmed
- [ ] Duplicate race numbers, unknown categories and 13-digit national-ID-like values are rejected
- [ ] Import is audited

## B11. Add add/edit rider form for day entries and corrections
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#11`
**Target milestone:** V0.2 - Entries, Records & Start Lists (milestones not yet created on GitHub; tracked with the `milestone:V0.2` label for now)

#### Goal
Race Secretary can add or correct a rider on the day without re-importing.

**Spec reference:** SPEC.md 1.2, 5.6

#### Acceptance criteria
- [ ] Form captures race number, names, gender, category, province/club, optional CSA ID, events
- [ ] No national ID field
- [ ] Category changes follow the permission matrix (before race start vs after racing starts)

## B12. Implement national records import and category mapping
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-24` · issue `#12`
**Target milestone:** V0.2 - Entries, Records & Start Lists (milestones not yet created on GitHub; tracked with the `milestone:V0.2` label for now)

#### Goal
Import the 1500m record blocks from the national records workbook or CSV, normalise quirks, map categories, and let the PC lock records.

**Spec reference:** SPEC.md 1.2 item 15, 7.2

#### Acceptance criteria
- [ ] Reads the `1500m (Rolling Start)` blocks from the men and women sheets (.xlsx and CSV)
- [ ] Handles `1:33.44`, `02:12.2`, `2:07.079`, numeric cells and `-` empty records
- [ ] Normalises `U/13` to `U13`
- [ ] Race Secretary maps event categories to record categories, handling women's Open Masters
- [ ] PC can review and lock records; locked records cannot be edited
- [ ] Tests use a synthetic records fixture, not the real workbook

## B13. Implement programme and race setup with distances lock and cancel-with-reason
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#13`
**Target milestone:** V0.2 - Entries, Records & Start Lists (milestones not yet created on GitHub; tracked with the `milestone:V0.2` label for now)

#### Goal
Create races with event number, discipline, group, categories, distance and computed laps; lock distances after publication; cancel instead of delete.

**Spec reference:** SPEC.md 3.2, 3.3, 4.1, 4.7

#### Acceptance criteria
- [ ] Distance entered as value + unit (m, km, laps); laps computed from track length
- [ ] Points Race sprint interval defaults by track length and is configurable per race
- [ ] Combined group suggests the shortest distance of its categories
- [ ] After publication, distance changes are rejected for every role
- [ ] No delete endpoint; cancelling requires a reason
- [ ] Race state is a dropdown enum of the seven values

## B14. Implement start lists with start positions and open/close
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#14`
**Target milestone:** V0.2 - Entries, Records & Start Lists (milestones not yet created on GitHub; tracked with the `milestone:V0.2` label for now)

#### Goal
Race Secretary builds, seeds and reorders the start list and assigns start positions, including combined races.

**Spec reference:** SPEC.md 3.2, 5.6

#### Acceptance criteria
- [ ] Start positions assigned manually by the Race Secretary (no automatic rule for combined races)
- [ ] Open/close start list by Race Secretary with PC override
- [ ] Adding or scratching a rider after close is allowed for PC only
- [ ] DNS and WD can be set per the permission matrix

## B15. Manage officials list, role assignments and printable QR sheet
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#15`
**Target milestone:** V0.2 - Entries, Records & Start Lists (milestones not yet created on GitHub; tracked with the `milestone:V0.2` label for now)

#### Goal
Race Secretary and Race Director manage officials and roles and produce QR codes; revoke and re-issue leaked tokens.

**Spec reference:** SPEC.md 5.1, 5.6

#### Acceptance criteria
- [ ] Builds on the basic officials and QR codes created in V0.1 (#5, #6): this issue adds the full list, the printable sheet and the screens for Race Secretary and Race Director
- [ ] Officials list with one or more roles per person
- [ ] Printable QR sheet per meeting
- [ ] Revoke and re-issue by Race Secretary or Race Director, PC backstop
- [ ] Live screen gets an anonymous read-only token

## B16. Keep docs/user-guide role guides updated as features land
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · issue `#16`
**Target milestone:** V0.1 - Scaffolding & Auth (milestones not yet created on GitHub; tracked with the `milestone:V0.1` label for now)

#### Goal
Build a comprehensive user guide alongside the system: one guide per role and user type (Race Secretary, Race Director, Judge, Judge Referee, PC, System Admin, live screen / commentator and spectators) in `docs/user-guide/` in the repo rather than the GitHub Wiki, so guides are reviewed in the same pull request as the feature and ship with matching releases.

**Spec reference:** SPEC.md item 24 (end-user guide per role and sysadmin guide)

#### Acceptance criteria
- [ ] `docs/user-guide/` exists with a README index and one starter page per role/user type
- [ ] Every feature PR that changes what a role sees or does updates the relevant role guide in the same PR (checked in PR review)
- [ ] Guides cover each V1 workflow end to end before the pilot dry run

## B17. Settle combined-race and final-sprint rules before building the scoring engine
`Grok 4.7` · effort `high` · `HITL/Auto` · added `2026-12-24` · issue `#17` · closed `2026-12-24`
#### Goal
Close four gaps in the scoring rules in `SPEC.md` before the scoring engine is built.

**Spec reference:** SPEC.md 4.2, 4.3, 4.4, 4.6

#### Gaps and proposed answers
1. **The final sprint is entered twice:** as four sprint places and again in the final-lap order. The two can disagree. *Proposed:* enter the final-lap order only, and derive the final sprint from its top four.
2. **A combined Scratch or 1500m may have no podium for the smaller categories**, because only the overall top 3 is required. *Proposed:* require the top 3 of each category.
3. **A combined 1500m has a time for the overall winner only**, so a record by another category's winner is missed. *Proposed:* allow an optional time for each category winner, and check each against that category's record.
4. **A draw for first place in the 1500m is undefined.** *Proposed:* both riders get the winner's time and the same record flag.

#### Acceptance criteria
- [ ] Each answer is accepted or changed by the maintainer
- [ ] `SPEC.md` is updated, with a worked example for each in 8.6

Found in the design review of 24 Dec 2026. The related fixes are in SPEC.md.


---
_Generated by [Claude Code](https://claude.ai/code)_

## B18. Ask the TD: WBC ranking, DSQ sprint points, REL in a Points Race, first sprint on 457 m, Elite + U23 records
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-24` · issue `#18`
#### Goal
Get answers from the Technical Director on five scoring cases the spec leaves open. Until then the scoring engine uses the defaults below.

**Spec reference:** SPEC.md 4.1, 4.2, 4.5, 10

| # | Question | Default until answered |
|---|---|---|
| 1 | When several riders are withdrawn by the commissaire (WBC), how do they rank against each other? In a Points Race, do they keep their points? | The rider withdrawn first is placed lowest; all are placed after riders still on the track, whatever their points |
| 2 | When a rider is disqualified (DSQ), do the riders behind them move up in sprints already scored? | No, earlier sprints stand |
| 3 | How does a relegation (REL) work in a Points Race: in one sprint, or in the final result? | Final result only |
| 4 | On a 457 m track, 10 km is 22 laps. Counting back in fives puts the first sprint on lap 2. Is that intended? | Keep it, and let the Race Secretary change the interval |
| 5 | The maintainer decided that no rider can set a 1500m record in a combined race. Does Elite with U23 count as combined, given that U23 is part of Elite and they normally race together? | Yes, it counts as combined, so no records |

#### Acceptance criteria
- [ ] Answers recorded in SPEC.md sections 4 and 10
- [ ] Scoring tests updated if an answer differs from the default

Found in the design review of 24 Dec 2026. The related fixes are in SPEC.md.


---
_Generated by [Claude Code](https://claude.ai/code)_

## B19. Spike: prove phones can reach the laptop over HTTPS at a venue with no internet
`Grok 4.7` · effort `high` · `HITL/Plan` · added `2026-12-24` · issue `#20` · queued
#### Goal
Test the riskiest part of the race-day setup early, on real phones, before more is built on it.

**Spec reference:** SPEC.md 2.2, 2.5

#### Why
- **Certificates:** installing a root certificate on officials' own phones is slow. If the laptop is stolen, its key could also be used to impersonate any website to those phones.
- **HTTPS is needed for more than the camera:** the login cookie and the service worker need it too, so the fallback in 2.5 is not a real one.
- **Mobile data:** many phones leave a Wi-Fi network that has no internet, and then cannot reach the laptop.
- **iPhone:** the home-screen app does not share its login with Safari. Scanning with the camera app logs in Safari only.

#### Try
1. **Recommended option:** a real domain with a publicly trusted certificate, issued at home by DNS challenge. The venue router's DNS points the name at the laptop. Phones need no setup.
2. **Fallback:** the local certificate authority described in 2.5.

#### Acceptance criteria
- [ ] Both options tried on at least one Android phone and one iPhone, with the internet unplugged
- [ ] Certificate lifetime checked against the longest expected gap between home setup and race day
- [ ] Behaviour with mobile data switched on is written down, with instructions for officials
- [ ] Login tested in the browser and in the installed app on iPhone
- [ ] SPEC.md 2.5 updated with the chosen option

Found in the design review of 24 Dec 2026. The related fixes are in SPEC.md.


---
_Generated by [Claude Code](https://claude.ai/code)_

## B20. Specify live-update (SSE) reconnect, restart and revocation behaviour
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-24` · issue `#19`
#### Goal
Fill in the parts of the live-update design that would otherwise lose updates without anyone noticing.

**Spec reference:** SPEC.md 6.3, 6.4

#### Rules to add
1. **Server restart:** event ids start again from 1 if they are kept in memory, so a phone holding id 500 looks up to date. Prefix ids with an id for each server start; an unknown prefix means "fetch the snapshot".
2. **Gap between snapshot and stream:** the snapshot includes the id of the last event it contains, and the stream can start from that id (`?after=`). The browser sends `Last-Event-ID` only on its own automatic reconnects.
3. **Error responses:** the browser's `EventSource` stops for good on a response such as 502, which Caddy returns while the app restarts. The client must reconnect itself, with increasing delays.
4. **Silent connections:** if no heartbeat arrives for about 40 s, show "reconnecting" and start again. Also check when the phone is unlocked.
5. **Revoked token:** close its open streams at once.
6. **Several tabs:** browsers allow about six HTTP/1.1 connections per site, which matters for the all-in-one demo laptop. HTTP/2 through Caddy avoids this.

#### Acceptance criteria
- [ ] SPEC.md 6.3 updated
- [ ] Each rule has a test when live updates are built, including a server restart behind Caddy

Found in the design review of 24 Dec 2026. The related fixes are in SPEC.md.


---
_Generated by [Claude Code](https://claude.ai/code)_

## B21. Confirm the POPIA basis for showing youth riders' names before a public cloud pilot
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-24` · issue `#21`
#### Goal
The decision to show full names for all riders, including youth, stands. Before real names appear on a public cloud address, confirm the legal basis with someone qualified in POPIA.

**Spec reference:** SPEC.md 6.5 D, 8.2

#### Questions
- [ ] Does the entry form collect consent from a parent or guardian that covers publishing results online?
- [ ] Does showing names on a public website need more than showing them on a screen at the venue?
- [ ] How long may results stay online?

#### Acceptance criteria
- [ ] Answers recorded in SPEC.md 8.2
- [ ] Until then, cloud pilots use synthetic riders only, or need a live-screen token to view

Found in the design review of 24 Dec 2026. The related fixes are in SPEC.md.


---
_Generated by [Claude Code](https://claude.ai/code)_

## B22. Turn on branch protection for main (needs GitHub Pro or a public repo)
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-24` · issue `#23` · closed `2026-12-25`
#### Goal
`main` is not protected today. Anyone with write access can push to it directly, and the reviews, checks and code owners described in `CONTRIBUTING.md` are not enforced.

**Spec reference:** SPEC.md 9.2 items 2, 8 and 9

#### Why
GitHub's API answers "Upgrade to GitHub Pro or make this repository public to enable this feature" for this private repository.

#### Options
1. **GitHub Pro:** keeps the repo private and allows branch protection.
2. **Make the repo public:** free, but the code and issues are visible to everyone, and the licence needs choosing first (SPEC.md 10 item 12).

Code scanning (CodeQL) and secret scanning on private repos may need a separate paid product. Check before starting #4, because CodeQL is one of its acceptance criteria.

#### Acceptance criteria
- [x] Option chosen by the maintainer: make the repo public, under Apache-2.0 (24 Dec 2026)
- [x] The maintainer has changed the visibility
- [x] `main` requires a pull request and the three CI checks (Lint, test and build; CodeQL; Dependency review), admins included, and blocks force-push and deletion (D21). API readback done; **manual UI confirmation** remains the only V0.1 checklist item (see `NEXT.md` W4)
- [x] #4 updated; CodeQL runs on the public repo

Found in the design review of 24 Dec 2026. The related fixes are in SPEC.md.


---
_Generated by [Claude Code](https://claude.ai/code)_

## B23. Re-order V0.1: move minimal meetings and officials forward, split the schema work
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-24` · issue `#22` · closed `2026-12-24`
#### Goal
Fix the build order of the open issues. This issue proposes the changes; the other issues have not been edited.

#### Problems
- **#5 depends on later work.** QR tokens belong to a meeting (#9) and an official (#15), and both are in V0.2.
- **#3 creates every table at once**, which fixes parts of the schema whose rules are still open.
- **#12 is `priority:should`**, but SPEC.md 1.2 item 15 lists the records import as **must**.

#### Proposed changes
- [ ] #3: create only the tables V0.1 needs (Meeting, Official, OfficialAssignment, QrToken, Session, IdempotencyKey, AuditLog). Later issues add their own.
- [ ] #9 and #15: move creating a meeting and an official into V0.1; the rest stays in V0.2
- [ ] #5, #6 and #7: update the acceptance criteria to match the spec once the fixes are merged (roles read from the database, sessions, first setup by System Admin)
- [ ] #12: change to `priority:must`
- [ ] Order: #4, #3, #8, #7, #5, #6, with #2 any time after #3
- [ ] Build the scoring engine in parallel. It has no dependencies, and it is what will win over officials.

Found in the design review of 24 Dec 2026. The related fixes are in SPEC.md.


---
_Generated by [Claude Code](https://claude.ai/code)_

## B24. Plan V0.3 and V1.0: create the missing issues for scoring, live screen and release
`Grok 4.7` · effort `high` · `HITL/Auto` · added `2026-12-24` · issue `#24` · closed `2026-12-25`
#### Goal
Issues #1–#16 stop at V0.2. Several **must** features in SPEC.md 1.2 have no issue yet. Create them, agree which milestone each belongs to, and tick them off here.

**V0.3 — scoring and live results (proposed)**
- [ ] Scoring engine as a pure module, with the worked examples in 8.6
- [ ] Points Race entry: sprints, lap gains and losses, final-lap order
- [ ] Scratch and 1500m entry, with draws and winner's time
- [ ] Rider status codes, all seven
- [ ] Category and U23 split for combined races
- [ ] 1500m record check and flag
- [ ] Sign-off, reopen and race state rules
- [ ] Safe saving: versions, idempotency keys, drafts on the phone
- [ ] Live updates (SSE) and connection indicator
- [ ] Combined live screen, phone and big-screen layouts

**V1.0 — ready for a pilot (proposed)**
- [ ] Local HTTPS on the race laptop
- [ ] Setup bundle from cloud to laptop
- [ ] Backup to a second disk, with a tested restore on a spare laptop
- [ ] Laptop wipe
- [ ] Playwright tests for each role
- [ ] Load test with 50–100 phones
- [ ] Staging deployment and scripted tests
- [ ] Release to GHCR, with one-command rollback
- [ ] Full dry run at a track, including sunlight readability

#### Acceptance criteria
- [ ] An issue exists for each line above, or the line is dropped with a reason
- [ ] GitHub milestones created for V0.1, V0.2, V0.3 and V1.0

Found in the design review of 24 Dec 2026. The related fixes are in SPEC.md.


---
_Generated by [Claude Code](https://claude.ai/code)_

## B25. Log server errors, and finish the scaffold review leftovers
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-24` · queued
Brief: [briefs/server-error-logging.md](briefs/server-error-logging.md)

The server returns a clean 500 for unexpected errors but logs nothing, so the cause is lost. Found while re-checking the scaffold. Do it before issue #3. The brief also covers the review nits that were left: the error format for bad URLs, type-checking the test files, the iPhone icon, two undocumented settings and a service worker test.

## B26. Add the security headers required by SPEC.md 8.1
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#29` · closed `2026-12-25`
Milestone: V0.1 - Scaffolding & Auth. Goal, dependencies and acceptance criteria are in the issue.

## B27. Implement the scoring engine as a pure module, with the SPEC.md 8.6 worked examples
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-25` · issue `#30` · closed `2026-12-25`
Milestone: V0.3 - Live Scoring & Sign-off (landed early on `main` during V0.1). Goal, dependencies and acceptance criteria are in the issue.

## B28. Safe saving: server-side optimistic locking and idempotency keys
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-25` · issue `#31`
Milestone: V0.2 - Entries, Records & Start Lists. Goal, dependencies and acceptance criteria are in the issue.

## B29. Safe saving: phone drafts, retry states and race result versions
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-25` · issue `#32`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B30. Add Points Race entry: sprints, lap gains and losses, final-lap order
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#33`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B31. Add Scratch and 1500m result entry, with draws and winner's time
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#34`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B32. Implement all seven rider status codes (DNS, DNF, DSQ, WBC, REL, WD, DNQ)
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#35`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B33. Split combined-race results into original categories and the U23 sub-classification
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#36`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B34. Add the 1500m record check and flag, pending commissaire sign-off
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#37`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B35. Add sign-off, reopen, the PC review screen and race state rules
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-25` · issue `#38`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B36. Add live updates (SSE) and the connection indicator
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-25` · issue `#39`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B37. Build the combined live screen with phone and big-screen layouts
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#40`
Milestone: V0.3 - Live Scoring & Sign-off. Goal, dependencies and acceptance criteria are in the issue.

## B38. Set up local HTTPS on the race laptop
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-25` · issue `#41`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B39. Move a setup bundle from the cloud to the race laptop
`Grok 4.7` · effort `high` · `AFK/Auto` · added `2026-12-25` · issue `#42`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B40. Warn when second-disk backups fail, and test restore on a spare laptop
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-25` · issue `#43`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B41. Add the System Admin laptop wipe
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#44`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B42. Add Playwright end-to-end tests for each role
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#45`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B43. Load-test the app with 50–100 simulated phones
`Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · issue `#46`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B44. Deploy to staging on merge to main and run scripted API and UI tests
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-25` · issue `#47`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B45. Release the Docker image to GHCR on tags, with one-command rollback
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-25` · issue `#48`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B46. Run a full dry run at a track, including sunlight readability
`Grok 4.7` · effort `high` · `HITL/Auto` · added `2026-12-25` · issue `#49`
Milestone: V1.0 - Pilot Ready. Goal, dependencies and acceptance criteria are in the issue.

## B47. Review Dependabot's first updates (#51–#54)
`Composer 2.5` · effort `medium` · `HITL/Auto` · added `2026-12-25`
Four development-tool updates opened when CI merged: TypeScript 5 to 7, ESLint 9 to 10, eslint-config-prettier 9 to 10 and eslint-plugin-react-refresh 0.4 to 0.5. Look at them together after the database work (#26). Check each against its CI result; a major jump may need code or config changes, or an ignore rule in `.github/dependabot.yml`. Do not merge on green alone.

## B48. Spec: document non-Secure session cookie exception for local HTTP mode
`Composer 2.5` · effort `low` · `AFK/Auto` · added `2026-12-25` · issue `#85` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth. Documents `TCS_COOKIE_SECURE` in `SPEC.md` 5.2 and the sysadmin guide (D23). No code default change.

## B49. Spec: document GET /api/v1/admin/setup/status in SPEC.md 6.2
`Composer 2.5` · effort `low` · `AFK/Auto` · added `2026-12-25` · issue `#89` · closed `2026-12-25`
**Target milestone:** V0.1 - Scaffolding & Auth. Lists the System Admin first-run status endpoint and response shape from PR `#88`.
