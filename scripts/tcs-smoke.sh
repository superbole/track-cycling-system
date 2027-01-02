#!/usr/bin/env bash
# ./tcs update and rollback with real containers, including an update that changes the database
# (issue #48). Called by docker-smoke.sh with the image it built.
set -euo pipefail

# compose.yaml uses fixed names (container tcs, volume tcs-data), so on a real laptop this would
# work on real data. It only runs on a throwaway CI machine.
if [[ "${GITHUB_ACTIONS:-}" != "true" ]]; then
  echo "==> Skipping the ./tcs smoke test: it only runs in CI"
  exit 0
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."
IMAGE="$1"
REGISTRY_PORT=15000
export TCS_IMAGE_REPOSITORY="localhost:${REGISTRY_PORT}/tcs" PORT=18090
STEP="packages/server/migrations/9001_smoke.sql"

cleanup() {
  docker compose down -v >/dev/null 2>&1 || true
  docker rm -f tcs-smoke-registry >/dev/null 2>&1 || true
}
trap cleanup EXIT

healthy() { curl -fsS "http://127.0.0.1:${PORT}/api/v1/health" >/dev/null; }
has_step() { docker compose exec -T tcs test -f "$STEP"; }

docker run -d --name tcs-smoke-registry -p "${REGISTRY_PORT}:5000" registry:2 >/dev/null
docker tag "$IMAGE" track-cycling-system:local
docker compose up -d --no-build --wait --wait-timeout 120 tcs

echo "==> ./tcs update to a version that changes the database"
printf 'FROM %s\nRUN echo "CREATE TABLE RollbackSmoke (id INTEGER);" > %s\n' "$IMAGE" "$STEP" |
  docker build -q -t "${TCS_IMAGE_REPOSITORY}:stable" - >/dev/null
docker push -q "${TCS_IMAGE_REPOSITORY}:stable"
./tcs update
healthy
has_step

echo "==> ./tcs rollback explains, and changes nothing"
if ./tcs rollback; then
  echo "rollback should have asked for --restore-data" >&2
  exit 1
fi
healthy
has_step

echo "==> ./tcs rollback --restore-data"
./tcs rollback --restore-data
healthy
if has_step; then
  echo "the newer version is still running" >&2
  exit 1
fi
./tcs status
echo "./tcs smoke test passed."
