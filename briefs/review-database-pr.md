# Review the database fixes on pull request #26

**Grok · high · HITL/Auto** (model tiers: [AGENTS.md](../AGENTS.md#builder-model-tiers))
**Prior decisions:** D20, D21
**Issue:** #3 · **Spec:** SPEC.md 2.2, 2.4, 3.2

## Do

1. Read the comments and reviews on #26. If the scheduled check has already reviewed the newest commit, go to step 4.
2. Check the fixes against the review of d0e2df4, starting at 1e94b44: a damaged backup is refused and the current database kept; active tokens are listed after every restore; the two setup steps are back in the sysadmin guide; the smaller fixes.
3. Run the project checks, and try restore in a real container, including a truncated bundle. Post the review on the pull request.
4. **Checkpoint.** Give the maintainer the verdict. Merge only when they say so. The three required checks must pass on the newest commit.
