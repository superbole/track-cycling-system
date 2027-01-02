#!/usr/bin/env bash
# Build the production image, boot it on a fresh SQLite volume, and smoke-test
# /api/v1/health, migrations, and static PWA assets (issue #68).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

IMAGE_TAG="${TCS_SMOKE_IMAGE:-track-cycling-system:ci-smoke}"
CONTAINER_NAME="${TCS_SMOKE_CONTAINER:-tcs-ci-smoke}"
HOST_PORT="${TCS_SMOKE_PORT:-18080}"
VOLUME_NAME="${TCS_SMOKE_VOLUME:-tcs-ci-smoke-data}"
HEALTH_URL="http://127.0.0.1:${HOST_PORT}/api/v1/health"
READY_TIMEOUT_SEC="${TCS_SMOKE_TIMEOUT:-90}"
HEALTH_FILE="$(mktemp)"

cleanup() {
  docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
  docker volume rm -f "$VOLUME_NAME" >/dev/null 2>&1 || true
}
trap 'cleanup; rm -f "$HEALTH_FILE"' EXIT

cleanup
# Checked after the cleanup, so a container left by an earlier run does not count.
if (exec 3<>"/dev/tcp/127.0.0.1/${HOST_PORT}") 2>/dev/null; then
  echo "Port ${HOST_PORT} is already in use. Choose another: TCS_SMOKE_PORT=18081 $0" >&2
  exit 1
fi

echo "==> Building ${IMAGE_TAG}"
docker build -t "$IMAGE_TAG" .

echo "==> Starting container on port ${HOST_PORT}"
docker volume create "$VOLUME_NAME" >/dev/null
docker run -d \
  --name "$CONTAINER_NAME" \
  -p "${HOST_PORT}:8080" \
  -e TCS_MODE=local \
  -e TCS_DATA_DIR=/data \
  -e TCS_DEMO_MODE=false \
  -e PORT=8080 \
  -e HOST=0.0.0.0 \
  -v "${VOLUME_NAME}:/data" \
  "$IMAGE_TAG" >/dev/null

echo "==> Waiting for ${HEALTH_URL}"
deadline=$((SECONDS + READY_TIMEOUT_SEC))
until curl -fsS "$HEALTH_URL" >"$HEALTH_FILE" 2>/dev/null; do
  if (( SECONDS >= deadline )); then
    echo "Timed out waiting for health endpoint" >&2
    docker logs "$CONTAINER_NAME" >&2 || true
    exit 1
  fi
  if ! docker inspect -f '{{.State.Running}}' "$CONTAINER_NAME" 2>/dev/null | grep -qx true; then
    echo "Container exited before becoming healthy" >&2
    docker logs "$CONTAINER_NAME" >&2 || true
    exit 1
  fi
  sleep 2
done

python3 - "$HEALTH_FILE" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as fh:
    payload = json.load(fh)
if payload.get("status") != "ok":
    print("Unexpected health payload:", payload, file=sys.stderr)
    sys.exit(1)
print("Health OK:", payload)
PY

echo "==> Verifying migrations applied"
docker exec "$CONTAINER_NAME" node --input-type=module -e '
import Database from "better-sqlite3";
const db = new Database("/data/tcs.sqlite", { readonly: true });
const rows = db.prepare("SELECT version, name FROM schema_migrations ORDER BY version").all();
if (!rows.length) {
  console.error("schema_migrations is empty");
  process.exit(1);
}
console.log("Migrations:", rows.map((r) => `${r.version}_${r.name}`).join(", "));
db.close();
'

echo "==> Verifying static PWA assets"
index_body="$(curl -fsS "http://127.0.0.1:${HOST_PORT}/")"
printf '%s' "$index_body" | grep -qi '<html' || {
  echo "Root response did not look like HTML" >&2
  exit 1
}
printf '%s' "$index_body" | grep -Eqi 'script|manifest|root' || {
  echo "Root HTML missing expected PWA markers" >&2
  exit 1
}

# Vite emits hashed assets under /assets; confirm at least one JS chunk is served.
asset_path="$(printf '%s' "$index_body" | sed -n 's/.*src="\(\/assets\/[^"]\+\.js\)".*/\1/p' | head -n 1)"
if [[ -z "$asset_path" ]]; then
  echo "index.html did not reference a /assets/*.js bundle" >&2
  exit 1
fi
curl -fsSI "http://127.0.0.1:${HOST_PORT}${asset_path}" | head -n 1 | grep -q '200' || {
  echo "Failed to fetch bundled asset ${asset_path}" >&2
  exit 1
}
echo "Served asset ${asset_path}"

echo "==> Verifying no hidden, database or backup files are served"
leftovers="$(docker exec "$CONTAINER_NAME" find /app/packages/web/dist -mindepth 1 \
  \( -name '.*' ! -path '/app/packages/web/dist/.well-known' \
  -o -iname '*.db' -o -iname '*.sqlite*' -o -iname '*.sql' -o -iname '*.bak' -o -iname '*.old' \
  -o -iname '*.dump' -o -iname '*.tar' -o -iname '*.gz' -o -iname '*.tgz' -o -iname '*.zip' \
  -o -iname '*.env' -o -iname '*.log' \))"
if [[ -n "$leftovers" ]]; then
  echo "The served web folder holds files that must not be public:" >&2
  echo "$leftovers" >&2
  exit 1
fi
for probe in /.env /.git/config /backup.sql /%2eenv; do
  status="$(curl -sS --path-as-is -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HOST_PORT}${probe}")"
  if [[ "$status" != 404 ]]; then
    echo "${probe} answered ${status}, expected 404" >&2
    exit 1
  fi
done

echo "==> Verifying sample entries CSV is present in the image"
docker exec "$CONTAINER_NAME" test -r /app/docs/sample-entries.csv

echo "==> Verifying local HTTPS through Caddy"
TCS_SMOKE_IMAGE="$IMAGE_TAG" bash scripts/https-smoke.sh

echo "==> Verifying update and rollback"
bash scripts/tcs-smoke.sh "$IMAGE_TAG"

echo "Docker smoke test passed."
