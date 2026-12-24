# Linglot Assistant: architecture

What the code does now. How Vinh behaves is in [design/](design/2026-12-19-vinh-conduct.md), each feature in
[features/](features/), the centre's rules in [reference/](reference/quy-che-chuyen-mon-linglot.md), and how to change
anything in [AGENTS.md](../AGENTS.md).

## 1. What it is and who uses it

Linglot is an online English centre that runs on Zoom and Zalo. Each class has a main group, a teacher group ("GV B1.9")
and one private group per student; the centre has one operations (control) group for the management and the staff group
GV LINGLOT ONLINE, which Vinh only reads (the attendance relay alone posts there). The assistant drives the shared Zalo account "Linglot" and speaks as **Vinh**
(setting `persona`), who says he is automated when asked. He follows each class's plan in its Google Sheets file:
lesson reminders, chasing homework in the private groups, reminding teachers, marking the Workbook for the teachers to
pass on, the Friday and Monday tables, K12 and web results, exams, fees and make-up lessons. He asks a person whenever
judgement is needed. Families never see commands, codes or internal matters.

| Who | Role in the code | How they reach Vinh |
|---|---|---|
| cô Thu Hà (owner) | `bql`, `owner` | operations group, direct message, the admin page |
| Coordinator | `bql` | operations group, direct message |
| Tri (builder) | `admin` | all of the above, plus logs, the repository and releases |
| Teachers, assistants, curriculum staff | `gv`, `ta`, `chuyen_mon`, `staff` | their class's teacher group, direct message |
| Parents, students | `ph`, `hs` | only in their own private group, unless that family was switched off |

It runs on one Windows PC as a service (or in Docker, section 8), with a local admin page ("Bảng điều khiển").

## 2. The parts

Each package has one job; the import boundaries are enforced by `test/repo/boundaries.test.ts`.

| Part | What it is | Boundary |
|---|---|---|
| `packages/core` | Pipeline, command bus, access table, outbox, approvals, scheduler, settings, directory, archive, alerts, backups, maintenance, logging | Imports no pack; time only through the injected `Clock`; only the outbox calls `channel.send` |
| `packages/channel-zalo` | The Zalo channel on `zca-js`: session, login gate, events | The only place that imports `zca-js` |
| `packages/ai` | AI gateway: tiers `fast`, `writer`, `vision`; circuit breaker, cost ledger, prompts | core uses it by interface only |
| `packages/host` | Windows (and Linux) host: secrets store, service control, file ACLs | No Zalo, no features |
| `packages/runtime` | `compose`: wires everything into a running bot; the bot lock | Wiring only |
| `packages/admin` | The admin page; every string in `strings.ts` (vi + en) | Through core services only |
| `packages/testkit` | `createTestBot`, fake channel, fake clock | Tests only |
| `apps/bot` | The command line: `start`, `self-test`, `simulate`, `talk`, `migrate`, `backup`, `doctor`… | Entry of the bundle |
| `apps/launcher` | Supervises the bot, updates it at night, rolls back | Node built-ins only |
| `packs/linglot` | The centre's pack: domain services (`classes`, `calendar`, `weeks`, `people`, `lapses`, `sheets`), group recognition, `config/defaults.yaml`, the features | A feature never imports another |
| `installer/windows` | `Cai dat Linglot.cmd` + `install.ts`; re-running repairs | Ships as `Linglot-CaiDat.zip` |

The features, in load order (`packs/linglot/src/index.ts`), each with a page in [features/](features/), plus the core's
`core-maintenance`: `group-registry`, `control-room`, `staff`, `teacher-watch`, `weekly-plan`, `reminders`,
`late-students`, `zoom-attendance`, `submissions`, `scores-capture`, `nudges`, `friday-progress`, `weekly-stats`, `results-import`,
`answer-keys`, `grading`, `risk-flags`, `test-cycles`, `make-up`, `lapses-ledger`, `knowledge-notes`, `notebook`,
`monthly-report`, `handoff`, `family-qa`, `class-insight`, `classes-timetable`.

## 3. How a message flows

