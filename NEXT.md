# NEXT — Track Cycling System

## Queue

1. **Log server errors, and finish the scaffold review leftovers** — Sonnet · medium · AFK/Auto
   Brief: [briefs/server-error-logging.md](briefs/server-error-logging.md)
   Unexpected errors are hidden today with no trace; fix before the database work.
2. **Make the repo public, then protect `main`** — Sonnet · medium · HITL/Auto
   Brief: [briefs/make-repo-public.md](briefs/make-repo-public.md)
   Issue #23. The maintainer changes the visibility; the CI work waits for this.
3. **Test HTTPS and Wi-Fi with real phones and no internet** — Opus · high · HITL/Plan
   Brief: [briefs/venue-https-spike.md](briefs/venue-https-spike.md)
   The riskiest part of race day, issue #20. Needs a laptop, a router, an Android phone and an iPhone.
4. **Create the missing V0.3 and V1.0 issues** — Opus · high · HITL/Auto
   Brief: [briefs/plan-v03-v10-issues.md](briefs/plan-v03-v10-issues.md)
   Scoring, the live screen and release work have no issues yet, issue #24. All 21 drafts are checked and wait for the maintainer's approval there.

## Decisions

**D5. Five scoring questions: WBC, DSQ, REL, first sprint on 457 m, Elite + U23 records** — answer: `ask Technical Director` · added `2026-12-24` · → [#18](https://github.com/superbole/track-cycling-system/issues/18)
**D6. POPIA basis for showing youth names online** — answer: `ask POPIA adviser` · added `2026-12-24` · → [#21](https://github.com/superbole/track-cycling-system/issues/21)

## Watching

**W1. Re-run the failing checks on pull request #25 and merge it, issue #4** — `Sonnet` · effort `medium` · `HITL/Auto` · added `2026-12-24` · check after `the repo is public`
**W2. Merge the database, pull request #26, after Docker, #27, which is ready now** — `Opus` · effort `high` · `HITL/Auto` · added `2026-12-24` · check after `Claude approves #26`
**W3. Set how often the scheduled GitHub check runs: hourly now, less often if most runs find nothing** — `Sonnet` · effort `medium` · `AFK/Auto` · added `2026-12-25` · check after `2026-12-27`

---

Officials' app for track cycling results: phones at the venue, one container, works offline. Spec: [SPEC.md](SPEC.md)
Aim: V0.1 runs in one container, with officials signing in by QR code and every write permission-checked and audited.
Finished work: [CHANGELOG.md](CHANGELOG.md) · Backlog: [BACKLOG.md](BACKLOG.md) · Why: [docs/decisions.md](docs/decisions.md) · Briefs: [briefs/](briefs/)
