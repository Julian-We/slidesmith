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

if ! command -v docker >/dev/null 2>&1; then
  cat <<EOF

Note: Docker is not installed. slidesmith runs in Docker Desktop (macOS) or Docker Engine (Linux),
or without Docker with Node 24+ (optional: poppler for PDF import). To always run without Docker:
  echo native > "$config_dir/runtime"
EOF
fi

echo
echo "slidesmith builds itself on the first run (the Docker image, or with --native a build in"
echo "your cache folder). Try: slidesmith ~/my-deck"
echo "Help: slidesmith --help, and $repo/README.md (Troubleshooting)"