```
Zalo ─► channel-zalo ─► Pipeline (one event at a time, in arrival order)
                          1 archive        (replay and own messages stop here)
                          2 bookkeeping    (group renamed, members joined/left)
                          3 asks           (an answer to an open approval or question)
                          4 observers      (features' event handlers)
                        ─► intent step
                          5 address        (is it for Vinh?)
                          6 exact command  (feature intents)
                          7 conversation   (the model, with the person's own tools)
                          8 access table   (rank × place × reach)
                        ─► CommandBus (permission, mode, approval, idempotency, audit)
                        ─► Outbox (gate, limits, quiet hours, drafts, language, persona) ─► Dispatcher ─► Zalo
```

**After a gap** (`archive/catch-up.ts`). The last connection is stored (`outbox/connection-log.ts`), so after a night with the
PC off, a sleep or a lost connection each active group is read back to that moment: one request at a time with pauses, at
most 3 days, never on a first install, and the first refusal ends the reading. These messages go through the same steps with
their own time and id (what is archived is not taken twice), but one older than 5 minutes is only recorded: features store
homework, absences and posts, the outbox takes no answer or reaction for its thread, it approves nothing, and a family's
question goes to the hand-off. A colleague who tagged Vinh in the last 2 hours is still answered. Direct messages cannot be
read back.

**Archive.** Every event is recorded first. Text is stored only for the control and test groups, staff groups and staff
DMs; family text only where `archive.familyText` is on for that class.

**Address** (`pipeline.ts`). A tag, a reply to Vinh or a staff DM is for him. A message that only names him, or comes from
the person he is talking with, goes to the model, which judges whether it is meant for him. In a family's private group an
untagged question is answered after a short wait unless staff answer first, and he stays out for a while after a person
typed on the account there. He answers only where `pipeline.replyKinds` allows (control, test, teacher groups, DMs) and in
families' private groups; never in a main group.

**Exact commands** match each feature's intents in Vietnamese and English and need no AI.

**Conversation** (`packages/core/src/conversation/turn.ts` and `agent.ts`, why it is so:
[design](design/2026-12-22-agent.md); prompt `packages/ai/prompts/conversation.v1.md`). Everything
else is one turn. The model reads who writes and where, the time, the recent messages of the thread, the photos that go
with it, the person's tools (filtered by permission and the access table), a truthful sheet of what runs and what is off
(`conversation/capabilities.ts`), and, with staff, the questions Vinh waits on and the notes people asked him to keep. The
model judges what people mean, including whether a message answers his question or agrees to his read-back. The record of
the class or child being talked about is open before he starts (`ActionDef.opens`). The tools go to the provider as its own
(`AiClient.converse`): one reader per source and the everyday actions are always there, five
more are searched with the words of the talk, and `open_skill` opens a whole part of the work with its guide
(`packs/linglot/src/conversation/skills.ts`). He answers in plain text, or calls tools:

- read-only tools run and their results go back to the model (at most 7 rounds);
- `bookkeeping` tools (his notes, a timetable, a mark, who teaches) run at once and are undone by saying so;
- a tool that changes or sends something ends the turn with a read-back (its argument `ask`); code checks that it names every target and holds
  the words to send letter for letter, and the tool runs on the person's yes;
- he may say he did something only when a tool of this turn did it;
- with families every fact must come from a tool's result (`packs/linglot/src/conversation/grounding.ts`); a reply that
  fails is written again once, then the tool's plain answer is sent, or nothing and an alert.

A family that only tells him something gets a 👍 and no text (`just_like`); what the management taught him about writing to
families is read in every family turn, without names. An answer still waiting is replaced by the next one, so several
messages in a row get one answer. A newer message from the same person replaces the turn being prepared. A failed call is tried twice; then staff get one
honest line and families silence plus an alert. Money, class changes and complaints in a family group go to a person
(`pipeline/conduct.ts`).

## 4. How scheduled work runs

- **Jobs** (`scheduler/scheduler.ts`): cron in Vietnam time with `catchUpMinutes`; next runs are stored, so a restart
  loses nothing. A run missed beyond its window is skipped, with an alert unless the job repeats within 12 hours; three failures in a row pause a job.
