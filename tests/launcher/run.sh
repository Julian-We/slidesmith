#!/usr/bin/env bash
# Integration test: launcher → server (native mode, the default, then Docker) → API → file
# ownership → clean shutdown on Ctrl+C. The native part needs Node 24+ and npm; the Docker part
# needs Docker running (skipped otherwise, except under CI) and builds the image if missing (via
# the launcher).
set -euo pipefail
set -m # job control: the background launcher gets its own process group, like a terminal

repo="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
config="$work/config" # own XDG_CONFIG_HOME: never touches the real ~/.config/slidesmith
cache="$work/cache dir" # own native build cache (space in the path on purpose)
tmp="$work/tmp"         # the launcher's TMPDIR, so its temporary HOME can be found
mkdir -p "$tmp"
pass=0
fail=0
launcher_pid=""
launchers=()

ok() { echo "  ok   $*"; pass=$((pass + 1)); }
bad() { echo "  FAIL $*"; fail=$((fail + 1)); }

stop_launcher() { # pid: Ctrl+C equivalent, SIGINT to the launcher's process group
  if [ -n "$1" ] && kill -0 "$1" 2>/dev/null; then
    kill -INT -- "-$1" 2>/dev/null || true
    wait "$1" 2>/dev/null || true
  fi
}
cleanup() {
  local p
  for p in ${launchers[@]+"${launchers[@]}"}; do stop_launcher "$p"; done
  rm -rf "$work"
}
trap cleanup EXIT

# Start the launcher in the background: start_launcher <log> <args…>; sets launcher_pid and url.
start_launcher() {
  local log="$1"
  shift
  XDG_CONFIG_HOME="$config" SLIDESMITH_CACHE_DIR="$cache" TMPDIR="$tmp/" \
    "$@" >"$log" 2>&1 &
  launcher_pid=$!
  launchers+=("$launcher_pid")
  url=""
  for _ in $(seq 1 600); do # up to 5 minutes (a first run builds)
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
}

echo "launcher integration test (work folder: $work)"

# ---- source checksum (decides when the launcher rebuilds) ----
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
listed="$("$repo/scripts/source-hash.sh" --files "$src" | tr '\0' ' ')"
if [ "$listed" = "Dockerfile package.json packages/app/src/b.ts " ]; then
  ok "--files lists exactly the hashed inputs"
else
  bad "--files: $listed"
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

json_field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[process.argv[1]]))' "$1"; }
owner_of() { if [ "$(uname -s)" = "Darwin" ]; then stat -f '%u' "$1"; else stat -c '%u' "$1"; fi; }

