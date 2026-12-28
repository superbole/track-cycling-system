# Race Director

**Status:** Skeleton. Fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6.

## What this role does

View everything; help with schedule and setup **before** publication. No result edits on race day.

## Sign in

1. Scan your Race Director QR code.
2. Confirm the meeting.

## Permissions (V1)

Allowed (see SPEC.md 5.6):

- View races, start lists and results
- Edit meeting details and build programme/schedule/distances **before publication**
- Cancel a race before publication (proposed)
- Import entries or records; manage officials list and QR generation during setup
- Invalidate leaked QR tokens; import a setup bundle
- Print/export result sheets when that feature exists (EF)

Not allowed:

- Enter or correct results (sprints, finishing order, times, lap events)
- Sign off, reopen official results, or set rider status codes
- Change distances after publication
- Audit log, wipe, or demo mode (System Admin)

## V1 workflows

- [ ] Help edit meeting details (name, dates, venue, track length, level) before publication.
- [ ] View entries and categories. Day-entry writes stay with the Race Secretary and PC.
- [ ] Help build programme, schedule and distances before publication.
- [ ] Import entries or records when helping setup (with Race Secretary / PC as needed).
- [x] Manage officials and QR at `/meetings/{meetingId}/officials` during setup (same screen as Race Secretary).
- [ ] Cancel a race before publication when agreed (proposed).
- [ ] View live results; do not edit scoring.

Race Director uses the same **Officials & QR** screen as the Race Secretary; server checks SPEC.md 5.6 `manage_officials_and_qr`.

## Screenshots

_TODO_