- **Step ledger** (`packs/linglot/src/domain/steps.ts`): anything relative to a lesson or week runs from a once-a-minute
  `tick`. `ledger.claim(key, …)` answers `run` at most once per key (`<feature>:<step>:<classId>:<sessionId|isoWeek>`,
  also the send's idempotency key), `done`, `not-yet`, or `skipped` when the window closed while the bot was down (named
  in the morning summary, never run late). The timetable is read on every tick, so a moved lesson is never acted on at
  its old time.
- **Deadlines**: a send still queued at its `deadline` raises `send.late`, and its feature drops it; one to a family is dropped
  in any case. After a gap (also a restart) replies that waited more than 2 hours and nudges of an earlier day are dropped.
- **Core maintenance**: backup 02:30, retention purge 03:15, integrity check, daily AI probe, hourly clock check (a wrong
  clock holds family sends).

## 5. Where Vinh writes

One check, `refusalOf` in `packages/core/src/outbox/gate.ts`, for every path, when a message is queued and again when it
is sent. A refused message stays in the outbox as skipped with its reason, and one alert says so.

| Group | Recognised by | Vinh writes |
|---|---|---|
| Operations and test (pinned) | chosen on the admin page | freely |
| `teachers` | "GV B2.11", "GV Minh Anh 1-1" | freely, through `tellTeachers`; no such group: the main teacher alone |
| `main` | "<lớp> NHÓM CHÍNH" | the 30-minute reminder and the Friday and Monday tables (`cleared`); anything else waits for "duyệt" in the operations group |
| `private`, `one_to_one` | "<lớp>. <tên>", "… 1-1" | on, unless that family was switched off (`directory.voiceOn`) |
| `staff` | "GV LINGLOT ONLINE" | never, except the finished attendance messages of `zoom-attendance` |

A plain recognised name settles a group when no other group claims the same place; a
person's word always wins, and what stays unclear is asked once a week. Staff roles come from the management; a member of
a private group is guessed as student or parent only.

**The start switch** (`packages/core/src/commands/start.ts`; "Vinh bắt đầu đi", or the Start button on the Features page)
sets every feature that writes to families or teachers to `auto`, for all classes or those in `outbox.classes`. It is the
one approval for routine messages.

## 6. Safety rails

| Rail | What the code does |
|---|---|
| Modes | `off`, `shadow` (**nháp**: what he does by himself is only drafted; what a person was asked and agreed to is really done), `confirm` (**cần duyệt**) or `auto` (**tự động**). New features start in `shadow`; `managementOnly` ones in `auto`. Only BQL or admin may set `auto`. |
| Approvals `#A` | In `confirm` mode and for `requiresApproval` actions the bus opens an approval with a code; the approver answers in the staff group, by code or plainly when only one is open; "sửa: …" makes a new draft; the owner's answer wins. Open 24 h. Never in family groups. |
| Broadcasts | Always previewed and approved. |
| Test mode | `machine.yaml` `testMode` limits every send to an allow-list plus the test group. |
| Quiet hours | None by default (`outbox.quietStart` = `quietEnd`): families are written to at any hour. Set two different times to hold sends to them in between. The audience is derived by the outbox from the directory. |
| Stop sending | "dừng gửi" in the control group pauses everything but the control group and staff DMs. |
| Idempotency | Every command and send has a key; a send whose fate is unknown is never resent: a loss beats a duplicate. |
| Send limits | Per minute, per day and per thread limits, random waits, pauses between groups in a broadcast; replies to staff skip the per-thread limits; a cap on answers per hour per thread. Zalo refusing sends holds everything. |
| Sheets | `ClassSheets` writes only blocks it recognises and cells it wrote whose value is still its own; a person's edit is kept and reported; nothing is deleted or reordered. |
| Feature sandbox | A feature writes only its own `f_<id>_*` tables, reads only its `secrets` and fetches only its `hosts`. |

**Access.** `placeVerdict` in `packages/core/src/commands/access.ts` decides, from rank (Zalo id and role table, never the
display name), place and the action's reach, whether an action runs, answers privately, redirects, refuses or stays
silent. The table and the family layer: [conduct §1](design/2026-12-19-vinh-conduct.md). The action's own `permission`
still decides whether; the table never grants more.

## 7. Data and storage

Everything lives under `<root>\data` (`/srv/linglot/data` on the server, `C:\Linglot\data` on a Windows PC):

