#!/usr/bin/env bash
# Checks against a running app behind Caddy with its local CA (SPEC.md 2.5, 6.3; issues #19, #41).
# Used by scripts/https-smoke.sh. Needs a throwaway data directory, demo mode on, and curl with HTTP/2.
#
#   HTTPS_NAME_URL   https address by name, e.g. https://localhost:18443
#   HTTPS_IP_URL     the same server by IP, e.g. https://127.0.0.1:18443
#   HTTPS_CA         Caddy's public root certificate
#   HTTPS_PASSWORD   System Admin password of the throwaway app
#   APP_STOP, APP_START   commands that stop and start the app but leave Caddy running
set -euo pipefail

: "${HTTPS_NAME_URL:?}" "${HTTPS_IP_URL:?}" "${HTTPS_CA:?}" "${HTTPS_PASSWORD:?}" "${APP_STOP:?}" "${APP_START:?}"

WORK="$(mktemp -d)"
STREAM_PID=""
cleanup() {
  [[ -n "$STREAM_PID" ]] && kill "$STREAM_PID" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() {
  echo "HTTPS check failed: $*" >&2
  exit 1
}
request() { curl -sS --cacert "$HTTPS_CA" -b "$WORK/jar" -c "$WORK/jar" --max-time 20 "$@"; }
status() { request -o /dev/null -w '%{http_code}' "$@" 2>/dev/null || true; }
# wait_for <seconds> <command...>: retry until the command succeeds.
wait_for() {
  local deadline=$((SECONDS + $1))
  shift
  until "$@"; do
    ((SECONDS < deadline)) || return 1
    sleep 0.3
  done
}
field() { python3 -c 'import json,sys; print(json.load(sys.stdin)[sys.argv[1]])' "$1"; }
healthy() { [[ "$(status "$1/api/v1/health")" == 200 ]]; }

echo "==> HTTPS by name and by IP, trusting only Caddy's root certificate"
wait_for 60 healthy "$HTTPS_NAME_URL" || fail "no answer by name"
# No server name is sent for an IP address; this is how a phone without mDNS connects.
wait_for 10 healthy "$HTTPS_IP_URL" || fail "no answer by IP"

echo "==> Session cookie over HTTPS"
request -D "$WORK/headers" -o /dev/null -H 'Content-Type: application/json' \
  -d "{\"password\":\"$HTTPS_PASSWORD\"}" "$HTTPS_NAME_URL/api/v1/admin/login"
grep -i '^set-cookie:.*; *secure' "$WORK/headers" | grep -qi 'httponly' || fail "session cookie is not Secure and HttpOnly"
[[ "$(status "$HTTPS_NAME_URL/api/v1/auth/me")" == 200 ]] || fail "session cookie was not accepted"

read -r start end < <(python3 -c 'from datetime import date, timedelta as d; t = date.today(); print(t + d(30), t + d(31))')
meeting="$(request -H 'Content-Type: application/json' -H 'Idempotency-Key: https-meeting' \
  -d "{\"name\":\"HTTPS Smoke\",\"startDate\":\"$start\",\"endDate\":\"$end\",\"venue\":\"Synthetic Velodrome\",\"trackLengthM\":250,\"level\":\"national\"}" \
  "$HTTPS_NAME_URL/api/v1/meetings" | field id)"
request -o /dev/null -H 'Content-Type: application/json' -d '{"role":"race_secretary"}' \
  "$HTTPS_NAME_URL/api/v1/admin/demo/switch-role"
events="$HTTPS_NAME_URL/api/v1/live/$meeting/events"

echo "==> Live stream through Caddy arrives unbuffered"
curl -sN --cacert "$HTTPS_CA" -b "$WORK/jar" --max-time 120 "$events" >"$WORK/stream" &
STREAM_PID=$!
wait_for 10 grep -q '^retry:' "$WORK/stream" || fail "stream did not open"
created="$(status -H 'Content-Type: application/json' -H 'Idempotency-Key: https-race' \
  -d '{"eventNo":1,"discipline":"scratch","raceGroup":"Elite Men","categories":["elite-men"],"distanceValue":10,"distanceUnit":"km"}' \
  "$HTTPS_NAME_URL/api/v1/meetings/$meeting/races")"
[[ "$created" == 201 ]] || fail "could not create a race ($created)"
wait_for 5 grep -q '^event: race.updated' "$WORK/stream" || fail "event did not arrive within 5 s"
last_id="$(sed -n 's/^id: //p' "$WORK/stream" | tail -n 1)"
[[ -n "$last_id" ]] || fail "event had no id"

echo "==> Eight tabs share one HTTP/2 connection (SPEC.md 6.3 rule 6)"
tabs=()
for n in 1 2 3 4 5 6 7 8; do tabs+=(-o "$WORK/tab-$n" "$events"); done
curl -sN --cacert "$HTTPS_CA" -b "$WORK/jar" --http2 --parallel --max-time 3 \
  -w '%{http_version} %{num_connects}\n' "${tabs[@]}" >"$WORK/tabs" || true
[[ "$(grep -c '^2 ' "$WORK/tabs")" == 8 ]] || fail "streams did not use HTTP/2: $(cat "$WORK/tabs")"
[[ "$(awk '{ n += $2 } END { print n }' "$WORK/tabs")" == 1 ]] || fail "streams did not share one connection"
[[ "$(grep -l '^retry:' "$WORK"/tab-* | wc -l)" == 8 ]] || fail "not every tab got its stream"

echo "==> App restart behind Caddy: 502, then resync (SPEC.md 6.3 rules 1 and 3)"
bash -c "$APP_STOP" >/dev/null
stream_ended() { ! kill -0 "$STREAM_PID" 2>/dev/null; }
wait_for 20 stream_ended || fail "the open stream did not end when the app stopped"
STREAM_PID=""
down="$(status "$events")"
[[ "$down" == 502 ]] || fail "expected 502 while the app is down, got $down"
bash -c "$APP_START" >/dev/null
wait_for 60 healthy "$HTTPS_NAME_URL" || fail "app did not come back"
# The id from before the restart means nothing to the new process: it must ask for a snapshot.
request -N --max-time 3 -H "Last-Event-ID: $last_id" "$events" >"$WORK/after" 2>/dev/null || true
grep -q '^event: resync' "$WORK/after" || fail "no resync for an id from before the restart"
new_id="$(request "$HTTPS_NAME_URL/api/v1/live/$meeting/snapshot" | field lastEventId)"
[[ "${new_id%-*}" != "${last_id%-*}" ]] || fail "the event id prefix did not change"
request -N --max-time 2 "$events?after=$new_id" >"$WORK/resumed" 2>/dev/null || true
grep -q '^retry:' "$WORK/resumed" || fail "the stream did not resume from the snapshot"
! grep -q '^event: resync' "$WORK/resumed" || fail "the snapshot id should not need a resync"

echo "HTTPS checks passed."
