#!/usr/bin/env bash
# Puts one commit's images in service on this server, and goes back if the new version does not become healthy.
#   deploy.sh <auth|scolaris|eventafrik|supermarket|fidelia|flariane|gombos> <commit>   pull, back up the databases, check out, start, wait until healthy
#   deploy.sh <product> <commit> --rollback         the same without database migrations (an older image cannot migrate a newer database)
#   deploy.sh <product> --previous                  back to the version that ran before this one
# State (what runs, what ran before, the variables in force) is kept in /srv/regisse/state. The variables are also written to <product dir>/.env,
# so a manual `docker compose` there uses the deployed images. For auth only that commit's compose file is taken (auth/compose.deployed.yaml):
# the platform checkout, with its scripts and proxy files, stays where it is. DEPLOY_WAIT: seconds to wait for health (180).
# Test overrides: ROOT_DIR, STATE_DIR, BACKUP_CMD.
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
    eventafrik) repo="$root/eventAfrik"; dir="$repo"; names=(EVENTAFRIK_IMAGE=eventafrik-backend EVENTAFRIK_SITE_IMAGE=eventafrik-site) ;;
    supermarket) repo="$root/supermarket-app"; dir="$repo"; names=(SUPERMARKET_IMAGE=supermarket-backend SUPERMARKET_SITE_IMAGE=supermarket-site) ;;
    fidelia) repo="$root/fidelia/fidelia-BE"; dir="$repo/backend-api"; names=(FIDELIA_IMAGE=fidelia-backend) ;;   # web and worker share the image
    flariane) repo="$root/flariane"; dir="$repo"; names=(FLARIANE_IMAGE=flariane-backend) ;;   # web and worker share the image
    gombos) repo="$root/gombos"; dir="$repo"; names=(GOMBOS_IMAGE=gombos-backend) ;;   # web, worker and beat share the image
    *) echo "usage: $0 <auth|scolaris|eventafrik|supermarket|fidelia|flariane|gombos> <commit> [--rollback] | <auth|scolaris|eventafrik|supermarket|fidelia|flariane|gombos> --previous" >&2; return 2 ;;
  esac
  if [ "$want" = "--previous" ]; then
    want="$(cat "$state/$product.previous" 2>/dev/null || true)"; migrate=0
    [ -n "$want" ] || { echo "no earlier version of $product is recorded" >&2; return 1; }
  fi
  [ -n "$want" ] || { echo "which commit? usage: $0 $product <commit>" >&2; return 2; }

  local marker="# written by deploy.sh"
  if [ -e "$dir/.env" ] && [ "$(head -n 1 "$dir/.env")" != "$marker" ]; then
    echo "$dir/.env was not written by deploy.sh: move it away first; nothing was changed" >&2; return 1
  fi

  # settings that are not secrets and that the product's compose file takes from the shell: without them a server would keep the local addresses
  local settings=()
  if [ "$product" = eventafrik ]; then
    local domain scheme
    domain="$(sed -n 's/^DOMAIN=//p' "$root/platform/infra/.env" 2>/dev/null | tail -1)"
    scheme="$(sed -n 's/^SITE_SCHEME=//p' "$root/platform/infra/.env" 2>/dev/null | tail -1)"; scheme="${scheme:-https://}"
    [ -n "$domain" ] || { echo "DOMAIN is not set in platform/infra/.env: the site would not know its address; nothing was changed" >&2; return 1; }
    settings=("SITE_URL=${scheme}eventafrik.$domain" "SITE_ORIGINS=eventafrik.$domain" "WEB_HTTPS=$([ "$scheme" = https:// ] && echo 1 || echo 0)" SANDBOX_UI=0)
  fi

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
    local file=compose.platform.yaml
    if [ "$product" = auth ]; then
      file=compose.deployed.yaml
      git -C "$repo" show "$1:auth/compose.platform.yaml" > "$dir/$file" || return 1
    else
      git -C "$repo" checkout --quiet --detach "$1" || return 1
    fi
    (cd "$dir" && env "${vars[@]}" ${settings[@]+"${settings[@]}"} RUN_MIGRATIONS="$2" docker compose -f "$file" up -d --no-build --wait --wait-timeout "${DEPLOY_WAIT:-180}")
  }
  record() { # commit migrate
    local p
    { echo "$marker"; for p in "${names[@]}"; do echo "${p%%=*}=$registry/${p#*=}:$1"; done; for p in ${settings[@]+"${settings[@]}"}; do echo "$p"; done; echo "RUN_MIGRATIONS=$2"; } > "$state/$product.env"
    cp "$state/$product.env" "$dir/.env"
    echo "$1" > "$state/$product.current"
  }

  mkdir -p "$state"
  if start "$sha" "$migrate"; then
    if [ -n "$current" ] && [ "$current" != "$sha" ]; then echo "$current" > "$state/$product.previous"; fi
    record "$sha" "$migrate"
    echo "$product now runs ${sha:0:12}"
    return 0
  fi

  echo "$product ${sha:0:12} did not become healthy. Its log: cd $dir && docker compose -f $([ "$product" = auth ] && echo compose.deployed.yaml || echo compose.platform.yaml) logs --tail=100" >&2
  if [ -z "$current" ]; then
    [ "$product" = auth ] || git -C "$repo" checkout --quiet --detach "$before"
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