- **SQLite** `db/linglot.sqlite`: directory, archive, outbox, commands and audit, asks, jobs, settings overrides, feature
  modes, AI ledger, pack tables `p_linglot_*`, feature tables `f_<id>_*`. Migrations are additive only and never edited
  once released (CI compares with the last release).
- **Settings**: code defaults ← `packs/linglot/config/defaults.yaml` ← global override ← class override, stored with who
  and why. The admin page edits only labelled fields. Machine-bound values (admin port, pinned groups, admins, test mode)
  are in `config/machine.yaml`.
- **Secrets**: Windows `secrets.enc` with DPAPI and an ACL for SYSTEM and Administrators; Linux `secrets.json` with
  AES-256-GCM (key from `LINGLOT_SECRETS_KEY` or `config/secrets.key`). Never in a backup.
- **Backups** nightly without secrets, integrity-checked, newest 30 kept; "Chuyển máy" moves a whole install.
- **Logs** daily under `logs/`, 90 days, never message text, names or tokens. Archive kept 365 days, media 120.
- **Alerts** to Tri by Telegram and e-mail and in the morning summary; `health.json` carries the heartbeat the launcher
  watches.

## 8. Admin page and running on a server

The admin page listens on `127.0.0.1:47800` by default. A browser signs in with the dashboard password (scrypt) and gets a
30-day session cookie; the desktop icon's token link works only from the machine itself. A forgotten password is reset
with a one-time code from `admin reset-password`. While no control group is chosen, `/` opens the first-run page
`/thiet-lap` (Zalo QR, control group and management, optional Telegram, optional password).

The same bundle runs in Docker (`Dockerfile`, `deploy/server`, guide `docs/server.md`): one volume `/data`, `HEALTHCHECK` on `/healthz`,
environment variables over `machine.yaml` (`LINGLOT_HOST`, `LINGLOT_ADMIN_HOST`, `LINGLOT_ADMIN_PORT`, …). The page
binds beyond loopback only once a password is stored; outside access goes through a Cloudflare Tunnel behind Access. No launcher:
the release publishes an image, the server takes it every night and goes back when it does not get healthy; migrations run
at start. A restore rewrites the stored file paths to the new data folder (Windows to Linux included).

## 9. Releases and updates

```
push to main ─► CI (Linux): npm run check, change note, released migrations unchanged
                  │ green
                  ▼
                Release (Windows): build the single-file bundle, self-test it, check it against the previous
                release's database, publish v<yyyy.m.d>-<build> (zip, SHA-256, manifest, notes, Linglot-CaiDat.zip)
                  │
                  ▼
                Launcher on the PC, nightly at 03:00 (`updates.autoAt`, paused by `updates.auto`) or "Cập nhật bây
                giờ": download, verify, self-test, stop, back up, migrate, switch, start, watch 5 minutes, roll back
                by itself if it does not run.
```

A red CI publishes nothing; a bad commit is undone with `git revert`, which becomes a new release. The launcher restarts
a crashed bot and tells Telegram one line per update result.

## 10. What makes an action callable

The recipe for a feature is in [AGENTS.md](../AGENTS.md). An action is reachable by an exact command and, in the
conversation, as one of the person's tools:

| `ActionDef` field | Why |
|---|---|
| `permission` | Who may run it, checked on every run. `role:x`: for every class or the action's class; `role:x(own-class)`: exactly the action's class; `role:x(any-class)`: held anywhere |
| `idempotencyKey` | From a nonce with a schema default, so a retry never runs twice |
| `description: { vi, en }` | What the model reads to pick the tool |
| `readOnly`, `noConfirm`, `bookkeeping` | What may run without a read-back; leave unset when in doubt |
| `reach` | Where it may be asked for (section 6); unset derives it on the safe side |
| `verbatim` | Words the read-back must show letter for letter |
| `requiresApproval`, `describeVi` + `describeEn` | An approval in every mode, and what the approver reads |

Where to read first in the code: `packages/core/src/pipeline/pipeline.ts`, `commands/bus.ts`, `commands/access.ts`,
`outbox/outbox.ts`, `packages/runtime/src/compose.ts`, and `packs/linglot/features/reminders/`.
