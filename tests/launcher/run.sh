#!/usr/bin/env bash
# Integration test: launcher → container → API → file ownership → clean shutdown on Ctrl+C.
# Needs Docker running. Builds the image if missing (via the launcher).
set -euo pipefail
set -m # job control: the background launcher gets its own process group, like a terminal

repo="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
deck="$work/new deck" # space in the path on purpose
log="$work/launcher.log"
config="$work/config" # own XDG_CONFIG_HOME: never touches the real ~/.config/slidesmith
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

# ---- source checksum (decides when the launcher rebuilds the image) ----
src="$work/src"
mkdir -p "$src/packages/app/src" "$src/packages/app/test" "$src/packages/app/node_modules"
echo 'FROM scratch' >"$src/Dockerfile"
echo '{}' >"$src/package.json"
echo 'a' >"$src/packages/app/src/a.ts"
echo 't' >"$src/packages/app/test/a.test.ts"
echo 'm' >"$src/packages/app/node_modules/m.js"
echo 'r' >"$src/README.md"
hash0="$("$repo/scripts/source-hash.sh" "$src")"
echo 't2' >"$src/packages/app/test/a.test.ts"
echo 'm2' >"$src/packages/app/node_modules/m.js"
echo 'r2' >"$src/README.md"
if [ "$("$repo/scripts/source-hash.sh" "$src")" = "$hash0" ]; then
  ok "checksum ignores tests, node_modules and docs"
else
  bad "checksum changed for a test/doc/node_modules edit"
fi
echo 'a2' >"$src/packages/app/src/a.ts"
hash1="$("$repo/scripts/source-hash.sh" "$src")"
mv "$src/packages/app/src/a.ts" "$src/packages/app/src/b.ts"
hash2="$("$repo/scripts/source-hash.sh" "$src")"
if [ "$hash1" != "$hash0" ] && [ "$hash2" != "$hash1" ]; then
  ok "checksum changes when a source file is edited or renamed"
else
  bad "checksum did not change for a source edit/rename"
fi

version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$repo/package.json" | head -n 1)"
if [ "$("$repo/bin/slidesmith" --version)" = "slidesmith $version" ]; then
  ok "--version prints slidesmith $version"
else
  bad "--version: $("$repo/bin/slidesmith" --version)"
fi

# A fake token (never used: the test makes no AI request) to check that it is never logged.
fake_token="sk-ant-oat01-launcher-test-not-a-real-token"
mkdir -p "$config/slidesmith"
(
  umask 077
  printf '%s\n' "$fake_token" >"$config/slidesmith/token"
)

XDG_CONFIG_HOME="$config" "$repo/bin/slidesmith" --yes --no-open "$deck" >"$log" 2>&1 &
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

label="$(docker image inspect --format '{{ index .Config.Labels "org.slidesmith.source-hash" }}' "slidesmith:$version")"
if [ "$label" = "$("$repo/scripts/source-hash.sh")" ]; then
  ok "image is labelled with the current source checksum (next start won't rebuild)"
else
  bad "image label '$label' does not match the source checksum"
fi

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

# The token file reaches the container (no AI call is ever made by this test).
ai_status=$(curl -fsS "${url}api/ai/status" || true)
case "$ai_status" in
  *'"available":true'*) ok "AI status: available with the token file" ;;
  *) bad "AI status: $ai_status" ;;
esac

# Create a deck and save an edit through the API, as the editor does.
json_field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[process.argv[1]]))' "$1"; }
created="$(curl -fsS -X POST -H 'content-type: application/json' -d '{"title":"Launcher test"}' "${url}api/deck/create")"
version="$(printf '%s' "$created" | json_field version)"
if grep -q '<h1>Launcher test</h1>' "$deck/index.html" && [ -f "$deck/lib/reveal/reveal.js" ]; then
  ok "deck created: index.html and lib/ on disk"
else
  bad "deck not created: $created"
fi
edited="$(printf '%s' "$created" | json_field html | sed 's#<h1>Launcher test</h1>#<h1>Edited</h1>#')"
body="$(EDITED="$edited" VERSION="$version" node -e 'console.log(JSON.stringify({html: process.env.EDITED, baseVersion: process.env.VERSION}))')"
if curl -fsS -o /dev/null -X PUT -H 'content-type: application/json' -d "$body" "${url}api/deck/source" &&
  grep -q '<h1>Edited</h1>' "$deck/index.html"; then
  ok "saved edit is on disk"
else
  bad "saved edit not on disk"
