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

## What keeps secrets out of the image

`.dockerignore` leaves out `.env` files and `data/`. Keys and passwords are made or given when the container starts, never when the image is built.
