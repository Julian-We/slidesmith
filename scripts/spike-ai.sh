#!/usr/bin/env bash
# Opt-in check of the Agent SDK inside the container (one call against your subscription).
# Usage: npm run spike:ai   (needs the image: npm run docker:build)
set -euo pipefail

repo="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$repo/package.json" | head -n 1)"
token_file="${XDG_CONFIG_HOME:-$HOME/.config}/slidesmith/token"

if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
  [ -f "$token_file" ] || {
    echo "No token: set CLAUDE_CODE_OAUTH_TOKEN or create $token_file (claude setup-token)." >&2
    exit 2
  }
  CLAUDE_CODE_OAUTH_TOKEN="$(tr -d '[:space:]' <"$token_file")"
  export CLAUDE_CODE_OAUTH_TOKEN
fi

echo "This makes about 5 short Claude calls that count against your subscription limits." >&2
user_args=()
if [ "$(uname -s)" = "Linux" ]; then user_args=(--user "$(id -u):$(id -g)"); fi

docker run --rm \
  --read-only --tmpfs "/tmp:rw,mode=1777" \
  --cap-drop ALL --security-opt no-new-privileges \
  --env CLAUDE_CODE_OAUTH_TOKEN \
  ${user_args[@]+"${user_args[@]}"} \
  "slidesmith:$version" node packages/server/dist/spike-ai.js
