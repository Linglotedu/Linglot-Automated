# Architecture

What the code does. How Vinh behaves: [conduct](conduct.md). Each feature: [the index](README.md#features). How to change
anything: [AGENTS.md](../AGENTS.md).

1. [What it is](#1-what-it-is) · 2. [Parts](#2-parts) · 3. [What every feature shares](#3-what-every-feature-shares) ·
4. [How a message flows](#4-how-a-message-flows) · 5. [Timed work](#5-timed-work) · 6. [Where Vinh writes](#6-where-vinh-writes) ·
7. [Safety rails](#7-safety-rails) · 8. [Data](#8-data) · 9. [Dashboard, server, releases](#9-dashboard-server-releases) ·
10. [Actions](#10-actions)

## 1. What it is

Linglot is an online English centre on Zoom and Zalo. Each class has a main group, a teacher group ("GV B1.9") and one
private group per student; the centre has one operations (control) group for the management and one group for all staff.
The assistant drives the shared Zalo account "Linglot" and speaks as **Vinh** (setting `persona`). He follows each class's
plan in its Google Sheets file: reminders, homework, tables, results, exams and make-up lessons.

| Who | Role in the code | How they reach Vinh |
|---|---|---|
| Owner, coordinator | `bql` (the owner also `owner`) | operations group, direct message, dashboard |
| Tri (builder) | `admin` | the same, plus logs, repository, releases |
| Teachers, assistants, curriculum staff | `gv`, `ta`, `chuyen_mon`, `staff` | their class's teacher group, direct message |
| Parents, students | `ph`, `hs` | their own private group |

One bot runs per Zalo account, never two: on a server in Docker ([server](server.md)), beside a small program that holds its [Zalo
connection](#the-zalo-connection).

## 2. Parts

Import boundaries are enforced by `test/repo/boundaries.test.ts`.

| Part | What it is | Boundary |
|---|---|---|
| `packages/core` | Pipeline, command bus, access table, outbox, approvals, scheduler, settings, directory, archive, alerts, backups | Imports no pack; time only through `Clock`; only the outbox calls `channel.send` |
| `packages/channel-zalo` | Zalo through `zca-js`: session, sign-in, events; in `bridge/` the same channel over a socket | The only place that imports `zca-js` |
| `packages/ai` | AI gateway: three tiers, `fast` (small questions in words), `writer` (the conversation, also about a picture) and `look` (a picture anybody reads at a glance); which model does which stands in `settings.ts`, tried from the top. Circuit breaker, cost ledger, prompts | The core uses it by interface |
| `packages/host` | The machine: secrets store, disk check (server or development) | No Zalo, no features |
| `packages/runtime` | `compose`: wires everything into a running bot; the bot lock | Wiring only |
| `packages/admin` | The dashboard; its texts in `strings.ts` | Through core services only |
| `packages/testkit` | `createTestBot`, fake channel, fake clock | Tests only |
| `apps/bot` | The command line, and `zalo-bridge`, which holds the Zalo connection | Entries of the two bundles |
| `packs/linglot` | The centre's services, group recognition, `config/defaults.yaml`, the features | A feature never imports another |
| `deploy/server` | Set-up and nightly Docker updates on the server | |

### The Zalo connection

On the server the program `linglot-zalo` holds it (`packages/channel-zalo/src/bridge/`), so an update restarts the bot and is no new
sign-in. It knows no database, no AI and no class, and is replaced only when its own code changes. It signs in when the bot opens its line,
stays signed in when the bot goes, and serves one bot at a time. A move or a restore has it leave the account. Without
`LINGLOT_ZALO_BRIDGE=1` the bot holds the connection itself.

## 3. What every feature shares

The pages in [features/](README.md#features) do not repeat this.

- **Mode**, per feature, on the dashboard under Features (Tính năng): `off` (tắt); `shadow` (nháp: what he does by himself is only drafted,
  what a person asked for and agreed to is really done); `confirm` (cần duyệt); `auto` (tự động). Only the management or admin may set `auto`.
  A feature starts in `shadow`; one that writes only to the management (`managementOnly`) may start in `auto`. Switching
  one off is setting it to `off`.
- **The start switch** (`packages/core/src/commands/start.ts`): "Vinh bắt đầu đi", or Start on the Features page, sets every
  feature that writes to families or teachers to `auto`: the one approval for routine messages. Naming classes limits it to
  them (`outbox.classes`); the others' groups get drafts. A class named while he already runs only joins: what is held back as
  drafts stays so. A pause for a class takes it off that list, and the others go on. A pause for all sets every feature back to
  `shadow` and **clears that limit**, so name the classes again when starting again. `ownSwitch` features (`zoom-attendance`) are
  not started by it, but are paused by it.
- **Drafts are never sent** later.
- **Texts** are Vietnamese-first templates in `packs/linglot/templates/<feature>/vi` (optional `en/` falls back to `vi/`); times and limits are settings, defaults in
  `packs/linglot/config/defaults.yaml`, where `_source` names the rule behind a value.
- **Once only.** Restarts repeat nothing; a step whose time passed while the bot was down is skipped, not sent late.
- **A class that is off** (days off given by the management, for one class or for the whole centre, or a holiday or three days off in a
  row in the class's plan: `ClassStore.offOn`). On those days he chases nobody of it: no homework reminder to a family, no request or
  second reminder to its teachers; nobody is asked for results while every class is off. Reminders of those days are not made up for;
  what the teachers still owe is asked for from the first morning back. A family's question goes to the teachers and the management as
  always, and what a person asks for is done. **One lesson called off is not a day off**: that day's homework is still asked for.

## 4. How a message flows

```
Zalo -> channel-zalo -> Pipeline, in arrival order
          1 archive        (own messages stop here)
          2 bookkeeping    (group renamed, members joined or left)
          3 asks           (an answer to an open approval or question)
          4 observers      (features' event handlers)
          5 address        (is it for Vinh?)
          6 exact command  (feature intents, no AI)
          7 conversation   (the model, with this person's own tools)
          8 access table   (rank x place x reach)
        -> CommandBus (permission, mode, approval, idempotency, audit)
        -> Outbox (gate, limits, drafts, language, persona) -> Dispatcher -> Zalo
```

**Address.** A tag, a reply to Vinh or a staff direct message is for him; so is an untagged question in a family's group,
after a short wait. A message that tags somebody else is theirs, also when it replies to one of his, and so is what its writer adds within 2 minutes; only right under a question of his to its writer does the model judge whether the person tagged is the answer. A message that only names him, tags @All in the operations group or a class's teacher group, comes from the person he is talking with, or is the first after a message
of his in a class's teacher group, goes to the model, which judges. A tag alone right behind words he is answering, or answered less than a minute ago, is not a new call. He stays out for a while after a person typed on the account in
that thread.

**Conversation** (`packages/core/src/conversation/turn.ts`, `agent.ts`). One turn, one agent, up to 5 rounds of tools:

- The model gets who writes and where, the time, the thread's recent messages and photos, what runs today, open questions
  and what people asked him to keep; staff also what was sent as him from the dashboard in the last day, and what he posted today in the class main groups they look after (a "không" may come after it went out). The records of the class and the student being talked about, named in the message or known from the group, are already open (`ActionDef.opens`).
- **One reader per source, not one per question**: `class.open`, `student.open`, `site.open`, `sheet.open`, `zalo.open`;
  `child.open` for a family, its own child only. With the everyday actions they are always shown; `open_skill` opens a whole other part of the work with its
  guide (`packs/linglot/src/conversation/skills.ts`). Few, broad tools are chosen better than many narrow ones, and keep a message cheap.
  A tool that an answer names is at hand in the next step. Before he writes down that he cannot do something, the tools he has not
  seen are searched for it (`ActionDef.cannot`).
- Read-only and `bookkeeping` tools run at once. A tool that changes or sends something ends the turn with a read-back that
  names every target and holds the exact words; it runs on that person's yes. A tool may put this question in its own words
  (`ActionDef.readBack`), whatever its other marks; asked for several at once it is one question, and one yes is for all of it.
  The answer to such a question is read by a small call of its own (`agreed`): is it a yes, and what else does the message ask for? That
  rest is answered in a second turn that sees nothing else. The question waits 10 minutes, also while he does something else for them
  first; a later yes is then read in the turn itself, with that talk before him. A bare "đồng ý" is for what he asked last: an approval
  (`#A…`) that waits since before is not meant.
- **Photos** are those sent with the message or replied to, the writer's own from the last 10 minutes, or the last ones a colleague
  showed within the hour. One he has answered no longer goes along with what they write next (every later message then costs as
  much as the first look): he opens it again himself (`look_again`) when they still speak of it. A file over 40 pages is not opened.
- **The model that talks sees the photo itself, to the answer.** Given notes of it in words, a model answered wrongly: "crossed out,
  looks like «saw»" became "the student wrote «saw»", and a notice "matched" a timetable it was not in. A photo that does not open: he
  says so.
- With families every link, class, date, hour, weekday, mark and amount must come from a tool's result
  (`packs/linglot/src/conversation/grounding.ts`); what he may promise stands in his instructions and in the tools. A reply that fails
  is written again once; then the tool's plain answer goes, or nothing and an alert.
- An answer after which no tool changed anything, or one was refused or did only a part (`data.missing`), is first read by a small call
  (`claimed-done`), with the records he had open, what the tools did and how many pictures go with it: one thing done does not speak for
  another that was not. "Em làm ngay ạ", "từ giờ em sẽ…" and "em ghi lại rồi ạ" with nothing done go back to him once, with up to three tools that fit what was asked: do it, or say that it is not done. So does "dạ em rõ rồi ạ" to an order, and "em chưa nhắc ạ" when his
  record says when he did. If he then promises it to a
  colleague again, the next step has to call a tool (`mustCall`); if he still says that he wrote it down, it is made true: their message goes on his problem list.
- A step nobody can take back (`onlyWhenTold`: a message taken away) first passes another small call (`told-to`): "em gỡ tin đó chưa"
  is a question, not an order.
- A newer message from the same person replaces the turn being prepared and is told what is still unanswered; a waiting
  answer is replaced by the next, so several messages get one answer.
- What he did in a turn, step by step, is [on record](server.md#why-an-answer-was-wrong-or-slow), without a word of what was said.

**After a gap** (`packages/core/src/archive/catch-up.ts`) he takes what `linglot-zalo` kept, its last 2,000 events; when Zalo was connected all the
time, that is all there is. Otherwise he asks Zalo at once for the newest messages and hearts of all chats, direct ones too (four requests
over the open connection), then reads each active group back, at most 3 days. Messages older than 5 minutes are recorded
(homework, absences) but get no answer; a family's question goes to a person, and a colleague who tagged him or wrote to him alone in the
last 2 hours is still answered.

## 5. Timed work

- **Jobs** (`packages/core/src/scheduler/scheduler.ts`): cron in Vietnam time, next runs stored. A run missed beyond `catchUpMinutes` is
  skipped; three failures in a row pause a job.
- **Step ledger** (`packs/linglot/src/domain/steps.ts`): work relative to a lesson or week runs from a once-a-minute `tick`. A key is
  claimed at most once and is also the send's idempotency key; a missed window is recorded as skipped. The
  timetable is read on every tick, so a moved lesson is followed.
- **Deadlines**: a message still queued at its `deadline` is dropped. After a gap, replies older than 2 hours and nudges of
  an earlier day are dropped.
- **Core**: backup 02:30 (with what the pack keeps elsewhere, `PackDef.keeps`), retention purge 03:15, integrity check, daily AI probe, hourly clock check.

## 6. Where Vinh writes

One check, `refusalOf` in `packages/core/src/outbox/gate.ts`, when a message is queued and again when it is sent. A refused
message stays in the outbox with its reason, and an alert says so.

| Group | Recognised by | Vinh writes |
|---|---|---|
| Operations, test (pinned) | chosen on the dashboard | freely |
| `teachers` | "GV B2.11", "GV Minh Anh 1-1" | freely; no such group: the main teacher alone |
| `main` | "<lớp> NHÓM CHÍNH" | the lesson reminder and the Friday and Monday tables; anything else after "duyệt" in the operations group |
| `private`, `one_to_one` | "<lớp>. <tên>", "… 1-1" | unless that family was switched off |
| `staff` | "GV LINGLOT ONLINE" | nothing by himself; only `zoom-attendance` and what a person sends from the dashboard's Zalo page |

A plain name settles a group when no other group claims the place; a person's word always wins. Staff roles come from the
management; members of a private group are taken as student or parent only.

## 7. Safety rails

| Rail | What the code does |
|---|---|
| Approvals `#A` | In `confirm`, and for `requiresApproval` actions: the approver answers by code, or plainly when one is open; "sửa: …" makes a new draft; open 24 h; never in families' groups |
| Broadcasts | Always previewed and approved |
| Stop sending | "dừng gửi" in the control group holds everything but that group and staff direct messages |
| Idempotency | Every command and send has a key; a send whose fate is unknown is never repeated: a loss beats a duplicate |
| Failed sends | The text is posted only once its pictures and files are uploaded. Nothing posted: tried again after 1, 5 and 15 minutes. Given up: an alert, and [whoever asked for it is told](features/control-room.md#lưu-ý) |
| Pinned notes | Zalo lets him pin no message, only a note as he writes it: a message with `pin` is one (`createNote`, `editNote`). Where the group does not let him, the message goes in its place, and `SentRef.pinned` says so. No answer: the note is looked for in the group's list (`getListBoard`); surely not there, it is tried again; when nobody can tell, never |
| Send limits | Per minute, day and thread, with random waits; when Zalo refuses sends, everything is held |
| Quiet hours | For families none by default; two different times in `outbox.quietStart` and `quietEnd` hold sends to them in between. Teachers are not reminded at night ([teacher-watch](features/teacher-watch.md)) |
| Test mode | `testMode` in `machine.yaml` limits sends to an allow-list |
| AI spending | `ai.dailyUsd` and `ai.monthlyUsd`; background work may use half of the day's, so chat keeps the rest |
| Class files | `ClassSheets` writes only blocks it recognises and cells whose value is still its own; a person's edit stays. Statistics, colours and dropdowns only in his own tab |
| Sandbox | A feature writes only its `f_<id>_*` tables and reads only its declared `secrets` and `hosts` |

## 8. Data

Under `/srv/linglot/data` on the server:

- **SQLite** `db/linglot.sqlite`: core tables, pack tables `p_linglot_*`, feature tables `f_<id>_*`. Migrations are additive
  and never edited once released (CI checks).
- **Settings**: code defaults, then `defaults.yaml`, then a global, then a class override, stored with who and why. Machine
  values (port, pinned groups, admins, test mode) are in `config/machine.yaml`.
- **Secrets**: encrypted (AES-256-GCM), never in a backup.
- **Message text** is stored for the control, test and staff groups and staff direct messages, and for the groups of families and classes while
  `archive.familyText` is on (off by default; on for the centre since 30/12/2026). Archive 365 days, logs 90 days without text, names or tokens.
- **Drafts** (what he would have sent while on trial) go after a day.
- **Pictures and files** people sent, and the pages made from them, go after 30 days; only `data/media/kept` stays. The newest small questions to
  the AI, with what families wrote in them (`ai.samples`), are kept to try other models on, 30 days at most. Less than 3 GB free on the disk
  raises an alert.
- **Backups** nightly, integrity-checked; the newest 30 are kept, also of those made by hand. An encrypted copy goes to
  `backupCopyDir` when set.
- **Alerts** by Telegram and e-mail, the machine's and the AI's also privately to the admin on Zalo, while he runs; `health.json` carries the heartbeat.
  When he or the server stops, two services outside write an e-mail ([server](server.md#an-alarm-from-outside)).

## 9. Dashboard, server, releases

The dashboard ("Bảng điều khiển") listens on `127.0.0.1:47800`; beyond the machine only once a password is stored, through a
Cloudflare Tunnel behind Access. While no control group is chosen, `/` opens the first-run page. In Docker, `LINGLOT_*`
environment variables win over `machine.yaml`, and `/healthz` answers the health check.

```
push to main -> CI: type-check, lint, tests in parts (not again for a tree already tested), Docker build + self-test
             -> Release, when something new reaches the server: build + self-test Linux Docker image, push ghcr.io/...:latest, tag release
                -> server image: taken at 03:00 or with linglot-update
```

The server update script rolls back to the previous image automatically if the new one fails `/healthz`. A red CI publishes nothing; undo a bad commit with `git revert`, which becomes a new release.

## 10. Actions

Reachable by an exact command and, in the conversation, as one of the person's tools:

| `ActionDef` field | Why |
|---|---|
| `permission` | Who may run it, checked on every run. `role:x`: for every class or the action's class; `role:x(own-class)`: exactly the action's class; `role:x(any-class)`: held anywhere |
| `idempotencyKey` | From a nonce with a schema default, so a retry never runs twice |
| `description: { vi, en }` | What the model reads to pick the tool |
| `readOnly`, `noConfirm`, `bookkeeping` | What may run without a read-back; leave unset when in doubt |
| `answersUs` | It takes the answer to a message of its feature, so it is offered where that one went |
| `reach` | Where it may be asked for ([conduct](conduct.md#who-may-do-what-where)); unset derives it on the safe side |
| `readBack` | The tool's own question, asked before it runs; nothing returned: nothing to ask, it runs and says why |
| `verbatim` | Words the read-back must show letter for letter |
| `requiresApproval`, `describeVi` + `describeEn` | An approval in every mode, and what the approver reads |

A result with `quiet` holds nothing they did not know, so his answer is a 👍 (`packages/core/src/conversation/turn.ts`).

Where to read first in the code: `packages/core/src/pipeline/pipeline.ts`, `commands/bus.ts`, `commands/access.ts`,
`outbox/outbox.ts`, `packages/runtime/src/compose.ts`, and `packs/linglot/features/reminders/`.
