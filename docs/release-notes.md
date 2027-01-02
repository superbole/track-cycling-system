## Install or update

**Race laptop: update only at home, while online, during setup. Never at the track.**

- **Update an installed laptop:** run `./tcs update` in the folder with `compose.yaml`. It takes a backup first.
- **Go back:** run `./tcs rollback`. The previous version stays installed, so this works offline. If the update changed the database, the command explains what happens to newer data before it does anything.
- **New laptop:** follow "Local venue laptop" in the [System Admin guide](https://github.com/superbole/track-cycling-system/blob/main/docs/user-guide/sysadmin.md). Use `./tcs update` in place of the build step.

`stable` is for organisers. `beta` is for testing and must not run a real meeting.
