#!/usr/bin/env bash
# Run the production image behind the real Caddy sidecar config and check it (issues #19, #41).
# Uses its own container, network and volume names, so it never touches `tcs-data` or a running
# race laptop. Expects the image to be built already (scripts/docker-smoke.sh does that).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE_TAG="${TCS_SMOKE_IMAGE:-track-cycling-system:ci-smoke}"
PREFIX="tcs-https-smoke"
PORT="${TCS_SMOKE_HTTPS_PORT:-18443}"
# Throwaway, for a container that lives for seconds on 127.0.0.1.
PASSWORD="https-smoke-$RANDOM$RANDOM"
CA="$(mktemp)"

cleanup() {
  docker rm -f "$PREFIX-app" "$PREFIX-caddy" >/dev/null 2>&1 || true
  docker volume rm -f "$PREFIX-data" "$PREFIX-caddy" >/dev/null 2>&1 || true
  docker network rm "$PREFIX" >/dev/null 2>&1 || true
}
trap 'cleanup; rm -f "$CA"' EXIT
cleanup

echo "==> Checking the compose file with the https profile"
docker compose -f "$ROOT/compose.yaml" --profile https config -q
caddy_image="$(docker compose -f "$ROOT/compose.yaml" --profile https config --images | grep caddy)"

docker network create "$PREFIX" >/dev/null
docker run -d --name "$PREFIX-app" --network "$PREFIX" --network-alias tcs \
  -e TCS_MODE=local -e TCS_DEMO_MODE=true -e "TCS_ADMIN_PASSWORD=$PASSWORD" \
  -e "TCS_PUBLIC_URL=https://localhost:$PORT" \
  -v "$PREFIX-data:/data" "$IMAGE_TAG" >/dev/null
docker run -d --name "$PREFIX-caddy" --network "$PREFIX" \
  -p "127.0.0.1:$PORT:443" \
  -e "TCS_HTTPS_HOSTS=localhost, 127.0.0.1" -e TCS_HTTPS_IP=127.0.0.1 \
  -v "$ROOT/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$PREFIX-caddy:/data" \
  "$caddy_image" >/dev/null

deadline=$((SECONDS + 30))
until docker exec "$PREFIX-caddy" cat /data/caddy/pki/authorities/local/root.crt >"$CA" 2>/dev/null; do
  if ((SECONDS >= deadline)); then
    docker logs "$PREFIX-caddy" >&2 || true
    exit 1
  fi
  sleep 0.5
done

if ! HTTPS_NAME_URL="https://localhost:$PORT" HTTPS_IP_URL="https://127.0.0.1:$PORT" \
  HTTPS_CA="$CA" HTTPS_PASSWORD="$PASSWORD" \
  APP_STOP="docker stop $PREFIX-app" APP_START="docker start $PREFIX-app" \
  bash "$ROOT/scripts/https-checks.sh"; then
  docker logs --tail 40 "$PREFIX-app" >&2 || true
  docker logs --tail 40 "$PREFIX-caddy" >&2 || true
  exit 1
fi