fi
if curl -fsS -o /dev/null -X PUT -H 'content-type: application/json' -d "$body" "${url}api/deck/source" 2>/dev/null; then
  bad "stale save was accepted"
else
  ok "stale save rejected (conflict)"
fi
if curl -fsS -o /dev/null -H 'Host: evil.example' "${url}api/health" 2>/dev/null; then
  bad "foreign Host header accepted"
else
  ok "foreign Host header rejected"
fi

# This test's container: the one publishing our port (other slidesmith containers may be running).
port="$(echo "$url" | sed -n 's|.*:\([0-9][0-9]*\)/.*|\1|p')"
name="$(docker ps --format '{{.Names}} {{.Ports}}' | awk -v p=":$port->" 'index($0, p) { print $1; exit }')"
if [ -z "$name" ]; then
  echo "no container publishes port $port"
  exit 1
fi

# "Save as template" writes into the mounted config folder.
tpl='{"name":"Launcher probe","html":"<section data-template-name=\"Launcher probe\"><h2>Hi</h2></section>"}'
if curl -fsS -o /dev/null -X POST -H 'content-type: application/json' -d "$tpl" "${url}api/templates" &&
  [ -f "$config/slidesmith/templates/Launcher probe.html" ]; then
  ok "templates are saved into the host config folder"
else
  bad "template was not written to $config/slidesmith/templates"
fi
if curl -fsS "${url}api/templates" | grep -q 'Launcher probe'; then
  ok "saved template is listed"
else
  bad "saved template is not listed"
fi
# PDF import: poppler in the image converts a page to SVG inside the deck folder.
pdf_file="$work/figure.pdf"
node -e "import('$repo/tests/fixtures/make-files.ts').then((m) => process.stdout.write(m.makePdf(2)))" >"$pdf_file"
curl -fsS -o /dev/null -X POST -H 'content-type: application/octet-stream' \
  -H 'x-slidesmith-filename: figure.pdf' --data-binary "@$pdf_file" "${url}api/assets" || true
converted="$(curl -fsS -X POST -H 'content-type: application/json' \
  -d '{"path":"assets/figure.pdf","page":2}' "${url}api/assets/pdf-to-svg" 2>&1 || true)"
if [ -f "$deck/assets/figure-p2.svg" ] && grep -q '<svg' "$deck/assets/figure-p2.svg"; then
  ok "PDF page converted to SVG in the container"
else
  bad "PDF conversion failed: $converted"
fi
if docker exec "$name" sh -c 'touch /config/x' 2>/dev/null; then
  bad "container can write to /config outside templates/"
else
  ok "container can't write to /config outside templates/"
fi
docker exec "$name" sh -c 'echo probe > /deck/ownership-probe.txt'
owner_of() { if [ "$(uname -s)" = "Darwin" ]; then stat -f '%u' "$1"; else stat -c '%u' "$1"; fi; }
wrong=""
for f in "$deck/ownership-probe.txt" "$deck/index.html" "$deck/lib/reveal/reveal.js" \
  "$deck/theme/custom.css" "$deck/assets" "$config/slidesmith/templates/Launcher probe.html"; do
  [ "$(owner_of "$f")" = "$(id -u)" ] || wrong="$wrong $f"
done
if [ -z "$wrong" ]; then
  ok "files written in the container are owned by the host user"
else
  bad "files not owned by uid $(id -u):$wrong"
fi

if docker exec "$name" sh -c 'touch /app/x' 2>/dev/null; then
  bad "container root filesystem is writable"
else
  ok "container root filesystem is read-only"
fi

# The terminal shows readable lines (saves, uploads), no JSON request logs, and never the token.
sleep 1 # docker logs --follow may lag behind
if grep -q 'saved index.html' "$log" && grep -q 'added assets/figure.pdf' "$log"; then
  ok "terminal log has readable save/upload lines"
else
  bad "terminal log lacks save/upload lines: $(tail -n 5 "$log")"
fi
if grep -qE '"reqId"|incoming request|request completed' "$log"; then
  bad "terminal log has per-request lines"
else
  ok "no per-request lines in the terminal log"
fi
if grep -qF "$fake_token" "$log" || docker logs "$name" 2>&1 | grep -qF "$fake_token" ||
  docker inspect --format '{{ .Args }} {{ .Path }}' "$name" | grep -qF "$fake_token"; then
  bad "the token appears in the logs or the container command line"
else
  ok "the token is not in the logs or the container command line"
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
