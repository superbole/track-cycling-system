# NEXT — Track Cycling System

## Queue

1. **Review the database fixes on pull request #26** — Opus · high · HITL/Auto
   Brief: [briefs/review-database-pr.md](briefs/review-database-pr.md)
   Restore fixes were pushed after the last review; V0.1 waits on this.
2. **Log server errors, and finish the scaffold review leftovers** — Sonnet · medium · AFK/Auto
   Brief: [briefs/server-error-logging.md](briefs/server-error-logging.md)
   Unexpected errors are hidden today with no trace.
3. **Test HTTPS and Wi-Fi with real phones and no internet** — Opus · high · HITL/Plan
   Brief: [briefs/venue-https-spike.md](briefs/venue-https-spike.md)
   The riskiest part of race day, issue #20. Needs a laptop, a router, an Android phone and an iPhone.

## Decisions

**D5. Five scoring questions: WBC, DSQ, REL, first sprint on 457 m, Elite + U23 records** — answer: `ask Technical Director` · added `2026-12-24` · → [#18](https://github.com/superbole/track-cycling-system/issues/18)
**D6. POPIA basis for showing youth names online** — answer: `ask POPIA adviser` · added `2026-12-24` · → [#21](https://github.com/superbole/track-cycling-system/issues/21)
**D22. Are Dependabot alerts on, and is approval required for outside contributors' workflows?** — answer: `here` · added `2026-12-25` · → [brief](briefs/make-repo-public.md)

## Watching

**W2. Merge the database, pull request #26** — `Opus` · effort `high` · `HITL/Auto` · added `2026-12-24` · check after `Claude approves #26`
**W3. Set how often the scheduled GitHub check runs: hourly now, less often if most runs find nothing** — `Sonnet` · effort `medium` · `AFK/Auto` · added `2026-12-25` · check after `2026-12-27`

---

Officials' app for track cycling results: phones at the venue, one container, works offline. Spec: [SPEC.md](SPEC.md)
Aim: V0.1 runs in one container, with officials signing in by QR code and every write permission-checked and audited.
Finished work: [CHANGELOG.md](CHANGELOG.md) · Backlog: [BACKLOG.md](BACKLOG.md) · Why: [docs/decisions.md](docs/decisions.md) · Briefs: [briefs/](briefs/)
