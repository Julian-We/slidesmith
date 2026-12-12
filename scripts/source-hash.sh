#!/usr/bin/env bash
# Print a SHA-256 checksum of the files the Docker image is built from (paths + contents).
# The launcher compares it with the image's `org.slidesmith.source-hash` label and rebuilds the
# image when they differ. Tests, docs and the launcher itself are left out on purpose: changing
# them doesn't change the image. If the Dockerfile starts using other files, add them here.
#
# The launcher's native mode copies the same files (`--files`) into its build cache, so what is
# hashed and what is built can't drift apart.
#
# Usage: scripts/source-hash.sh [--files] [repo dir]   (bash 3.2-compatible; macOS and Linux)
#   --files  print the input files (paths relative to the repo, NUL-separated) instead of the hash
set -euo pipefail

list_only=0
if [ "${1:-}" = "--files" ]; then
  list_only=1
  shift
fi
root="${1:-$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$root"

if command -v sha256sum >/dev/null 2>&1; then
  sha() { sha256sum; }
  sha_files() { xargs -0 sha256sum; }
else
  sha() { shasum -a 256; }
  sha_files() { xargs -0 shasum -a 256; }
fi

inputs=()
for path in Dockerfile .dockerignore package.json package-lock.json .npmrc tsconfig.json \
  tsconfig.base.json packages scripts templates; do
  if [ -e "$path" ]; then inputs+=("$path"); fi
done
[ "${#inputs[@]}" -gt 0 ] || {
  echo "source-hash: no build inputs found in $root" >&2
  exit 1
}

files() {
  find "${inputs[@]}" \
    \( -name node_modules -o -name dist -o -name test -o -name .DS_Store \) -prune -o \
    -type f -print |
    LC_ALL=C sort | tr '\n' '\0'
}

if [ "$list_only" -eq 1 ]; then
  files
else
  files | sha_files | sha | cut -d ' ' -f 1
fi
