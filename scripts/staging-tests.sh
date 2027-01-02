#!/usr/bin/env bash
# Scripted API and UI tests against staging: a whole race day, from entries to sign-off, through
# the same API the phones use (SPEC.md 8.5 and 9.3, issue #47).
#
#   E2E_BASE_URL=https://staging.example.org E2E_ADMIN_PASSWORD=... scripts/staging-tests.sh
#
# Optional: E2E_EXPECTED_REVISION=<commit> waits until that build answers.
# It adds two synthetic meetings on each run, and refuses a server that has any other meeting.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

: "${E2E_BASE_URL:?Set E2E_BASE_URL to the staging address}"
: "${E2E_ADMIN_PASSWORD:?Set E2E_ADMIN_PASSWORD to the staging System Admin password}"
# The admin password is sent here, so plain http is for this computer only. The whole address is
# matched: http://localhost:1@other-host/ would go to other-host.
if ! [[ $E2E_BASE_URL =~ ^(https://[^@]+|http://(localhost|127\.0\.0\.1)(:[0-9]+)?/?)$ ]]; then
  echo "E2E_BASE_URL must start with https:// (the admin password is sent to it)" >&2
  exit 1
fi

npm run build -w @tcs/shared >/dev/null
exec npx playwright test --config playwright.staging.config.ts "$@"
