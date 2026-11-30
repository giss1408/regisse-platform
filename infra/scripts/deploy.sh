#!/usr/bin/env bash
# Puts one commit's images in service on this server, and goes back if the new version does not become healthy.
#   deploy.sh <auth|scolaris> <commit>              pull, back up the databases, check out, start, wait until healthy
#   deploy.sh <auth|scolaris> <commit> --rollback   the same without database migrations (an older image cannot migrate a newer database)
#   deploy.sh <auth|scolaris> --previous            back to the version that ran before this one
# State (what runs, what ran before, the variables in force) is kept in /srv/regisse/state. Test overrides: ROOT_DIR, STATE_DIR, BACKUP_CMD.
set -euo pipefail

# Everything is inside main(): the checkout below may rewrite this very file while it runs.
main() {
  local root="${ROOT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)}" state="${STATE_DIR:-/srv/regisse/state}"
  local backup="${BACKUP_CMD:-$root/platform/infra/scripts/backup.sh}" registry="ghcr.io/giss1408"
  local product="${1:-}" want="${2:-}" migrate=1 repo dir names=()
  [ "${3:-}" = "--rollback" ] && migrate=0
  case "$product" in
    auth) repo="$root/platform"; dir="$repo/auth"; names=(AUTH_IMAGE=auth-backend) ;;
    scolaris) repo="$root/scolaris"; dir="$repo"; names=(SCOLARIS_IMAGE=scolaris-backend SCOLARIS_SITE_IMAGE=scolaris-site) ;;
    *) echo "usage: $0 <auth|scolaris> <commit> [--rollback] | <auth|scolaris> --previous" >&2; return 2 ;;
  esac
  if [ "$want" = "--previous" ]; then
    want="$(cat "$state/$product.previous" 2>/dev/null || true)"; migrate=0
    [ -n "$want" ] || { echo "no earlier version of $product is recorded" >&2; return 1; }
  fi
  [ -n "$want" ] || { echo "which commit? usage: $0 $product <commit>" >&2; return 2; }

  local sha
  sha="$(git -C "$repo" rev-parse --verify --quiet "$want^{commit}" || { git -C "$repo" fetch --quiet origin >/dev/null 2>&1; git -C "$repo" rev-parse --verify --quiet "$want^{commit}"; })" \
    || { echo "$want is not a commit of $repo" >&2; return 1; }

  local pair
  for pair in "${names[@]}"; do
    docker pull "$registry/${pair#*=}:$sha" || { echo "no image ${pair#*=}:$sha (did CI finish on that commit?); nothing was changed" >&2; return 1; }
  done
  "$backup" || { echo "the backup failed; nothing was changed" >&2; return 1; }

  local before current
  before="$(git -C "$repo" rev-parse HEAD)"; current="$(cat "$state/$product.current" 2>/dev/null || true)"

  start() { # commit migrate
    local vars=() p
    for p in "${names[@]}"; do vars+=("${p%%=*}=$registry/${p#*=}:$1"); done
    git -C "$repo" checkout --quiet --detach "$1" && (cd "$dir" && env "${vars[@]}" RUN_MIGRATIONS="$2" docker compose -f compose.platform.yaml up -d --no-build --wait)
  }
  record() { # commit migrate
    local p
    { for p in "${names[@]}"; do echo "${p%%=*}=$registry/${p#*=}:$1"; done; echo "RUN_MIGRATIONS=$2"; } > "$state/$product.env"
    echo "$1" > "$state/$product.current"
  }

  mkdir -p "$state"
  if start "$sha" "$migrate"; then
    if [ -n "$current" ] && [ "$current" != "$sha" ]; then echo "$current" > "$state/$product.previous"; fi
    record "$sha" "$migrate"
    echo "$product now runs ${sha:0:12}"
    return 0
  fi

  echo "$product ${sha:0:12} did not become healthy. Its log: docker compose -f $dir/compose.platform.yaml logs --tail=100" >&2
  if [ -z "$current" ]; then
    git -C "$repo" checkout --quiet --detach "$before"
    echo "this was the first deploy: there is nothing to return to" >&2
    return 1
  fi
  if start "$current" 0; then
    record "$current" 0
    echo "back on ${current:0:12}" >&2
  else
    echo "the previous version ${current:0:12} did not start either: look at the logs; the backup taken just now is in infra/backups" >&2
  fi
  return 1
}

main "$@"; exit
