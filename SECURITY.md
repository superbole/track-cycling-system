# Security Policy

## Reporting a vulnerability

Please do **not** open a public issue for a security problem.

- Use GitHub's private vulnerability reporting on this repository (**Security** tab → **Report a vulnerability**), if enabled.
- Otherwise contact the repository owner, @superbole, privately through GitHub.

Please include what you found, how to reproduce it, and the version or commit. You should get an acknowledgement within a few days.

## Supported versions

Only the latest release on the `stable` channel is supported. The `beta` channel is for testing.

## Security practices in the app

- Signed QR tokens bound to one role and one meeting, verified offline, revocable.
- Server-side role checks on every write.
- System Admin password set by environment variable; demo mode switched by a separate environment flag.
- No national ID numbers are stored; CSA IDs are never shown publicly.
- Append-only audit log, viewable by System Admin only.
- Follows the OWASP Top 10 and OWASP ASVS guidance (SPEC.md section 8).

## GitHub security baseline

1. Passkey or 2FA on every account with access.
2. Protected `main`: pull requests and review required, no direct pushes, no force-push or deletion.
3. Third-party Actions pinned to full commit SHAs; Dependabot keeps the pins up to date.
4. Default `GITHUB_TOKEN` permissions read-only; extra permissions granted per job only when needed.
5. Approval required before workflows run on pull requests from forks or first-time contributors.
6. As few CI secrets as possible; deploy secrets kept in environments with protection rules; secrets never printed or uploaded in debug artifacts.
7. Cursor and Claude apps get access to this repository only, with the fewest permissions possible; fine-grained tokens with expiry.
8. CodeQL Action kept at 4.39.7 or later; secret scanning with push protection turned on.
9. `CODEOWNERS` requires the owner's review for changes under `.github/workflows` (and for `SPEC.md`).
10. Watch for unexpected workflow runs, gaps in run numbers, or odd pull requests such as "docs: dependency audit notes".
11. Trivy Actions (`aquasecurity/trivy-action`, and `aquasecurity/setup-trivy` if used) may run only at a commit SHA listed in `.github/trivy-action-allowlist.txt`. CI fails otherwise.

## Approving a new Trivy version

Dependabot may open a pull request that bumps a Trivy Action pin. The allowlist check is the merge gate: a new SHA cannot reach `main` until it is reviewed and added to `.github/trivy-action-allowlist.txt`. Dependabot cooldown does not delay security updates, so this check is the actual control.

To approve a new version:

1. Confirm the GitHub release is immutable (the tag still points at the same commit SHA).
2. Review the release changes and any nested action pins used by the Trivy Action.
3. Update the workflow pin and add the new SHA to the allowlist in the same pull request.
4. Remove an old SHA from the allowlist only after no workflow still references it.

If CI reports that a Trivy Action reference is not approved, the new version needs review and must be added to the allowlist. Do not merge the bump on the pin change alone.
