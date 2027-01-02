# Releases and staging

For the maintainer. Race laptops: see "Updating and rolling back" in the [System Admin guide](user-guide/sysadmin.md).

## Make a release

1. Set `APP_VERSION` in `packages/shared/src/version.ts` (the release stops if it differs from the tag) and merge it to `main`.
2. Tag that commit on `main` and push the tag: `v1.2.0` for organisers, or `v1.2.0-beta.1` for testing.
3. The release workflow builds the image, runs the smoke test, pushes it to `ghcr.io/superbole/track-cycling-system` and creates the GitHub Release with [release-notes.md](release-notes.md).

| Tag | Image tags |
|---|---|
| `vX.Y.Z` | `X.Y.Z`, `X.Y`, `stable` |
| `vX.Y.Z-beta.N` | `X.Y.Z-beta.N`, `beta` |

`node scripts/release-tags.mjs v1.2.0` prints what a tag will publish. The first time, make the GHCR package public, or laptops need a login to download it.

## Staging tests

`scripts/staging-tests.sh` runs a whole race day, from entries to sign-off, against a server that is already running. It uses the same API the phones use, and synthetic riders only.

```bash
E2E_BASE_URL=https://staging.example.org E2E_ADMIN_PASSWORD=... scripts/staging-tests.sh
```

- Set `E2E_EXPECTED_REVISION` to a commit to wait until that build answers. Images built with `--build-arg TCS_REVISION=<commit>` show it on `/api/v1/health`.
- Each run adds two meetings. The script refuses a server that has any other meeting, so it never touches a real one. To start clean, delete the staging data volume.
- Never upload `e2e-results/` from a staging run: its screenshots show a login QR code. Traces and videos are off for the same reason.

## What keeps secrets out of the image

`.dockerignore` leaves out `.env` files and `data/`. Keys and passwords are made or given when the container starts, never when the image is built.
