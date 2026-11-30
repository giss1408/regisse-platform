#!/usr/bin/env bash
# Installs the nightly backup (02:30 server time, UTC on Hetzner) for the admin user. Run with sudo on the server.
#   sudo scripts/install-backup-cron.sh        BACKUP_USER overrides the user, CRON_FILE the file (tests)
set -euo pipefail
INFRA="$(cd "$(dirname "$0")/.." && pwd)"
user="${BACKUP_USER:-${SUDO_USER:-$(id -un)}}"; file="${CRON_FILE:-/etc/cron.d/regisse-backup}"
[ "$user" != root ] || { echo "run it with sudo from the admin account (or set BACKUP_USER): backups do not run as root" >&2; exit 1; }
printf '# nightly backup of every product database (platform/infra/scripts/backup.sh)\n30 2 * * * %s cd %s && ./scripts/backup.sh >> /var/log/regisse-backup.log 2>&1\n' "$user" "$INFRA" > "$file"
chmod 644 "$file"
echo "nightly backup installed for $user: $file (log: /var/log/regisse-backup.log)"
