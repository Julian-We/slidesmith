#!/usr/bin/env bash
# Integration test: launcher → container → API → file ownership → clean shutdown on Ctrl+C.
# Needs Docker running. Builds the image if missing (via the launcher).
set -euo pipefail
set -m # job control: the background launcher gets its own process group, like a terminal

repo="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
deck="$work/new deck" # space in the path on purpose
log="$work/launcher.log"
pass=0
fail=0

ok() { echo "  ok   $*"; pass=$((pass + 1)); }
bad() { echo "  FAIL $*"; fail=$((fail + 1)); }

cleanup() {
  if [ -n "${launcher_pid:-}" ] && kill -0 "$launcher_pid" 2>/dev/null; then
    kill -INT -- "-$launcher_pid" 2>/dev/null || true
    wait "$launcher_pid" 2>/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

echo "launcher integration test (deck: $deck)"
"$repo/bin/slidesmith" --yes --no-open "$deck" >"$log" 2>&1 &
launcher_pid=$!

url=""
for _ in $(seq 1 600); do # up to 5 minutes (first run builds the image)
  url="$(sed -n 's/.*running at \(http:[^ ]*\) .*/\1/p' "$log" | head -n 1)"
  [ -n "$url" ] && break
  kill -0 "$launcher_pid" 2>/dev/null || break
  sleep 0.5
done
if [ -z "$url" ]; then
  echo "launcher did not start:"
  cat "$log"
  exit 1
fi
ok "launcher started at $url"

if [ -d "$deck" ]; then ok "missing folder was created with --yes"; else bad "deck folder not created"; fi

case "$url" in
  http://127.0.0.1:*) ok "bound to 127.0.0.1 only" ;;
  *) bad "unexpected URL $url" ;;
esac

health="$(curl -fsS "${url}api/health")"
case "$health" in *'"ok":true'*) ok "/api/health: $health" ;; *) bad "/api/health: $health" ;; esac

deck_status="$(curl -fsS "${url}api/deck")"
case "$deck_status" in
  *'"hasIndex":false'*'"writable":true'*) ok "/api/deck: empty, writable" ;;
  *) bad "/api/deck: $deck_status" ;;
esac
case "$deck_status" in
  *"\"hostPath\":\"$(cd "$deck" && pwd -P)\""*) ok "/api/deck reports the host path" ;;
  *) bad "/api/deck hostPath: $deck_status" ;;
esac

if curl -fsS -o /dev/null "${url}"; then ok "editor page served"; else bad "editor page not served"; fi

name="$(docker ps --format '{{.Names}}' --filter 'name=^slidesmith-' | head -n 1)"
docker exec "$name" sh -c 'echo probe > /deck/ownership-probe.txt'
if [ "$(uname -s)" = "Darwin" ]; then
  owner="$(stat -f '%u' "$deck/ownership-probe.txt")"
else
  owner="$(stat -c '%u' "$deck/ownership-probe.txt")"
fi
if [ "$owner" = "$(id -u)" ]; then
  ok "files written in the container are owned by the host user"
else
  bad "file owner uid $owner, expected $(id -u)"
fi

if docker exec "$name" sh -c 'touch /app/x' 2>/dev/null; then
  bad "container root filesystem is writable"
else
  ok "container root filesystem is read-only"
fi

# Ctrl+C equivalent: SIGINT to the launcher's process group.
kill -INT -- "-$launcher_pid"
wait "$launcher_pid" 2>/dev/null || true
launcher_pid=""
sleep 1
if [ -z "$(docker ps -aq --filter "name=^${name}$")" ]; then
  ok "container stopped and removed after Ctrl+C"
else
  bad "container $name still exists"
  docker rm -f "$name" >/dev/null 2>&1 || true
fi

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
