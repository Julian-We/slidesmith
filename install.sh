#!/usr/bin/env bash
# Install the slidesmith launcher: symlink bin/slidesmith into ~/.local/bin (or $1).
set -euo pipefail

repo="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
target_dir="${1:-$HOME/.local/bin}"
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/slidesmith"

mkdir -p "$target_dir" "$config_dir/templates"
chmod 700 "$config_dir"
chmod +x "$repo/bin/slidesmith"
ln -sf "$repo/bin/slidesmith" "$target_dir/slidesmith"
echo "Installed: $target_dir/slidesmith -> $repo/bin/slidesmith"

case ":$PATH:" in
  *":$target_dir:"*) ;;
  *) echo "Note: $target_dir is not on your PATH. Add it, e.g.: export PATH=\"$target_dir:\$PATH\"" ;;
esac

if [ ! -f "$config_dir/token" ]; then
  cat <<EOF

Optional, for AI features: create a Claude subscription token and store it:
  claude setup-token
  (umask 077; printf '%s' '<token>' > "$config_dir/token")
EOF
fi

node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$node_major" -lt 24 ] 2>/dev/null; then
  cat <<EOF

Note: slidesmith runs with Node 24 or newer, which is not installed here
(macOS: brew install node). Or run it in Docker (Docker Desktop / Docker Engine): use
slidesmith --docker, or always: echo docker > "$config_dir/runtime"
EOF
fi
if ! command -v pdftocairo >/dev/null 2>&1; then
  echo
  echo "Optional, for PDF import: poppler (macOS: brew install poppler; Linux: poppler-utils)."
fi

echo
echo "The first run builds slidesmith into your cache folder (a minute or two)."
echo "Try: slidesmith ~/my-deck"
echo "Help: slidesmith --help, and $repo/README.md (Troubleshooting)"
