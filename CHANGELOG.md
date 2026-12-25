# CHANGELOG

Finished work, newest first: one dated entry per session that shipped something.

## 2026-12-25 — Docker image and compose (issue #2)

- Multi-stage `Dockerfile` (Node 22 slim, non-root `tcs` user), `compose.yaml` with named volume `tcs-data` at `/data`, `.dockerignore` and `.env.example`.
- Server loads SPEC.md 2.3 env vars and ensures `TCS_DATA_DIR` exists on start.
- README and System Admin guide updated with Docker quickstart.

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