# Checks that hold in both modes: common_checks <mode> <deck> <log> (uses $url).
common_checks() {
  local mode="$1" deck="$2" log="$3"
  if [ -d "$deck" ]; then ok "[$mode] missing folder was created with --yes"; else bad "[$mode] deck folder not created"; fi

  case "$url" in
    http://127.0.0.1:*) ok "[$mode] bound to 127.0.0.1 only" ;;
    *) bad "[$mode] unexpected URL $url" ;;
  esac

  local health deck_status
  health="$(curl -fsS "${url}api/health")"
  case "$health" in *'"ok":true'*) ok "[$mode] /api/health: $health" ;; *) bad "[$mode] /api/health: $health" ;; esac

  deck_status="$(curl -fsS "${url}api/deck")"
  case "$deck_status" in
    *'"hasIndex":false'*'"writable":true'*) ok "[$mode] /api/deck: empty, writable" ;;
    *) bad "[$mode] /api/deck: $deck_status" ;;
  esac
  case "$deck_status" in
    *"\"hostPath\":\"$(cd "$deck" && pwd -P)\""*) ok "[$mode] /api/deck reports the host path" ;;
    *) bad "[$mode] /api/deck hostPath: $deck_status" ;;
  esac

  if curl -fsS -o /dev/null "${url}"; then ok "[$mode] editor page served"; else bad "[$mode] editor page not served"; fi

  # The token file reaches the server (no AI call is ever made by this test).
  local ai_status
  ai_status=$(curl -fsS "${url}api/ai/status" || true)
  case "$ai_status" in
    *'"available":true'*) ok "[$mode] AI status: available with the token file" ;;
    *) bad "[$mode] AI status: $ai_status" ;;
  esac

  # Create a deck and save an edit through the API, as the editor does.
  local created deck_version edited body
  created="$(curl -fsS -X POST -H 'content-type: application/json' -d '{"title":"Launcher test"}' "${url}api/deck/create")"
  deck_version="$(printf '%s' "$created" | json_field version)"
  if grep -q '<h1>Launcher test</h1>' "$deck/index.html" && [ -f "$deck/lib/reveal/reveal.js" ]; then
    ok "[$mode] deck created: index.html and lib/ on disk"
  else
    bad "[$mode] deck not created: $created"
  fi
  edited="$(printf '%s' "$created" | json_field html | sed 's#<h1>Launcher test</h1>#<h1>Edited</h1>#')"
  body="$(EDITED="$edited" VERSION="$deck_version" node -e 'console.log(JSON.stringify({html: process.env.EDITED, baseVersion: process.env.VERSION}))')"
  if curl -fsS -o /dev/null -X PUT -H 'content-type: application/json' -d "$body" "${url}api/deck/source" &&
    grep -q '<h1>Edited</h1>' "$deck/index.html"; then
    ok "[$mode] saved edit is on disk"
  else
    bad "[$mode] saved edit not on disk"
  fi
  if curl -fsS -o /dev/null -X PUT -H 'content-type: application/json' -d "$body" "${url}api/deck/source" 2>/dev/null; then
    bad "[$mode] stale save was accepted"
  else
    ok "[$mode] stale save rejected (conflict)"
  fi
  if curl -fsS -o /dev/null -H 'Host: evil.example' "${url}api/health" 2>/dev/null; then
    bad "[$mode] foreign Host header accepted"
  else
    ok "[$mode] foreign Host header rejected"
  fi

  # "Save as template" writes into the config folder.
  local probe="Launcher probe $mode"
  local tpl="{\"name\":\"$probe\",\"html\":\"<section data-template-name=\\\"$probe\\\"><h2>Hi</h2></section>\"}"
  if curl -fsS -o /dev/null -X POST -H 'content-type: application/json' -d "$tpl" "${url}api/templates" &&
    [ -f "$config/slidesmith/templates/$probe.html" ]; then
    ok "[$mode] templates are saved into the host config folder"
  else
    bad "[$mode] template was not written to $config/slidesmith/templates"
  fi
  if curl -fsS "${url}api/templates" | grep -q "$probe"; then
    ok "[$mode] saved template is listed"
  else
    bad "[$mode] saved template is not listed"
  fi

  # PDF import: poppler converts a page to SVG inside the deck folder (always in the image;
  # natively only when poppler is installed).
  if [ "$mode" = docker ] || command -v pdftocairo >/dev/null 2>&1; then
    local pdf_file="$work/figure.pdf" converted
    node -e "import('$repo/tests/fixtures/make-files.ts').then((m) => process.stdout.write(m.makePdf(2)))" >"$pdf_file"
    curl -fsS -o /dev/null -X POST -H 'content-type: application/octet-stream' \
      -H 'x-slidesmith-filename: figure.pdf' --data-binary "@$pdf_file" "${url}api/assets" || true
    converted="$(curl -fsS -X POST -H 'content-type: application/json' \
      -d '{"path":"assets/figure.pdf","page":2}' "${url}api/assets/pdf-to-svg" 2>&1 || true)"
    if [ -f "$deck/assets/figure-p2.svg" ] && grep -q '<svg' "$deck/assets/figure-p2.svg"; then
      ok "[$mode] PDF page converted to SVG"
    else
      bad "[$mode] PDF conversion failed: $converted"
    fi
  else
    echo "  skip [$mode] PDF conversion (poppler is not installed)"
  fi

  local wrong="" f
  for f in "$deck/index.html" "$deck/lib/reveal/reveal.js" "$deck/theme/custom.css" "$deck/assets" \
    "$config/slidesmith/templates/$probe.html"; do
    [ "$(owner_of "$f")" = "$(id -u)" ] || wrong="$wrong $f"
  done
  if [ -z "$wrong" ]; then
    ok "[$mode] files written by the server are owned by the host user"
  else
    bad "[$mode] files not owned by uid $(id -u):$wrong"
  fi

  # The terminal shows readable lines (saves), no JSON request logs, and never the token.
  sleep 1 # docker logs --follow may lag behind
  if grep -q 'saved index.html' "$log"; then
    ok "[$mode] terminal log has readable save lines"
  else
    bad "[$mode] terminal log lacks save lines: $(tail -n 5 "$log")"
  fi
  if grep -qE '"reqId"|incoming request|request completed' "$log"; then
    bad "[$mode] terminal log has per-request lines"
  else
    ok "[$mode] no per-request lines in the terminal log"
  fi
  if grep -qF "$fake_token" "$log"; then
    bad "[$mode] the token appears in the terminal log"
  else
    ok "[$mode] the token is not in the terminal log"
  fi
}

