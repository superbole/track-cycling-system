#!/bin/sh
# Minimal stand-in for `npm` in the runtime image (the real npm is removed to
# keep its bundled libraries out of the image). Supports only:
#   npm run backup [-- args]
#   npm run restore [-- args]
set -eu
# Same default the real `npm run` scripts apply (packages/server/package.json).
export TCS_DATA_DIR="${TCS_DATA_DIR:-/data}"
if [ "${1:-}" = "run" ] && { [ "${2:-}" = "backup" ] || [ "${2:-}" = "restore" ]; }; then
  cmd="$2"
  shift 2
  [ "${1:-}" = "--" ] && shift
  exec node "/app/packages/server/dist/cli/${cmd}.js" "$@"
fi
echo "npm is not available in the runtime image; only 'npm run backup' and 'npm run restore' are supported." >&2
exit 1
