# Race Secretary

**Status:** Skeleton — fill in as features land.  
**Spec:** SPEC.md sections 5.3, 5.6, 6.5 A, 7.1.

## What this role does

Entries, CSV import, start lists, day entries, DNS, officials list and QR tokens, programme setup before publication.

## Sign in

1. Scan your Race Secretary QR code (or open the login link from the phone camera).
2. Confirm the meeting name and your role on the home screen.

## Common tasks

### Meeting and programme

- [ ] Open the meeting the System Admin created and complete its details (name, dates, venue, track length, level).
- [ ] Build the programme (Points, Scratch, 1500m); set distances before publish.
- [ ] Publish the programme (locks distances).

### Entries

- [ ] Download the sample CSV and prepare the entries file (synthetic data in demos).
- [ ] Import with dry-run; fix row errors; commit.
- [ ] Add or edit day entries; attach CSA ID when available (never shown publicly).

### Start lists

- [ ] Build the start list; assign start positions (and rail / blue band if used).
- [ ] Close the start list before racing.
- [ ] Mark DNS / WD before the start when needed.

### Officials and QR

- [ ] Maintain the officials list and role assignments.
- [ ] Generate and print QR sheets on the device that will run the meeting; revoke and re-issue if a token leaks.
- [ ] Check how many devices use each token; an extra device may mean a copied QR code.

## What you cannot do

Result sign-off, reopen of official results, and most race-day scoring edits (see permission matrix).

## Tips

- National ID numbers are never imported; a 13-digit lookalike is rejected.
- After publication, distances cannot be changed by anyone.

## Screenshots

_TODO_