# =============================================================================================
# Native mode
# =============================================================================================
echo "native mode"
# A copy of the repo (build inputs + launcher), so the test can change "sources".
copy="$work/slidesmith"
mkdir -p "$copy"
(cd "$repo" && { scripts/source-hash.sh --files .; printf 'bin/slidesmith\0'; } |
  COPYFILE_DISABLE=1 tar -cf - --null -T -) | (cd "$copy" && tar -xf -)
launcher="$copy/bin/slidesmith"
builds() { find "$cache/builds" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' '; }

echo bogus >"$config/slidesmith/runtime"
if out="$(XDG_CONFIG_HOME="$config" "$launcher" --no-open "$work/never" 2>&1)"; then
  bad "an unknown runtime in the config was accepted"
else
  case "$out" in
    *'says "bogus"'*) ok "an unknown runtime in the config is refused" ;;
    *) bad "unknown runtime: $out" ;;
  esac
fi
rm "$config/slidesmith/runtime" # no runtime file: the default

deck="$work/native deck"
log="$work/native.log"
start_launcher "$log" "$launcher" --yes --no-open "$deck"
native_pid="$launcher_pid"
if grep -q 'without Docker' "$log"; then ok "runs without Docker by default"; else bad "not native: $(tail -n 3 "$log")"; fi
if grep -q 'building slidesmith' "$log"; then ok "first run builds into the cache"; else bad "first run did not build"; fi

common_checks native "$deck" "$log"

state="$(find "$cache/run" -type f | head -n 1)"
server_pid=""
if [ -n "$state" ]; then read -r server_pid _ _ <"$state" || true; fi
if [ -n "$server_pid" ] && kill -0 "$server_pid" 2>/dev/null; then
  ok "state file names the running server"
else
  bad "no state file with a running server in $cache/run"
fi
run_tmp="$(find "$tmp" -mindepth 1 -maxdepth 1 -name 'slidesmith.*' | head -n 1)"
if [ -n "$run_tmp" ] && [ -d "$run_tmp/home" ]; then
  ok "the server has a temporary HOME"
else
  bad "no temporary HOME in $tmp"
fi
# shellcheck disable=SC2009 # pgrep can't print full command lines on both macOS and Linux
if ps -A -o args | grep -v grep | grep -qF "$fake_token"; then
  bad "the token appears in a command line"
else
  ok "the token is not in any command line"
fi
if out="$(XDG_CONFIG_HOME="$config" SLIDESMITH_CACHE_DIR="$cache" "$launcher" --no-open "$deck" 2>&1)"; then
  bad "a second launcher for the same folder started"
else
  case "$out" in
    *"already open at $url"*) ok "a second launcher for the same folder points to the open one" ;;
    *) bad "second launcher: $out" ;;
  esac
fi

stop_launcher "$native_pid"
sleep 0.5
if [ -n "$server_pid" ] && kill -0 "$server_pid" 2>/dev/null; then
  bad "server still running after Ctrl+C"
else
  ok "server stopped after Ctrl+C"
fi
if [ -z "$(find "$cache/run" -type f)" ] && [ ! -e "$run_tmp" ]; then
  ok "state file and temporary HOME removed"
else
  bad "left behind: $(find "$cache/run" -type f) $run_tmp"
fi

# Unchanged sources: no rebuild. Changed sources while that build is in use: a new build, the old
# one kept until nobody uses it.
start_launcher "$work/native2.log" "$launcher" --no-open "$deck"
first_pid="$launcher_pid"
first_url="$url"
if grep -q 'building' "$work/native2.log"; then bad "rebuilt without a source change"; else ok "second start reuses the build"; fi
echo probe >"$copy/scripts/probe.txt"
deck2="$work/native deck 2"
mkdir -p "$deck2"
echo docker >"$config/slidesmith/runtime" # --native must override it
start_launcher "$work/native3.log" "$launcher" --native --no-open "$deck2"
rm "$config/slidesmith/runtime"
if grep -q 'without Docker' "$work/native3.log"; then
  ok "--native overrides the runtime file"
else
  bad "--native did not override 'docker' in the runtime file"
