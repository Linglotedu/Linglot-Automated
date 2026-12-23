#!/usr/bin/env bash
# Installs the newest version and goes back to the one before when it does not run. Every night, or by hand: linglot-update
set -euo pipefail
cd /srv/linglot
exec 9>.update.lock
flock -n 9 || { echo "An update is already running."; exit 0; }
[ -e data/db/linglot.sqlite ] || { echo "No data here yet; nothing to update."; exit 0; }

image=$(docker compose config --images | grep -v cloudflared | head -1)
before=$(docker inspect -f '{{.Image}}' linglot 2>/dev/null || true)
docker pull -q "$image" >/dev/null
after=$(docker image inspect -f '{{.Id}}' "$image")
if [ "$before" = "$after" ]; then echo "Already the newest version."; exit 0; fi

healthy() {
  for _ in $(seq 1 60); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' linglot 2>/dev/null)" = healthy ] && return 0
    sleep 5
  done
  return 1
}

docker compose up -d linglot
if healthy; then
  echo "Updated to $after."
  docker image prune -f >/dev/null
  exit 0
fi
docker logs --tail 40 linglot 2>&1 || true
if [ -n "$before" ]; then
  echo "The new version does not run; going back."
  docker tag "$before" "$image"
  docker compose up -d linglot
  healthy && echo "Back on the version before."
fi
exit 1
