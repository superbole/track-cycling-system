# NEXT — Track Cycling System

## Queue

1. **Enforce shared Zod API contracts (`#84`)** — Grok 4.7 · high · AFK/Auto
   Start of **V0.2 - Entries, Records & Start Lists**. Put request/response schemas in `packages/shared` so server and web cannot drift as V0.2 routes land.
2. **Meeting, category and rider model (`#9`), then entries / records / officials (`#10`–`#15`) with safe saving (`#31`)** — Grok 4.7 · high · AFK/Auto
   V0.2 core data and Race Secretary workflows; `#9`–`#15` depend on `#31` where noted on the issues.
3. **Log server errors, and finish the scaffold review leftovers** — Composer 2.5 · medium · AFK/Auto
   Brief: [briefs/server-error-logging.md](briefs/server-error-logging.md)
   Unexpected errors are hidden today with no trace.
4. **Test HTTPS and Wi-Fi with real phones and no internet** — Grok 4.7 · high · HITL/Plan
   Brief: [briefs/venue-https-spike.md](briefs/venue-https-spike.md)
   The riskiest part of race day, issue #20. Needs a laptop, a router, an Android phone and an iPhone.

## Decisions

**D5. Five scoring questions: WBC, DSQ, REL, first sprint on 457 m, Elite + U23 records** — answer: `ask Technical Director` · added `2026-12-24` · → [#18](https://github.com/superbole/track-cycling-system/issues/18)
**D6. POPIA basis for showing youth names online** — answer: `ask POPIA adviser` · added `2026-12-24` · → [#21](https://github.com/superbole/track-cycling-system/issues/21)
**D22. Are Dependabot alerts on, and is approval required for outside contributors' workflows?** — answer: `here` · added `2026-12-25` · → [brief](briefs/make-repo-public.md)

## Watching

**W4. Manual confirmation that `main` branch protection still matches D21** — `HITL` · added `2026-12-25` · issue [#23](https://github.com/superbole/track-cycling-system/issues/23)
  Only remaining manual V0.1 checklist item. API readback already showed PR + Lint/test/build, CodeQL and Dependency review required, admins included, force-push and deletion blocked. Maintainer should confirm in the GitHub UI (and that a direct push is refused) when convenient.
**W3. Set how often the scheduled GitHub check runs: hourly now, less often if most runs find nothing** — `Composer 2.5` · effort `medium` · `AFK/Auto` · added `2026-12-25` · check after `2026-12-27`

---

Officials' app for track cycling results: phones at the venue, one container, works offline. Spec: [SPEC.md](SPEC.md)
**V0.1 - Scaffolding & Auth** is complete on `main` aside from the manual `#23` confirmation above. Next milestone: **V0.2 - Entries, Records & Start Lists** (start with `#84`, then `#9`–`#15` / `#31`).
Finished work: [CHANGELOG.md](CHANGELOG.md) · Backlog: [BACKLOG.md](BACKLOG.md) · Why: [docs/decisions.md](docs/decisions.md) · Briefs: [briefs/](briefs/)
