#!/usr/bin/env python3
"""Every 5 minutes (linglot-alive.timer): a sign of life to the outside, only while Vinh really runs and is connected to Zalo.
When none comes for 20 minutes, the service it goes to writes an e-mail. Its address is secret: /etc/linglot-alive.url (root only)."""
import datetime, json, pathlib, urllib.request

where = pathlib.Path("/etc/linglot-alive.url")
url = where.read_text().strip() if where.exists() else ""
try:
    h = json.loads(pathlib.Path("/srv/linglot/data/health.json").read_text())
    age = int((datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(h["at"])).total_seconds())
    zalo = (h.get("channel") or {}).get("connected") is True
    well = age < 600 and h["phase"] == "running" and zalo
    state = f"{age} s old, {h['phase']}, Zalo {'connected' if zalo else 'NOT connected'}"
except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
    well, state = False, f"health.json cannot be read: {type(e).__name__}"
if not well:
    print("no sign of life sent:", state)
elif not url:
    print("well, but no address yet:", state)
else:
    urllib.request.urlopen(url, timeout=20).close()
    print("sign of life sent:", state)
