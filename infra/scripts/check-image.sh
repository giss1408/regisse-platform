#!/usr/bin/env bash
# Refuses to publish an image that carries a settings file or a private key where our code lives (/app, /kit, /srv). Prints names only.
# usage: check-image.sh <image>
set -euo pipefail
image="${1:-}"; [ -n "$image" ] || { echo "usage: $0 <image>" >&2; exit 2; }
# a failure to look (no such image, no shell) ends the script here: never a pass
found=$(docker run --rm --network none --user 0 --entrypoint sh "$image" -c '
  for d in /app /kit /srv; do
    [ -d "$d" ] && find "$d" -type f \( -name ".env" -o -name ".env.*" -o -name "*.pem" -o -name "*.key" -o -name "*.jks" -o -name "*.p12" \)
  done; true')
if [ -n "$found" ]; then
  echo "refused: $image contains files that must never be published:" >&2
  printf '%s\n' "$found" | sed 's/^/  /' >&2
  exit 1
fi
echo "$image: no settings files or keys in /app, /kit or /srv"
