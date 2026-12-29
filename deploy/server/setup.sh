#!/usr/bin/env bash
# Prepares a fresh Ubuntu 24.04 server for the assistant. Run as root from this folder; running it again is harmless.
# It does not start the bot: the data is moved in first (docs/server.md).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
export DEBIAN_FRONTEND=noninteractive

apt-get update -q
apt-get install -y -q docker.io docker-compose-v2 ufw unattended-upgrades sqlite3
timedatectl set-timezone Asia/Ho_Chi_Minh
systemctl enable -q --now docker unattended-upgrades

# The packages just downloaded are not needed again, and the system's own log would take a tenth of the disk.
apt-get clean
install -d /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=200M\n' > /etc/systemd/journald.conf.d/linglot.conf
systemctl restart systemd-journald

# Room for a moment that needs more memory (many photos at once).
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Only SSH comes in, and only with a key (never locked out: this needs a key to be there already).
# The port SSH really uses here: some providers move it away from 22.
for port in $(sshd -T | awk '$1 == "port" { print $2 }') $(echo "${SSH_CONNECTION:-}" | awk '{ print $4 }'); do
  ufw allow "$port/tcp" >/dev/null
done
ufw --force enable >/dev/null
if [ -s /root/.ssh/authorized_keys ]; then
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/00-linglot.conf
  sshd -t && systemctl reload-or-restart ssh
fi

install -d -m 755 /srv/linglot
install -d -m 700 -o 1000 -g 1000 /srv/linglot/data
install -m 644 "$here/docker-compose.yml" /srv/linglot/docker-compose.yml
install -m 755 "$here/update.sh" /usr/local/bin/linglot-update
install -m 755 "$here/alive.py" /usr/local/bin/linglot-alive
[ -e /srv/linglot/tunnel.env ] || install -m 600 /dev/null /srv/linglot/tunnel.env

cat > /etc/systemd/system/linglot-update.service <<'U'
[Unit]
Description=Update the Linglot assistant
After=docker.service network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/bin/linglot-update
U
cat > /etc/systemd/system/linglot-update.timer <<'U'
[Unit]
Description=Update the Linglot assistant every night
[Timer]
OnCalendar=*-*-* 03:00:00
[Install]
WantedBy=timers.target
U
# A sign of life to the outside, once its address is in /etc/linglot-alive.url (docs/server.md, "An alarm from outside").
cat > /etc/systemd/system/linglot-alive.service <<'U'
[Unit]
Description=Sign of life of the Linglot assistant to the outside
After=network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/bin/linglot-alive
U
cat > /etc/systemd/system/linglot-alive.timer <<'U'
[Unit]
Description=Every 5 minutes: is the Linglot assistant alive?
[Timer]
OnCalendar=*:0/5
RandomizedDelaySec=20
[Install]
WantedBy=timers.target
U
systemctl daemon-reload
systemctl enable -q --now linglot-update.timer linglot-alive.timer
docker compose --project-directory /srv/linglot pull -q linglot
echo "Ready. Next: move the data in."
