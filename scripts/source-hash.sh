#!/usr/bin/env bash
# Print a SHA-256 checksum of the files the Docker image is built from (paths + contents).
# The launcher compares it with the image's `org.slidesmith.source-hash` label and rebuilds the
# image when they differ. Tests, docs and the launcher itself are left out on purpose: changing
# them doesn't change the image. If the Dockerfile starts using other files, add them here.
#
# Usage: scripts/source-hash.sh [repo dir]   (bash 3.2-compatible; macOS and Linux)
set -euo pipefail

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

find "${inputs[@]}" \
  \( -name node_modules -o -name dist -o -name test -o -name .DS_Store \) -prune -o \
  -type f -print |
  LC_ALL=C sort | tr '\n' '\0' | sha_files | sha | cut -d ' ' -f 1