fi
second_pid="$launcher_pid"
if grep -q 'building slidesmith .*the slidesmith sources changed' "$work/native3.log"; then
  ok "a source change rebuilds"
else
  bad "no rebuild after a source change: $(head -n 3 "$work/native3.log")"
fi
if [ "$(builds)" = 2 ] && curl -fsS -o /dev/null "${first_url}api/health"; then
  ok "the build in use is kept while it runs"
else
  bad "builds: $(builds)"
fi
stop_launcher "$first_pid"
stop_launcher "$second_pid"
start_launcher "$work/native4.log" "$launcher" --no-open "$deck2"
stop_launcher "$launcher_pid"
if [ "$(builds)" = 1 ]; then ok "the unused old build is removed on the next start"; else bad "builds: $(builds)"; fi

# Another change with nothing running: the new build takes over the installed packages.
echo probe2 >"$copy/scripts/probe.txt"
start_launcher "$work/native5.log" "$launcher" --no-open "$deck2"
stop_launcher "$launcher_pid"
if grep -q 'reusing the packages of the previous build' "$work/native5.log" && [ "$(builds)" = 1 ]; then
  ok "a rebuild reuses the installed packages"
else
  bad "packages not reused (builds: $(builds)): $(grep slidesmith: "$work/native5.log" | head -n 3)"
fi

# =============================================================================================
# Docker mode (chosen by the runtime file; --docker is the same switch)
# =============================================================================================
if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  if [ -n "${CI:-}" ]; then
    bad "Docker is not available (required under CI)"
  else
    echo "  skip Docker mode (Docker is not running)"
  fi
  echo "$pass passed, $fail failed"
  [ "$fail" -eq 0 ]
  exit
fi

echo "docker mode"
deck="$work/new deck" # space in the path on purpose
log="$work/launcher.log"
echo docker >"$config/slidesmith/runtime"
start_launcher "$log" "$repo/bin/slidesmith" --yes --no-open "$deck"
docker_pid="$launcher_pid"
if grep -q 'without Docker' "$log"; then bad "runtime file 'docker' was ignored"; else ok "runtime file 'docker' runs in Docker"; fi
ok "launcher started at $url"

label="$(docker image inspect --format '{{ index .Config.Labels "org.slidesmith.source-hash" }}' "slidesmith:$version")"
if [ "$label" = "$("$repo/scripts/source-hash.sh")" ]; then
  ok "image is labelled with the current source checksum (next start won't rebuild)"
else
  bad "image label '$label' does not match the source checksum"
fi

# This test's container: the one publishing our port (other slidesmith containers may be running).
port="$(echo "$url" | sed -n 's|.*:\([0-9][0-9]*\)/.*|\1|p')"
name="$(docker ps --format '{{.Names}} {{.Ports}}' | awk -v p=":$port->" 'index($0, p) { print $1; exit }')"
if [ -z "$name" ]; then
  echo "no container publishes port $port"
  exit 1
fi

common_checks docker "$deck" "$log"

if grep -q 'added assets/figure.pdf' "$log"; then
  ok "terminal log has readable upload lines"
else
  bad "terminal log lacks the upload line"
fi
if docker exec "$name" sh -c 'touch /config/x' 2>/dev/null; then
  bad "container can write to /config outside templates/"
else
  ok "container can't write to /config outside templates/"
fi
docker exec "$name" sh -c 'echo probe > /deck/ownership-probe.txt'
if [ "$(owner_of "$deck/ownership-probe.txt")" = "$(id -u)" ]; then
  ok "files written in the container are owned by the host user"
else
  bad "ownership-probe.txt not owned by uid $(id -u)"
fi
if docker exec "$name" sh -c 'touch /app/x' 2>/dev/null; then
  bad "container root filesystem is writable"
else
  ok "container root filesystem is read-only"
fi
if docker logs "$name" 2>&1 | grep -qF "$fake_token" ||
  docker inspect --format '{{ .Args }} {{ .Path }}' "$name" | grep -qF "$fake_token"; then
  bad "the token appears in docker logs or the container command line"
else
  ok "the token is not in docker logs or the container command line"
fi

stop_launcher "$docker_pid"
sleep 1
if [ -z "$(docker ps -aq --filter "name=^${name}$")" ]; then
  ok "container stopped and removed after Ctrl+C"
else
  bad "container $name still exists"
  docker rm -f "$name" >/dev/null 2>&1 || true
fi

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
