#!/usr/bin/env bash
# infra/scripts/server-setup.sh in throwaway ubuntu:24.04 containers (needs docker and network access for packages).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }
KEY="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExampleExample0001 owner@test"
S=/infra/scripts/server-setup.sh
in_ubuntu(){ docker run --rm -v "$ROOT/infra:/infra:ro" ubuntu:24.04 bash -c "$1" 2>&1; }

PLAN=$(in_ubuntu "ADMIN_USER=regis ADMIN_SSH_KEY='$KEY' DRY_RUN=1 bash $S; echo exit=\$?; id regis >/dev/null 2>&1 && echo USER-CREATED; ls -d /srv/regisse 2>/dev/null")
has(){ grep -qE -- "$1" <<<"$PLAN" && ok "$2" || bad "$2 (no line matching: $1)"; }
grep -q "^exit=0" <<<"$PLAN" && ! grep -q "USER-CREATED\|^/srv/regisse" <<<"$PLAN" && ok "a dry run succeeds and changes nothing" || bad "dry run: $(tail -3 <<<"$PLAN")"
has '^\+ useradd .*regis' "creates the admin user"
has '^\+ usermod -aG sudo,docker regis' "...with sudo and docker rights"
has 'regis ALL=\(ALL\) NOPASSWD:ALL' "...sudo without a password (the user has none)"
for p in docker.io docker-compose-v2 fail2ban unattended-upgrades age rclone git make python3; do has "apt-get .*install.* $p( |$)" "installs $p"; done
has '^\+ fallocate -l 2G /swapfile' "creates a 2 GB swap file"
has '"max-size": ?"10m"' "bounds container logs to 10 MB"; has '"max-file": ?"3"' "...in 3 files"
for d in platform scolaris state; do has "/srv/regisse/$d" "creates /srv/regisse/$d"; done
has 'PermitRootLogin no' "turns off root login"; has 'PasswordAuthentication no' "turns off password login"
key_line=$(grep -n -m1 'authorized_keys' <<<"$PLAN" | cut -d: -f1); ssh_line=$(grep -n -m1 'PermitRootLogin no' <<<"$PLAN" | cut -d: -f1)
[ -n "$key_line" ] && [ -n "$ssh_line" ] && [ "$key_line" -lt "$ssh_line" ] && ok "installs the key before it closes the other ways in" || bad "order: key line $key_line, ssh line $ssh_line"

for case in "ADMIN_SSH_KEY='$KEY'" "ADMIN_USER=regis" "ADMIN_USER=regis ADMIN_SSH_KEY='not a key'" "ADMIN_USER=root ADMIN_SSH_KEY='$KEY'"; do
  OUT=$(in_ubuntu "$case DRY_RUN=1 bash $S; echo exit=\$?")
  ! grep -q "^exit=0" <<<"$OUT" && ! grep -q "^+ useradd" <<<"$OUT" && ok "refuses: ${case:0:48}" || bad "accepted: ${case:0:48}"
done

# the key cannot be stored (authorized_keys swallows it): SSH settings stay as they were
OUT=$(in_ubuntu "useradd -m regis; mkdir -p /home/regis/.ssh; ln -s /dev/null /home/regis/.ssh/authorized_keys
  ADMIN_USER=regis ADMIN_SSH_KEY='$KEY' SKIP_SERVICES=1 SWAP_SIZE=64M bash $S >/tmp/log; echo exit=\$?; ls /etc/ssh/sshd_config.d/00-regisse.conf 2>/dev/null; tail -2 /tmp/log")
! grep -q "^exit=0" <<<"$OUT" && ! grep -q "^/etc/ssh" <<<"$OUT" && ok "without a stored key it refuses to touch SSH and says so" || bad "lock-out risk: $(tail -4 <<<"$OUT")"

# a real run, twice
OUT=$(in_ubuntu "for i in 1 2; do ADMIN_USER=regis ADMIN_SSH_KEY='$KEY' SKIP_SERVICES=1 SWAP_SIZE=64M bash $S >/tmp/log\$i 2>&1; echo run\$i=\$?; done
  echo swaps=\$(grep -c swapfile /etc/fstab); echo keys=\$(grep -c . /home/regis/.ssh/authorized_keys); echo perm=\$(stat -c '%a %U' /home/regis/.ssh/authorized_keys)
  echo dirs=\$(stat -c %U /srv/regisse/platform /srv/regisse/state | sort -u); visudo -cf /etc/sudoers.d/90-regis >/dev/null && echo sudoers=ok
  python3 -c 'import json; json.load(open(\"/etc/docker/daemon.json\"))' && echo daemon=ok; grep -q '^PermitRootLogin no' /etc/ssh/sshd_config.d/00-regisse.conf && echo ssh=closed
  command -v docker age rclone | wc -l; docker compose version >/dev/null 2>&1 && echo compose=ok; tail -3 /tmp/log2")
for want in run1=0 run2=0 swaps=1 keys=1 "perm=600 regis" dirs=regis sudoers=ok daemon=ok ssh=closed compose=ok; do
  grep -qx "$want" <<<"$OUT" && ok "real run: $want" || bad "real run: expected $want -- $(tail -4 <<<"$OUT" | tr '\n' ' ')"
done
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
