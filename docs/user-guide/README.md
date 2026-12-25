# Track Cycling System — User Guide

End-user documentation for each role that uses the officials' app, plus the System Admin & Deployment Guide. Keep these pages in the repository so every feature PR can update the matching role guide next to the code.

A GitHub wiki mirror is optional later for people who prefer reading on the wiki UI. Until then, this folder is the source of truth.

**Spec reference:** SPEC.md item 24; roles and permissions in sections 5.3 and 5.6; deployment in sections 2.3–2.6 and 9.4.

## Guides

| Audience | Guide |
|---|---|
| Race Secretary | [race-secretary.md](race-secretary.md) |
| Race Director | [race-director.md](race-director.md) |
| Judge | [judge.md](judge.md) |
| Judge Referee | [judge-referee.md](judge-referee.md) |
| President of the Commissaires Panel (PC) | [president-of-commissaires.md](president-of-commissaires.md) |
| Combined live screen (commentator & spectators) | [live-screen-and-spectators.md](live-screen-and-spectators.md) |
| System Admin & Deployment | [sysadmin.md](sysadmin.md) |

## How to update

**Every feature PR that changes what a role sees or does must update that role's guide in the same PR.** Reviewers check this against the PR checklist.

1. Prefer short, actionable steps. Link to the relevant `SPEC.md` section when a rule needs the full technical wording.
2. Use synthetic examples only. Never put real rider names, CSA IDs, national ID numbers, personal names, or personal email addresses in the guides.
3. Mark unfinished V1 workflows clearly (for example with `_TODO: fill when feature lands_`) so the dry-run checklist stays honest.

## Status

Starter skeletons for role workflows; the System Admin & Deployment Guide covers the four supported run modes for V0.1. Fill in screenshots and end-to-end race-day flows as each feature lands. Issue #16 stays open until all V1 workflows are documented.
