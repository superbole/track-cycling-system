# CHANGELOG

Finished work, newest first: one dated entry per session that shipped something.

## 2026-12-25 — V0.1 wrap-up: auth on `main`, docs and bookkeeping

- **V0.1 feature work on `main`:** monorepo scaffold (`#1`), Docker (`#2`), SQLite WAL and backups (`#3` / `#26`), CI with CodeQL / actionlint / zizmor / Docker smoke / PII guardrail (`#4`, `#68`, `#73`, `#74`, `#75`), security headers (`#29`), server-side RBAC (`#7`), append-only audit log (`#8`), scoring engine module (`#30`), sysadmin deployment guide (`#16` / `#71`), signed QR login (`#5` / PR `#80`), System Admin login and demo mode (`#6` / PR `#88`).
- **Docs:** `SPEC.md` 5.2 and the sysadmin guide document the `TCS_COOKIE_SECURE` fail-closed override for isolated local HTTP (`#85`). `SPEC.md` 6.2 lists `GET /api/v1/admin/setup/status` (`#89`).
- **Bookkeeping:** `NEXT.md` points at **V0.2** (`#84`, then `#9`–`#15` / `#31`). `#23` remains the only manual V0.1 checklist item (confirm `main` protection in the GitHub UI). Decisions D23–D25 recorded.

## 2026-12-25 — Public repo, CI merged and `main` protected

- **B22 closed (issue #23).** The repo is public. `main` needs a pull request and three passing checks (Lint, test and build; CodeQL; Dependency review), applies to admins, and blocks force-push and deletion (D21). Read back from GitHub; a direct push was not tried.
- **B4 closed (issue #4).** The CI workflow is merged (#25). Both checks that failed on the private repo passed once it was public.
- Before going public, searched every branch and pull request, the issues, comments, reviews and the CI log: no secrets or real rider data.
- Secret scanning with push protection and private vulnerability reporting are on. Dependabot alerts and the approval rule for outside contributors could not be read from a cloud session (D22).
- Reviewed #26 at d0e2df4: restore works in a real container, changes requested for two restore problems. Fixes were pushed later and are not reviewed.
- Dependabot opened #51–#54; several jump a major version, so none is merged (B47).

## 2026-12-25 — Docker merged, and every V1 feature has an issue

- **B2 closed (issue #2).** The Docker image and compose setup are merged (#27). Tested with the database branch as well: it builds, starts, applies the migration and backs up.
- **B24 closed (issue #24).** Created 21 issues, #29–#49, for scoring, live results, race-day saving and release (B26–B46). Issues #9–#15 now depend on #31, safe saving on the server.
- Created the milestones V0.1, V0.2, V0.3 and V1.0, and put every issue that has a milestone label in its milestone.
- Agents now work through GitHub (D20), and a scheduled check reviews new pull requests and comments. Three race rules decided (D17–D19).
- Still open: #26 needs fixes to restore inside Docker, and #25 waits for the repo to be public.

## 2026-12-24 — Moved to a clean repo

- Started this repo from the current files with a clean first commit, ready to be made public (D16). The earlier repo, with the pull requests and reviews, stays private as an archive.
- Copied all 24 issues. #1–#16 keep their numbers; the later ones are now #17–#24.

## 2026-12-24 — Build order, licence and scoring rules decided

- **B23 closed (issue #22).** The new V0.1 build order is accepted (D3). Issues #3, #5, #6, #7, #9, #12 and #15 now match it: CI, database, audit log, permissions, QR login, admin login.
- **B17 closed (issue #17).** Four scoring rules decided and added to `SPEC.md` with examples (D4, D12, D13, D14).
- The repo will be public, under Apache-2.0 (D2, D15). A search of all history found no secrets or real rider data. The visibility change itself is still to do.
- Added a fifth question for the TD in #18: does Elite with U23 count as combined for records?

## 2026-12-24 — Scaffold merged

- **B1 closed (issue #1).** The scaffold is merged: npm workspaces, the Fastify API with a health check, and the React PWA.
- Cursor fixed the review blocker and most of the nits. Checked in a fresh clone together with the spec changes: typecheck, build, rebuild, lint, formatting and all 11 tests pass, and `npm audit` finds nothing in the production dependencies.
- Deferred to B25: unexpected server errors are not logged, plus the small review leftovers.

## 2026-12-24 — Design review, scaffold review and Cairn setup

- Reviewed `SPEC.md` and issues #1–#16 before the V0.1 build. The stack stands. The gaps were in how the parts join up: first login, cloud to laptop, sign-off, saving, and backups.
- Proposed fixes for 15 of them, approved by the maintainer (D1). Six change items that were marked Decided.
- Reviewed the scaffold: changes requested, for one blocker (`npm run typecheck` fails on a clean checkout) with a tested fix. GitHub only accepted the review as a comment, so it does not block the merge.
- Filed the rest as issues #17–#24.
- Set up the Cairn files. `BACKLOG.md` holds all 24 open issues, each with a model, effort and attendance.
- Deferred: the first backlog sync to GitHub. The sync tool cannot reach GitHub's issue API from a cloud session, so it will run at the first wrap on a computer where `gh` works.
