#!/usr/bin/env bash
# Prepares a fresh Ubuntu 24.04 server for the platform. Run once as root; safe to run again.
#   ADMIN_USER=<name> ADMIN_SSH_KEY='<your public key line>' server-setup.sh
# DRY_RUN=1 prints each change and makes none. SKIP_SERVICES=1 (containers, tests) does not start services or switch swap on.
# The Hetzner Cloud Firewall (22 from your address, 80 and 443) is the firewall that counts: ports Docker publishes bypass ufw.
set -euo pipefail
DRY="${DRY_RUN:-0}"; SKIP="${SKIP_SERVICES:-0}"; SWAP_SIZE="${SWAP_SIZE:-2G}"
USER_NAME="${ADMIN_USER:-}"; KEY="${ADMIN_SSH_KEY:-}"
die(){ echo "server-setup: $*" >&2; exit 1; }
[[ "$USER_NAME" =~ ^[a-z][a-z0-9_-]{0,30}$ ]] && [ "$USER_NAME" != root ] || die "set ADMIN_USER to a new user name (not root)"
[[ "$KEY" =~ ^(ssh-ed25519|ssh-rsa|ecdsa-[a-z0-9-]+)\ AAAA[A-Za-z0-9+/=]+(\ .*)?$ ]] || die "set ADMIN_SSH_KEY to one public key line (ssh-ed25519 AAAA...)"
[ "$DRY" = 1 ] || [ "$(id -u)" = 0 ] || die "run as root"

run(){ if [ "$DRY" = 1 ]; then echo "+ $*"; else "$@"; fi; }
service(){ if [ "$SKIP" = 1 ] && [ "$DRY" != 1 ]; then echo "(service step skipped: $*)"; else run "$@"; fi; }
put(){ # path mode content
  if [ "$DRY" = 1 ]; then echo "+ write $1 (mode $2)"; printf '%s\n' "$3" | sed 's/^/+   /'; else install -d "$(dirname "$1")"; printf '%s\n' "$3" > "$1"; chmod "$2" "$1"; fi; }

export DEBIAN_FRONTEND=noninteractive
run apt-get update -qq
# distribution packages only: unattended upgrades then keep Docker patched too
run apt-get install -y -qq --no-install-recommends ca-certificates curl git make python3 openssl sudo openssh-server docker.io docker-compose-v2 fail2ban unattended-upgrades age rclone cron

id "$USER_NAME" >/dev/null 2>&1 && [ "$DRY" != 1 ] || run useradd --create-home --shell /bin/bash "$USER_NAME"
run usermod -aG sudo,docker "$USER_NAME"
put "/etc/sudoers.d/90-$USER_NAME" 440 "$USER_NAME ALL=(ALL) NOPASSWD:ALL"

HOME_DIR="/home/$USER_NAME"; AUTH="$HOME_DIR/.ssh/authorized_keys"
run install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$HOME_DIR/.ssh"
if [ "$DRY" = 1 ]; then echo "+ add the key to $AUTH"
else
  grep -qxF "$KEY" "$AUTH" 2>/dev/null || printf '%s\n' "$KEY" >> "$AUTH"
  if [ ! -L "$AUTH" ]; then chown "$USER_NAME:$USER_NAME" "$AUTH"; chmod 600 "$AUTH"; fi
fi

if [ "$DRY" = 1 ] || ! grep -q '^/swapfile ' /etc/fstab; then
  run fallocate -l "$SWAP_SIZE" /swapfile
  run chmod 600 /swapfile
  run mkswap /swapfile
  service swapon /swapfile
  if [ "$DRY" = 1 ]; then echo "+ add /swapfile to /etc/fstab"; else echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi
fi

put /etc/docker/daemon.json 644 '{
  "log-driver": "json-file",
  "log-opts": {"max-size": "10m", "max-file": "3"},
  "live-restore": true
}'
service systemctl enable --now docker
service systemctl restart docker

put /etc/apt/apt.conf.d/20auto-upgrades 644 'APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";'
service systemctl enable --now fail2ban
service systemctl enable --now cron

run install -d -m 750 -o "$USER_NAME" -g "$USER_NAME" /srv/regisse /srv/regisse/platform /srv/regisse/scolaris /srv/regisse/state
run touch /var/log/regisse-backup.log
run chown "$USER_NAME:$USER_NAME" /var/log/regisse-backup.log

# Last, and only once the new way in is proven to hold the key: close root and password logins.
[ "$DRY" = 1 ] || grep -qxF "$KEY" "$AUTH" 2>/dev/null || die "the key is not in $AUTH: SSH settings left unchanged"
# 00- because sshd keeps the FIRST value it reads (cloud images ship a 50- file that allows passwords)
put /etc/ssh/sshd_config.d/00-regisse.conf 644 'PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no'
service sshd -t
service systemctl reload ssh

echo "done. In a SECOND terminal check that 'ssh $USER_NAME@<server>' works before you close this one."
