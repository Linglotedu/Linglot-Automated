# Running on a server

For Tri or whoever looks after the server. The bot runs in Docker on a small Ubuntu 24.04 server (2 GB of memory), updates
itself every night, and its dashboard opens at a web address behind Cloudflare's sign-in. No port is open except SSH. Beside the bot
(`linglot`) a small container, `linglot-zalo`, holds its [Zalo connection](architecture.md#the-zalo-connection).

## Day to day

| | |
|---|---|
| Version, connection | `/srv/linglot/data/health.json`; `linglot-alive` says it in one line |
| Update now | `linglot-update` (it goes back by itself when the new version does not run or does not reach Zalo, and leaves that one alone from then on) |
| What it says | `docker logs --tail 50 linglot`, or `/srv/linglot/data/logs` (`bot-…`; `zalo-…` for the connection) |
| Restart | `docker restart linglot`; Zalo stays signed in |
| Sign in to Zalo afresh, with the saved session | `docker restart linglot-zalo` |
| Start by hand | Always with a name: `docker compose up -d linglot`. Without one, `linglot-zalo` is replaced as well |
| A file in `deploy/server` changed | An update does not bring it. Run `setup.sh` again ([step 1](#1-prepare-the-server)), then in `/srv/linglot` first `docker compose up -d zalo`, then `docker compose up -d linglot` |
| The bot holds the connection itself again | Take `LINGLOT_ZALO_BRIDGE` out of `/srv/linglot/docker-compose.yml`, `docker compose stop zalo`, `docker compose up -d linglot` |
| A setting the dashboard does not offer, or for one class only | `docker exec linglot node /app/bot.mjs settings set teacher-watch.asked <Zalo id> --class B1.9`; `settings reset teacher-watch.asked --class B1.9` takes it back. Checked and written to the log of changes; Vinh keeps running |
| An entry of his notebook that a release has settled | `docker exec linglot node /app/bot.mjs notes done 25 26 --why "<why>"` closes them in the list below, and Vinh answers from the why where it was asked; `notes forget 51` drops something he remembers, `notes forget F4 R2` a fact about the centre or a class and a reminder. The same as the buttons on the Notebook page; nobody is written to |
| A key made by a program, such as the one of the [homework site](features/homework-site.md) | `docker exec -i linglot node /app/bot.mjs secret set HOMEWORK_SITE_KEY`, with the key on standard input; it is never shown. Vinh keeps running. Keys that people hold go in on the dashboard |
| New dashboard password | `cd /srv/linglot && docker compose exec -it linglot node /app/bot.mjs admin set-password` |
| The AI's money | Paid in advance at [OpenRouter](https://openrouter.ai/settings/credits), with a small reserve at [Google AI Studio](https://aistudio.google.com/billing). When the first is empty (HTTP 402) or does not answer, Vinh goes on with Google's, which is dearer. When both are, he answers nobody and keeps the homework for later. Each of the two gives the admin one private message that day, and so does the return to the first. One first-choice model that stops answering, keeps failing or answering far too slowly, or costs double is told too, also while its backup covers. A trial (below) spends from it too |

## Before changing Vinh: read his problem list

He writes down corrections, wishes and requests he could not carry out, and follows none of them by himself
([notebook](features/notebook.md)). Work through the open ones, then set each to done on the Notebook page
(`app.linglot.vn/so-tay`; "Copy for the developer" there gives the list without names) or with `notes done` (above). Read on the server:

```bash
python3 -c "import sqlite3
for r in sqlite3.connect('file:/srv/linglot/data/db/linglot.sqlite?mode=ro', uri=True).execute(\"SELECT id, kind, times, class_id, what FROM f_notebook_notes WHERE status <> 'done' ORDER BY kind = 'tool', times DESC\"): print(r)"
```

## Why an answer was wrong or slow

Every turn of conversation leaves a row in `intent_log`: the message it answered, the version, how long it took and what he did,
in order. The times are milliseconds.

| Step | Means |
|---|---|
| `{"ai": 1800}` | The model was asked; `as` says why no answer came |
| `{"tool": "class.open", "given": ["classId"], "as": "open"}` | A tool and how it ended. `open`: read before he started; `invalid`, `not-told`, `unknown`, `again`: not run |
| `{"back": "not_done"}` | His answer went back to him, and why |

The last 20 turns, with the AI calls of each (what it was for, milliseconds, tokens, of which from the cache):

```bash
python3 -c "import sqlite3
for r in sqlite3.connect('file:/srv/linglot/data/db/linglot.sqlite?mode=ro', uri=True).execute(\"SELECT datetime(t.at, '+7 hours'), t.version, t.outcome, t.ms, t.steps_json, (SELECT group_concat(a.prompt_id || ' ' || a.ms || ' ' || coalesce(a.prompt_tokens || '/' || a.cached_tokens, a.error, '?'), ', ') FROM ai_calls a WHERE a.correlation_id = t.correlation_id), t.msg_id, t.correlation_id FROM intent_log t ORDER BY t.id DESC LIMIT 20\"): print(r)"
```

`msg_id` is the message in `messages`, and `msg:<msg_id>` the `correlation_id` of its answer in `outbox`. What a tool was
given and what it found is in `audit`, under the `correlation_id` of the turn. Turns are kept as long as the logs.

When a model's host fails, or sends what is no answer (nothing, half of one, a call no tool can run), the next model is asked and
the log says so with `said`, the beginning of what came back: at most 300 characters, without keys, names or chats, and of a
model's own words only the shape.

```bash
grep -h '"said"' /srv/linglot/data/logs/bot-*.log | tail -20
```

## Which model does what

Each call asks the first model of its row, and the next one by itself when that fails (`packages/ai/src/settings.ts`).

| Work | Asked in this order | USD per million tokens, in / out | A month with 20 classes, reckoned on 30/12/2026 |
|---|---|---|---|
| Talking (`writer`) | Muse Ember 1.1; DeepSeek v4.1 Flash of 14/12/2026; GPT-6 Luna; Gemini 3.5 Flash-Lite at Google | 0.07 / 0.35; 0.035 / 0.22; 0.10 / 0.50; 0.30 / 2.50 | 7 USD |
| Small checks (`fast`) | The same without Muse, which always thinks first | | 1 to 1.50 USD |
| Simple pictures: screens, lists, plans (`look`) | Qwen4 35B; Haiku 5.5; Gemini 3.5 Flash-Lite at Google | 0.02 / 0.15; 0.10 / 0.50; 0.30 / 2.50 | about 1 USD |

- They are the cheapest that did the work well in our own trial of 27 and 28/12/2026, on invented people and screens.
- A name with a date is the version that was tried. A newer one is another model and takes a trial of its own.
- For such a trial the newest 60 of each small question (checks, simple pictures) are kept as they were asked, a family's words too, with pictures
  and answer, in `data/media/ai-samples/<prompt>`: 30 days at most, in no backup. The setting `ai.samples` says how many; 0 keeps none.
- **Some models are asked only some questions** (`only`, 30/12/2026), before the model that answers all of its tier: those they did as well at on real
  material.
- **A free one among them** (`free`): what it refuses wakes no alarm, and the next one answers; somebody who waits gets that answer at once.
  - Particle-1: what a post in a class group is, which homework a picture belongs to. It refuses one call in six to one in two, most
    of a burst, and is asked once more. 20 calls a minute and 1,000 a day for all free models of the account, from 07:00; he stays below. Not for the talk: 37 of 46 real sentences well answered against 45 of 47, and three times as slow.
  - Its calls go one after another, evenly over the minute, and are waited for up to two minutes where nobody waits for the answer.
  - Its hosts may keep and learn from what they are sent.
- The hosts behind OpenRouter are asked cheapest first, and only those that keep nothing of what they are sent and learn nothing from it. Where
  others are cheaper or better, the model has a list of hosts by name (`hosts`) and goes to no other. Muse goes to Meta and Azure: Google's
  host wrote its tool calls with names no tool has, in six of six tries on 28/12/2026. DeepSeek is asked at ModelRun `first`, then at any other that keeps nothing: there none of 165 calls
  hung (28/12), while Baidu, the cheapest of all, was silent for a minute in three of 130 (30/12) and keeps what it is sent.

## Trying a version before installing it

A released version can hold a conversation on the real AI without touching the live bot or Zalo. It costs money: how much of it is
allowed is in [AGENTS.md](../AGENTS.md#before-changing-how-he-thinks). The script is a list of messages (`apps/bot/src/cli/talk.ts`), for example in `/tmp/talk/a.json`:

```json
{"messages": [{"from": "q", "role": "bql", "where": "test", "text": "thêm lịch thi B1.7 ngày 9/1", "tag": true}]}
```

```bash
docker pull ghcr.io/linglotedu/linglot-automated:latest
chown -R 1000:1000 /tmp/talk   # talk saves the raw AI replies beside the script; without that every call reads "network error"
docker run --rm --memory 500m -v /srv/linglot/data:/data:ro -v /tmp/talk:/talk \
  ghcr.io/linglotedu/linglot-automated:latest talk --file /talk/a.json --live --data /data
```

It works on a copy of the data, prints each tool he calls, his answer and the cost, and stops after 20 AI calls. A line with
`"from": "vinh"` is one he posted himself; without a text it only lets time pass (`"after": 43200`), and what he would write by
himself in those hours is printed: the way to rehearse his first days in a class. Then delete `/tmp/talk`, and `linglot-update`
installs the version. The 03:00 update takes whatever `latest` is, tried or not.

## Setting it up

**The order matters.** The old bot must have stopped completely before the new one starts. Two computers signed in to one
Zalo account can get it locked.

### 1. Prepare the server

```
scp -r deploy/server root@SERVER:/root/linglot-setup
ssh root@SERVER bash /root/linglot-setup/setup.sh
```

Some providers put SSH on another port: add `-P PORT` to `scp` and `-p PORT` to `ssh`, here and below. The firewall keeps the
port SSH really uses open.

This installs Docker, a firewall, 2 GB of swap and the nightly update (03:00), and gets the newest version. The bot does
not start yet. Everything lives in `/srv/linglot`; the data is in `/srv/linglot/data`.

### 2. The dashboard's address

In Cloudflare One, first make a self-hosted Access application for `app.linglot.vn` with a policy of named e-mails, so
the address is never open to strangers. Then, on the server (`login` prints a link to approve in a browser):

```
install -d -m 700 -o 65532 -g 65532 /root/cf
cf() { docker run --rm -v /root/cf:/home/nonroot/.cloudflared cloudflare/cloudflared:latest tunnel "$@"; }
cf login
cf create linglot-bot
echo "TUNNEL_TOKEN=$(cf token linglot-bot)" > /srv/linglot/tunnel.env
cf route dns linglot-bot app.linglot.vn
rm -r /root/cf
```

The last line matters: the approval file can change the whole domain, and the tunnel does not need it afterwards.

For the Zoom attendance relay, add a second self-hosted application for exactly `app.linglot.vn/relay/staff-message` with one
policy: action Bypass, include Everyone. The Zoom tool cannot sign in; its key (dashboard, Settings, Keys) guards that path.

### 3. Move the bot

1. On the old computer: **Maintenance**, **Move the bot to another computer**. The bot there stops for good. Download the
   file, then press **Switch the bot off for good on this computer**.
2. Copy the file over and restore it. The password of the move is asked for on the screen:

```
scp linglot-move-*.lglbk root@SERVER:/srv/linglot/data/backups/move.lglbk
ssh -t root@SERVER "chown -R 1000:1000 /srv/linglot/data && cd /srv/linglot && docker compose run --rm linglot restore /data/backups/move.lglbk"
```

3. Choose the dashboard's password, then start:

```
ssh -t root@SERVER "cd /srv/linglot && docker compose run --rm linglot admin set-password"
ssh root@SERVER "cd /srv/linglot && docker compose --profile web up -d"
```

The keys, the settings, the photos and the Zalo sign-in all come along. Delete the move file on both sides once the new
one has run well for a few days.

## A second copy of the backups

A backup that stays on the server is lost with it. Set `backupCopyDir: /data/backups/offsite` in `data/config/machine.yaml`
and give the dashboard a "Password for off-site backups" (Settings → Keys and passwords → Other keys). Every night at
02:30, and whenever someone presses "Back up now", an encrypted copy lands in that folder. Another computer then fetches
the folder over SSH on a schedule; it only reads, and it never starts the bot.

At 02:30 everything the homework site keeps goes there too, as `homework-<day>-<time>.ndjson.gz.lglbk` under the same password,
the last 30 nights. When the site does not give it, an alert says so and the earlier copies stay. The site's own repository has
the tool that makes its database again out of such a file (`tools/restore.mjs`).

## An alarm from outside

The bot sends its own alerts only while it runs. When he or the server stops, two services outside write an e-mail:

- **[Healthchecks.io](https://healthchecks.io)** expects a sign of life. `linglot-alive.timer` sends one every 5 minutes, only while
  `health.json` is less than 10 minutes old, says `running`, and Zalo is connected (`deploy/server/alive.py`). After 15 minutes without
  one the e-mail goes out, and another when he is back. On a new server: a check with period 5 and grace 15 minutes, its address alone in
  `/etc/linglot-alive.url` (`chmod 600`: whoever has it can send a false sign), then `linglot-alive` once by hand; it says what it did.
- **Cloudflare**, Notifications, "Tunnel health alert" on "Down", covers the server and its connection.
