#!/usr/bin/env bash
# Installs the newest version, and goes back to the one before when it does not run or does not reach Zalo. Every night, or by hand:
# linglot-update
# A version that did not run where the one before does is named in .bad-image and left alone until a newer one is there (or the file is
# removed). `linglot-zalo` holds the Zalo connection and is replaced only when it is another program in that version (/app/zalo.hash).
set -euo pipefail
cd /srv/linglot
exec 9>.update.lock
flock -n 9 || { echo "An update is already running."; exit 0; }
[ -e data/db/linglot.sqlite ] || { echo "No data here yet; nothing to update."; exit 0; }

image=$(docker compose config --images linglot)
before=$(docker inspect -f '{{.Image}}' linglot 2>/dev/null || true)
docker pull -q "$image" >/dev/null
after=$(docker image inspect -f '{{.Id}}' "$image")
if [ "$before" = "$after" ]; then echo "Already the newest version."; exit 0; fi
if [ -n "$before" ] && [ -f .bad-image ] && [ "$(cat .bad-image)" = "$after" ]; then
  # Pulling moved the name to it: back to the one that runs, so that nothing starts the other by accident.
  docker tag "$before" "$image"
  echo "The newest version did not run here; waiting for the next one. To try it all the same: rm /srv/linglot/.bad-image"
  exit 0
fi

# Whether the bot has written since $1 (seconds) that it runs and Zalo is connected; it writes every 30 seconds.
connected() {
  python3 - "$1" <<'P'
import datetime, json, sys
try:
    h = json.load(open("data/health.json"))
    at = datetime.datetime.fromisoformat(h["at"].replace("Z", "+00:00")).timestamp()
    sys.exit(0 if h["phase"] == "running" and h["channel"]["connected"] is True and at > float(sys.argv[1]) else 1)
except (OSError, ValueError, KeyError, TypeError):
    sys.exit(1)
P
}
zalo_before=no
connected $(($(date +%s) - 120)) && zalo_before=yes

# Puts the version that $image names in place. The bot stops first and starts last, so the two programs are always of versions that were
# tested together, and what health.json says from now on is said by the new one.
put() {
  local bridge new code=0
  bridge=$(docker compose config --services | grep -x zalo || true)
  new=$(docker run --rm --entrypoint cat "$image" /app/zalo.hash 2>/dev/null) || code=$?
  [ "$code" -le 1 ] || return 1 # 1: that version does not have the program; more: docker itself failed
  docker compose stop linglot || return 1
  since=$(date +%s)
  if [ -n "$bridge" ] && [ -z "$new" ]; then
    docker compose stop zalo || return 1 # that version signs in to Zalo itself: never two at once
  elif [ -n "$bridge" ] && [ "$new" != "$(docker exec linglot-zalo cat /app/zalo.hash 2>/dev/null)" ]; then
    docker compose up -d --wait --wait-timeout 120 zalo || return 1
  fi
  docker compose up -d linglot
}

runs() {
  for _ in $(seq 1 60); do
    if [ "$(docker inspect -f '{{.State.Health.Status}}' linglot 2>/dev/null)" = healthy ]; then
      if [ "$zalo_before" = no ] || connected "$since"; then return 0; fi
    fi
    sleep 5
  done
  return 1
}

if put && runs; then
  echo "Updated to $after."
  rm -f .bad-image
  docker image prune -f >/dev/null
  exit 0
fi
docker logs --tail 40 linglot 2>&1 || true
if [ -n "$before" ]; then
  echo "The new version does not run, or does not reach Zalo; going back."
  docker tag "$before" "$image"
  if put && runs; then
    echo "$after" > .bad-image
    echo "Back on the version before."
  else
    docker compose up -d linglot # whatever went wrong, the bot is not left stopped
  fi
fi
exit 1
