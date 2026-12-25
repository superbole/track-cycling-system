# Race Secretary

**Status:** Skeleton. Fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 A, 7.1.

## What this role does

Entries, CSV import, start lists, day entries, DNS, officials list and QR tokens, programme setup before publication.

## Sign in

1. Scan your Race Secretary QR code (or open the login link from the phone camera).
2. Confirm the meeting name and your role on the home screen.

QR codes are generated on the device that runs the meeting (SPEC.md 2.6). There is no password for this role.

## Permissions (V1)

Allowed (see SPEC.md 5.6 for the full matrix):

- View races, start lists and results
- Enter manual 1500m times from handwritten timesheets
- Set DNS; open/close and seed start lists; assign start positions
- Add or scratch riders before the start list closes; change category before racing starts
- Edit meeting details and build programme/schedule/distances **before publication**
- Cancel a race before racing starts (proposed)
- Import entries CSV or records; manage officials and QR tokens; invalidate leaked tokens
- Import a setup bundle (manual refresh of laptop cached server data)
- Print/export result sheets when that feature exists (EF)

Not allowed:

- Result sign-off, reopen of official results, DNF/DSQ/WBC/REL, lap gains/losses
- Most race-day scoring edits (sprint places, finishing order, final-lap order)
- Changing distances after publication
- Audit log, wipe, or demo mode (System Admin)

## V1 workflows

### Meeting and programme

- [ ] Open the meeting the System Admin created and complete its details (name, dates, venue, track length, level).
- [ ] Build the programme (Points, Scratch, 1500m); set distances before publish.
- [ ] Publish the programme (locks distances).

_TODO: screenshots and step-by-step UI once meeting/programme screens land._

### Entries

- [ ] Download the sample CSV (`docs/sample-entries.csv`) and prepare the entries file (synthetic data in demos).
- [ ] Import with dry-run; fix row errors; commit.
- [ ] Add or edit day entries; attach CSA ID when available (never shown publicly).

_TODO: fill when CSV import and day-entry forms land._

### Start lists

- [ ] Build the start list; assign start positions (and rail / blue band if used).
- [ ] Close the start list before racing.
- [ ] Mark DNS / WD before the start when needed.

_TODO: fill when start-list screens land._

### Officials and QR

- [ ] Maintain the officials list and role assignments.
- [ ] Generate and print QR sheets on the device that will run the meeting; revoke and re-issue if a token leaks.
- [ ] Check how many devices use each token; an extra device may mean a copied QR code.

QR login (API): scan opens `https://<host>/login#t=<token>` (token in the URL fragment only). The server verifies the Ed25519 signature, meeting binding, expiry and revocation, then sets an HttpOnly, SameSite=Strict session cookie. Roles on the token are for display; permissions come from the officials list in the database on every request. Revoking or re-issuing a token ends its sessions immediately.

_TODO: fill screen steps when the officials/QR UI lands (#6 / #15)._

## Tips

- National ID numbers are never imported; a 13-digit lookalike is rejected.
- After publication, distances cannot be changed by anyone.
- CSA ID is optional and never appears on the live screen.

## Screenshots

_TODO_
