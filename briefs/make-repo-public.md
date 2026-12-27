# Make the repo public, then protect `main`

**Composer · medium · HITL/Auto** (model tiers: [AGENTS.md](../AGENTS.md#builder-model-tiers))
**Prior decisions:** D2, D15, D16
**Issue:** #23 · **Spec:** SPEC.md 9.2

## Why

The maintainer chose a public repo over paying for GitHub Pro (D2). Branch protection is free on public repos. The CI work (#4) waits for this, because its CodeQL scan is also free there.

## Already checked, 24 Dec 2026

This repo was started from a clean first commit, so that no personal names are in its history (D16). The files, issues and history were searched: no secrets, keys, email addresses, personal names or real rider data.

## Do

1. Repeat the search for anything added since: names, emails, keys, tokens, rider data.
2. **Checkpoint.** Show the maintainer the result. Going public cannot be fully undone, because others may copy the repo.
3. **The maintainer** changes the visibility: repo Settings, General, Danger Zone, Change visibility.
4. Protect `main`: pull request required, no force-push, no deletion. Add required checks once CI (#4) exists.
   - Do not require an approving review yet. Pull requests are opened from the maintainer's own account, and GitHub does not let people approve their own, so nothing could be merged.
5. Turn on secret scanning with push protection, Dependabot alerts and private vulnerability reporting (`SECURITY.md` points to it).
6. Require approval before workflows run on pull requests from outside contributors.

## Verify

A direct push to `main` is refused. Read each setting back from GitHub rather than assuming it was saved.
