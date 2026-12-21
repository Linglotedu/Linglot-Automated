# Linglot Assistant: architecture

Start here. This page describes what the code does now: the base platform and every feature of cô Hà's operating
requirements, each still starting in drafts. The detail lives in:
[how Vinh behaves](design/2026-12-19-vinh-conduct.md) (access table, tone, scenarios), the feature docs in
[features/](features/), the centre's rules in [reference/](reference/quy-che-chuyen-mon-linglot.md), and the process
for changing anything in [AGENTS.md](../AGENTS.md). Older design documents and phase plans are in
[archive/](archive/README.md); they are history and may not match the code.

## 1. What it is and who uses it

Linglot is an online English centre that runs on Zoom and Zalo. Each class has a main group, a teacher group ("GV B1.9")
and one private group per student; the centre has one operations (control) group for the management and the staff group
GV LINGLOT ONLINE, which Vinh only reads. The assistant drives the shared Zalo account "Linglot" and speaks as **Vinh**, the
centre's teaching assistant (setting `persona`), who says he is automated when asked. He follows each class's plan in its
Google Sheets file: lesson reminders, chasing homework in the private groups, reminding teachers in their group, marking the
Workbook for the teachers to pass on, the Friday and Monday tables, K12 and web results, exams, fees and make-up lessons. He
answers the management's commands and asks a person whenever judgement is needed. Families never see commands, codes or
internal matters. Every fixed time of the week is checked together by `simulate --pilot`.

| Who | Role in the code | How they reach Vinh |
|---|---|---|
| cô Thu Hà (owner) | `bql`, `owner` | operations group, direct message, the admin page |
| cô Hiền (coordinator) | `bql` | operations group, direct message |
| Tri (builder) | `admin` | everything above, plus logs, the repository and releases |
| Teachers, assistants, curriculum staff | `gv`, `ta`, `chuyen_mon`, `staff` | their class's teacher group, direct message |
| Parents, students | `ph`, `hs` (from family groups) | never command anything; Vinh talks with them only in their own private group, unless that family was switched off |

It runs on one Windows PC as a service, with a local admin page ("Bảng điều khiển") at `http://127.0.0.1:<port>`.

## 2. The parts

Each package has one job; arrows mean "may import". Boundary rules are enforced by `test/repo/boundaries.test.ts`.

| Part | What it is | Boundary |
|---|---|---|
| `packages/core` | Pipeline, command bus, access table, outbox, asks and approvals, scheduler, settings, directory, archive, alerts, backups, maintenance, logging | Imports no pack; never reads the system clock directly (injected `Clock`); only the outbox calls `channel.send` |
| `packages/channel-zalo` | The Zalo channel on `zca-js`: session, login gate, normalising events, reactions | The only place that imports `zca-js` |
| `packages/ai` | AI gateway: providers per tier (`fast`, `writer`, `vision`), circuit breaker, cost ledger, prompts | core → ai is by interface only |
| `packages/host` | Windows (and Linux/dev) host: DPAPI secrets store, service control, file ACL checks | No Zalo, no features |
| `packages/runtime` | `compose`: wires core, channel, AI, host and pack into a running bot; the bot lock | Wiring only |
| `packages/admin` | The admin page (127.0.0.1 only, token in `config/admin-token`), every string in `strings.ts` (vi + en) | Reads and writes through core services |
| `packages/testkit` | `createTestBot`, the fake channel, fake clock | Tests only |
| `apps/bot` | The bot's command line: `start`, `self-test`, `simulate`, `migrate`, `backup`, `doctor`… | Entry point of the bundle |
| `apps/launcher` | Supervises the bot, updates it at night, rolls back | Node built-ins only (no dependencies) |
| `packs/linglot` | The centre's pack: domain services (`classes`, `calendar`, `weeks`, `people`, `lapses`, `sheets`), group recognition, `config/defaults.yaml`, the features | A feature never imports another feature |
| `installer/windows` | `Cai dat Linglot.cmd` + `install.ts`: secures `C:\Linglot`, asks the keys, installs the service and shortcuts; re-running repairs | Ships as `Linglot-CaiDat.zip` |

The features, in load order (`packs/linglot/src/index.ts`), plus the core's own `core-maintenance`. "Management only"
features write only to the management and start in `auto`; every other one starts in `shadow`.

| Feature | Does |
|---|---|
| `group-registry` | Recognises groups by name; "thêm nhóm lớp B1.9", "thêm nhóm GV LINGLOT ONLINE", "đã trao đổi với nhà … lớp …"; rosters from the class file (management only) |
| `control-room` | Commands, broadcasts, "dừng gửi", "duyệt"/"sửa:" of main-group drafts, the 07:30 morning message, the guide (management only) |
| `staff` | Heads of level, working hours, reachability |
| `teacher-watch` | In the class's teacher group: no link 5 minutes before, no report 1 hour after, the recording, the file next morning, unmarked work Saturday 21:30; the seen, again and operations ladder |
| `weekly-plan` | Reads the KẾ HOẠCH tab every 10 minutes (lessons, numbers, exams, work due); what was said in the chat counts over it and is corrected in the file; Sunday 08:00 the next week's plan below the last, teachers invited to post it |
| `reminders` | 30 minutes before every lesson, one line in the main group |
| `late-students` | Attendance lines in GV LINGLOT ONLINE reach the child's private group with the lesson link |
| `submissions` | Hand-ins in the private groups by kind; the week closes Sunday 20:00 |
| `scores-capture` | Scores read from screenshots or typed by teachers |
| `nudges` | Chasing homework in the private groups: 19:30, 21:30, Friday after the table, Saturday and Sunday 08:00; illness pauses |
| `friday-progress` | Friday 20:30: the provisional table's picture in the main group, no approval |
| `weekly-stats` | Monday 09:00: the table's picture to the teacher and operations groups; 11:00 posted with praise, gentle private notes; marks in the class's file |
| `results-import` | Asks cô Hiền for K12 and web results (Friday 19:30, Sunday 20:00, Monday 05:30) and reads her screenshots, pasted tables or CSV |
| `answer-keys` | Keys from a photo in the teacher group or a whole key book, read back and stored on "duyệt" |
| `grading` | Each Workbook marked 30 minutes after its last photo and sent to the teacher group for the teacher to pass on; accuracy measured and shown |
| `risk-flags` | Students to watch, reported in the operations group |
| `test-cycles` | Exams follow the class file, asked a week before; fees from session 23 in the operations group |
| `make-up` | Two missed lessons in a row asked in the operations group, then handed to the teachers; a missed lesson's recording to the child |
| `lapses-ledger` | Teachers' late steps kept as facts, answered when asked (management only) |
| `knowledge-notes` | Answers the management told Vinh to remember (management only) |
| `notebook` | Asks staff and follows up, takes instructions, writes down what it cannot do; page "Sổ tay" |
| `monthly-report` | The month's report in the operations group (management only; kept off for the pilot) |
| `handoff` | Family notices and questions to the teacher group or the operations group, answers relayed (`#H`) |
| `family-qa` | Answers families from data (what is missing, timetable, plan, marks passed on) |
| `class-insight` | Class progress for teachers and the management |
| `classes-timetable` | Classes, timetables, "Lớp B1.9: GV chính …, trợ giảng …", the class file link |

## 3. How a message flows

```
Zalo ─► channel-zalo ─► Pipeline (one event at a time, in arrival order)
                          1 archive        (replay stops here; own messages stop here)
                          2 bookkeeping    (group renamed, members joined/left)
                          3 asks           (an answer to an open approval or question is consumed)
                          4 observers      (features' event handlers)
                        ─► intent step (outside the queue)
                          5 address mode   (direct / named / strict / quiet, or not for Vinh)
                          6 rules          (feature intents on folded text, then typo-tolerant match)
                          7 conversation   (the model answers, with the person's own tools, if no rule matched)
                          8 access table   (rank × place × reach → run / private / redirect / refuse / silent)
                        ─► CommandBus (permission, mode, approval, idempotency, audit)
                        ─► Outbox (limits, quiet hours, drafts, language, persona) ─► Dispatcher ─► Zalo
```

**Archive.** Every event is recorded first; a failure there stops the event. Text is stored only for the control and
test groups, confirmed staff groups and staff DMs; family text only when `archive.familyText` is on for that class
(off until families have been told and agreed).

**Address mode** (`pipeline.ts`). A tag, a reply to Vinh or a staff DM is `direct`. A message that only contains the
name ("Vinh", "Linglot") is `named`: the model judges whether it is meant for him (Vinh is also a city). A message from
the person he last answered, within 5 minutes, or while he is still answering them, is a `followup` and needs no tag. An
untagged question in a family's private group is `family` (answered later, unless staff answer first). Anything else is
not for him; in the control and test groups an exact command still runs. A DM from someone without a role is answered as an
outsider's: no facts, only passing their words on.
He answers only where `mayAnswerIn` allows: `pipeline.replyKinds` (default control, test, teacher groups, DM) and the private
groups of families, unless switched off (drafted until `family-qa` runs); never in a main group. In a family's thread he stays out of it for 10
minutes after a person typed on the account there; among colleagues he never stands back.

**Rules first.** Each feature's `intents` match Vietnamese and English on folded text (no diacritics, lower case);
values are cut from the original text. On a message surely for Vinh a typo of a read-only command runs too. Exact commands
cost nothing and need no AI.

**Conversation** (`conversation/turn.ts`, prompt `packages/ai/prompts/conversation.v1.md`). Everything else is one turn. The
model reads: who writes (role, name on Zalo, stored title), where, the Vietnam time; the last 20 messages of the thread
with their speakers (from the archive where text is stored, else from memory, which a restart forgets); the photos of the
message, of the one it quotes, or sent by the same person in the last 10 minutes (then the `vision` tier, else `writer`);
the person's tools, filtered by permission and the access table; and a truthful sheet of what runs, what only drafts, what
is off, what he cannot do and which class data is entered (`conversation/capabilities.ts`, the pack's `conversation.state`).
With a notebook (the pack's `conversation.notebook`, a `NotebookPort`: `openQuestionsFor(threadId, personId)` and
`standingNotesFor({ classId?, personId?, threadId })`, each a list of plain lines) two more blocks are shown in turns with
staff, never with families: the questions he waits on from this person here, and what people told him to keep in mind. While
a question is open, what that person writes there reaches him without a tag; the model judges whether it is the answer.
It answers `{ reply?, tools?, silent? }`:

- read-only tools run through the command bus and their results go back to the model, at most 3 rounds; it then answers in
  its own words;
- a tool that changes or sends something ends the turn with a read-back in his own sentence. Code checks that the sentence
  asks, names every target and holds the words to send letter for letter; what it leaves open is added in plain words after
  it, and a sentence that claims the thing done or quotes other words is replaced by the plain read-back. It runs on
  that person's yes ("ừ", "ok", "gửi đi", "đúng rồi"…) when that directly follows; after someone else spoke only an
  explicit "đúng" or "gửi đi" counts; approvals (#A) are unchanged;
- what stays inside and is undone by saying so (an action with `bookkeeping: true`: his own notes, a timetable, a mark, who teaches) runs at once;
- he may say he asked, noted or told someone only when a tool of this turn did it (`conversation/notebook.ts`, `unkeptClaim`);
- staff: a class code or a score that nothing showed him is sent back once, then that sentence is dropped;
- families: every number, date, name, status and promise must be in the tools' results, and without a tool he may state no
  fact of the centre (`packs/linglot/src/conversation/grounding.ts`). A reply that fails is written again once, then the tool's
  plain answer is sent, or nothing and an alert.

A newer message of the same person replaces the turn being prepared, so a request and the photo right behind it get one
answer. A call is tried twice (45 s each); then staff get one honest line and families silence plus an alert.

**Access table** (section 6), then the **command bus**: it checks the action's own `permission`, applies the
feature's mode, opens an approval when needed, runs the action once per idempotency key, and writes the audit log.

**Things a person must answer.** Money, class changes, complaints or heated words in a family group go to a person
(`pipeline/conduct.ts`): an alert, and in the family's own group one line that it was passed on.

## 4. How scheduled work runs

- **Jobs** (`scheduler/scheduler.ts`): each feature's `jobs` have a cron in Vietnam time and a `catchUpMinutes`.
  Next run times live in the database, so a restart loses nothing. A run missed while the bot was down runs once if
  still within its catch-up window, otherwise it is skipped and an alert says so. Three failures in a row pause a job.
  Per-class jobs exist for each class. One-off timers (an ask's reminder) are stored the same way.
- **Step ledger** (`packs/linglot/src/domain/steps.ts`): anything relative to a lesson or a week (T−30 min, Friday
  20:30, Sunday 08:00) runs from a once-a-minute `tick` job. `ledger.claim(key, { dueAt, until, now })` answers `run`
  at most once per key (`<feature>:<step>:<classId>:<sessionId|isoWeek>`, also the send's idempotency key), `done`,
  `not-yet`, or `skipped` when the window closed while the bot was down (named in the morning summary, never run
  late). A step still `running` when the bot stopped is never run again. The timetable is read again on every tick,
  so a moved or cancelled lesson is never acted on at its old time.
- **Deadlines**: a send may carry `deadline`; if it is still queued then, the outbox emits `send.late` and the
  feature drops it.
- **Core maintenance** (`health/maintenance.ts`): backup 02:30, retention purge 03:15, integrity check, daily AI
  probe (07:20), hourly clock check (a wrong clock holds family sends until it is right).

## 4a. Groups: what Vinh may write where

One check, `refusalOf` in `packages/core/src/outbox/gate.ts`, for every path (features, commands, the conversation, broadcasts), asked
when a message is queued and again when it is sent. A group that is not settled (by a person, or by a plain name), dropped or never seen gets nothing; a refused message stays
in the outbox as skipped with its reason, and one alert says so.

| Group (`GroupKind`) | Recognised by | Vinh writes |
|---|---|---|
| Operations (pinned) and test (pinned) | chosen on the dashboard | freely |
| `teachers`, one per class or 1-1 learner | "GV B2.11", "GV Minh Anh 1-1" | freely, through `tellTeachers` (tags the teacher asked). No such group: the main teacher alone |
| `main` | "<lớp> NHÓM CHÍNH" | the 30-minute reminder, the Friday and the Monday table (`cleared`); any other message waits for "duyệt" in the operations group |
| `private`, `one_to_one` | "<lớp>. <tên>", "… 1-1", matched to one student | on from the start; never after "ngừng nhắn nhà …" (`directory.voiceOn`, kept per group) |
| `staff` | "GV LINGLOT ONLINE", read once somebody with a staff role is in it, or it is named in the chat | never |

**A plain name settles a group** (`group-registry/classify.ts`, evidence source `name`) the first time it is recognised, when somebody of
the centre is in it and no other group claims the same place. A later rename to another class, child or kind stops sending there and
is asked. A person's word always wins. What stays unclear is asked in one message a week, from the member lists already kept, without extra
Zalo calls.

**The start switch** (`packages/core/src/commands/start.ts`; tool `vinh.start`, `vinh.pause`, the Start button on the Features page) sets
every feature that writes to families or teachers to `auto` at once, for every class or for those in `outbox.classes`; messages about the
other classes stay drafts. It is the only approval for reminders, chasing and tables.

Who is who: a member's role in a private group is guessed as student or parent only (their name, "Me …"); staff roles come from the
management ("Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai"). Somebody unplaced hears nothing about a student, and the operations group is
asked in the weekly message. Role `owner`: the one person whose answer wins when two approvers disagree.

## 5. Safety rails

| Rail | What the code does |
|---|---|
| Modes | Each feature is `off`, `shadow` (**nháp**: drafts only, nothing sent), `confirm` (**cần duyệt**: a person approves first) or `auto` (**tự động**). New features start in `shadow`; one that writes only to the management (`managementOnly: true`: control-room, group-registry, core-maintenance) starts in `auto`. `maxMode` caps a feature (none does today). Only BQL or admin may set `auto`. Modes are runtime settings, never changed in a commit. |
| Approvals `#A` | In `confirm` mode, and always for `requiresApproval` actions, the bus opens an approval with a code (`#A3`); the approver (default BQL) answers "ok #A3" or "không". In a staff group a bare "duyệt" or "không" answers the only open approval; "sửa: …" makes a new draft (`ActionDef.revise`); the owner's answer wins while the message still waits. Open 24 h (`commands.approvalHours`). Codes are never posted in family groups: such an approval goes to the control group. Questions use `#E`. Approval words are strict. |
| Broadcasts | Always previewed and approved. `control-room.broadcastTargets: test-only` limits them to the test group (default `main-groups`). |
| Test mode | `machine.yaml` `testMode` limits every send to an allow-list plus the pinned test group. |
| Quiet hours | No sends to families 23:30–06:00 (`outbox.quietStart`/`quietEnd`). The audience (family, staff, control) is derived by the outbox from the directory, never passed by a feature. |
| Stop sending | "dừng gửi" / "stop sending" in the control group sets `outbox.paused`: only the control group and staff DMs still get messages. "tiếp tục gửi" needs an approval. |
| Idempotency | Every command and every send has a key; a second run or send with the same key does nothing. A send whose fate is unknown (the bot stopped mid-send) is marked `sent_unrecorded` and never resent: a loss beats a duplicate. |
| Send limits | 40 a minute, 3000 a day, 2 s apart and at most 40 per 10 min in one thread, 1–3 s random wait, 15–40 s between groups in a broadcast; a broadcast to more than 5 groups needs approval. Replies (priority 0 and 1) in staff, control and test groups and staff DMs skip the per-thread limits and wait about 1 s. Conversation: 60 answers an hour in a staff thread (he says so when it is reached), 30 in a family thread (setting scope `conversation`). Three failures in a row pause sending; Zalo refusing sends holds everything and probes after 30 minutes. |
| AI tools | Only read-only actions and family notices run at once; anything that changes or sends waits for the person's yes to a read-back that code has checked. |
| Sheets | `ClassSheets` writes only blocks it recognises by their header cell, and inside them only cells it wrote whose value is still its own; a person's edit is kept and reported (one exception: the cell of a lesson he was just told to change). New blocks go below the last used row; nothing is deleted, reordered or inserted. In `shadow` a write is a draft. |
| Feature sandbox | A feature's database handle may write only its own `f_<id>_*` tables; it reads only the secrets in its `secrets` and fetches only its `hosts`. |

## 6. The access table

Source of truth: `placeVerdict` in `packages/core/src/commands/access.ts` (tested row by row in `access.test.ts`).
Rank comes from the Zalo id and the role table, never the display name; the highest role wins (admin > BQL >
chuyên môn > GV > TA > other staff > parent > student > unknown). Each action has a reach: `read`, `thread`,
`class`, `multi`, `system` (declared, or derived: read-only → read, own-class rules only → class, else multi).

| who \ where | DM | control, test group | teacher group, staff group | class main, family private, 1-1, unknown group |
|---|---|---|---|---|
| admin, BQL | run | run | run | **private**: carried out; details by DM |
| chuyên môn, GV, TA, other staff | read → run; others → **redirect** | run | run; multi/system → redirect | read → private; others → redirect (discreet) |
| parent, student, unknown | silent (an outsider's words may be passed on) | refuse | refuse | silent |

Staff ceilings: chuyên môn up to `multi`, GV and TA up to `class`, other staff `read`. Above the ceiling: refuse in
internal places, silent in family places. The table decides where and how; the action's `permission` still decides
whether, and the table never grants more.

## 7. Persona and conduct

Who Vinh is and how he talks is written in one place, the prompt `packages/ai/prompts/conversation.v1.md`: a capable young
colleague, short and plain, who tells the truth about what he can do. He calls himself "em" with staff and parents and
"thầy" with students, works out how to address people from their stored title, their name and how they talk, and answers in
the one language he was written to. Templates write `{{Me}}`, `{{me}}`, `{{You}}`, `{{you}}`, `{{myName}}` and the outbox fills
them in per reader (settings `persona`). "hướng dẫn" builds a guide from the action registry, filtered by role and place
(`commands/guide.ts`). Full rules and scenarios: [how Vinh behaves](design/2026-12-19-vinh-conduct.md). To try a
conversation without sending anything: `talk --file <script.json> [--live]` (AGENTS.md, Commands).

## 8. Data and storage

Everything lives under `<root>\data` (`C:\Linglot\data` on the PC):

- **SQLite** `db/linglot.sqlite`: directory (groups, roles), archive, outbox, commands and audit, asks, jobs and
  timers, settings overrides, feature modes, AI ledger, pack tables `p_linglot_*`, feature tables `f_<id>_*`.
  Migrations are additive only and a released one is never edited (CI compares with the last release).
- **Settings**: per scope, code defaults ← `packs/linglot/config/defaults.yaml` ← global override ← class override.
  Overrides are stored with who and why; the admin page edits only labelled fields (`page`, `confirm` with a typed
  word, or `readonly`). Machine-bound values (host kind, admin port, pinned control and test group ids, admins, test mode, backup
  copy folder) are in `config/machine.yaml`.
- **Secrets**: on Windows `secrets.enc`, DPAPI (LocalMachine) and an ACL for SYSTEM and Administrators only; on Linux
  `secrets.json` with AES-256-GCM, the key from `LINGLOT_SECRETS_KEY` or `config/secrets.key` (mode 0600; a key file in
  the same volume only protects a secrets file copied alone, the env key keeps it out of the volume but must not be
  lost). Keys: the AI key, Telegram token and chat id, an optional healthchecks URL, the Google service account.
  Secrets, their key, the admin token and the dashboard password are never packed into a backup or restored over.
- **Backups**: nightly at 02:30 without secrets, integrity-checked, optional encrypted copy to another folder,
  newest 30 kept. "Chuyển máy" moves a whole install.
- **Logs**: daily files under `logs/`, 90 days. Never message text, names or tokens: only listed event fields are
  logged and a sanitiser redacts the rest. Archive kept 365 days, media 120.
- **Alerts**: to Tri by Telegram and e-mail, and in the morning summary; critical ones also wait in `alerts/pending` when the database is
  down. `health.json` carries the heartbeat the launcher watches.

## 8a. Dashboard access and first-run setup

The dashboard (`packages/admin`) listens on `127.0.0.1:47800` by default. A browser signs in with the dashboard
password (scrypt, `config/admin-password`), getting a 30-day `HttpOnly; SameSite=Strict` session cookie (`Secure` over
https) whose CSRF value is bound to that session; changing the password ends every session. The desktop icon's token
link still works, but only from the machine itself (socket and Host both loopback), so an install is never locked out.
Sign-in limits, the chosen trade-off: password attempts share one token bucket (30 a minute, a burst of 10) and each
address (IPv6 by /64) has its own exponential backoff; during a flood the owner may have to reset instead. A forgotten
password is reset with a one-time code printed by `bot.mjs admin reset-password`, entered on a page that answers only
on the machine itself; on a server `admin set-password` sets one directly. While no control group is chosen, `/`
opens `/thiet-lap`, one page with four steps (Zalo QR, control group and first management, optional Telegram alerts,
optional password), reachable again from Cài đặt.

## 8b. Running on a server

The same bundle runs in Docker (`Dockerfile`, `docker-compose.yml`): `node:24-slim`, user `node`, one volume `/data`,
`HEALTHCHECK` on `/healthz`. Environment variables override `machine.yaml` (`LINGLOT_HOST=linux-docker`,
`LINGLOT_ADMIN_HOST`, `LINGLOT_ADMIN_PORT`, `LINGLOT_ADMIN_HOSTS`, `LINGLOT_TRUSTED_PROXIES`). The page binds beyond
loopback only once a password is stored (else it stays on 127.0.0.1 and raises an alert); `LINGLOT_ADMIN_PASSWORD` sets
the first one. Access from elsewhere goes through a reverse proxy with HTTPS. There is no launcher: the in-app updater is
off and the Maintenance page says to build or pull a new image; migrations run at start. CI builds the image, runs
`self-test` inside it and starts it once on a fresh volume.

## 9. Update and release flow

```
push to main ─► CI (Linux): npm run check, change note, released migrations unchanged
                  │ green
                  ▼
                Release (Windows): build the single-file bundle, self-test it, check it against the previous
                release's database, publish v<yyyy.m.d>-<build> (zip, SHA-256, manifest, notes from changes/,
                installer kit Linglot-CaiDat.zip)
                  │
                  ▼
                Launcher on the PC, every night at 03:00 (`updates.autoAt`; paused by `updates.auto`, skipped
                while a broadcast runs) or "Cập nhật bây giờ": download, verify, self-test, stop the bot, back up,
                migrate, switch `current.txt`, start, watch 5 minutes, roll back by itself if it does not run.
```

Job errors in the 24 hours after an update suggest "Quay lại bản trước". A red CI publishes nothing; a bad commit is
undone with `git revert`, which becomes a new release. The launcher restarts a crashed bot (5 s, 30 s, 2 min, then
every 10 min) and tells Telegram one line per update result.

## 10. How to add a feature

The full recipe is in [AGENTS.md, "Adding a feature"](../AGENTS.md); copy `packs/linglot/features/control-room/` or,
for anything on a timetable, `reminders/`. What makes an action callable, by command and in conversation:

| `ActionDef` field | Why |
|---|---|
| `permission` | Who may run it; the bus checks it on every run. `role:x`: the role held for every class, or for the action's class (a level's grant covers its classes); `role:x(own-class)`: for exactly the action's class; `role:x(any-class)`: held anywhere (only for the guide and reads whose handler filters) |
| `idempotencyKey` | From a nonce with a schema default, so a retry never runs twice (the model never fills it) |
| `description: { vi, en }` | What the AI reads to pick the action |
| `readOnly`, `noConfirm` | Only read-only `noConfirm` actions run without a read-back; leave unset when in doubt |
| `reach` | Where it may be asked for (section 6); unset derives it, on the safe side |
| `verbatim`, `grounded` | Words the read-back must hold letter for letter, and names that must come from the conversation |
| `examples` | Natural phrasings shown by the guide |
| `requiresApproval`, `describeVi` + `describeEn` | An approval in every mode, and what the approver reads |

Plus an intent (patterns in both languages, `label`, `example`, `triggers`), templates in `templates/<id>/vi/` and
`en/` with one shared `.sample.json`, written with persona tokens instead of "mình" or "bot", sent through
`ctx.send` only. Then `docs/features/<id>.md` from the template, the guides if people's behaviour changes, tests with
`createTestBot` (shadow, a restart, a simulated week), and a change note in `changes/`. Register the feature in
`packs/linglot/src/index.ts` before `classes-timetable`; it starts in `shadow`.

## 11. Running it on a development clone

A development clone never signs in to the production Zalo account. Use the fake channel:

```
npm ci
npm run check                                     # type-check, lint with boundary rules, all tests (what CI runs)
node apps/bot/dist/main.js simulate               # one day of the whole bot on the fake channel, temporary folder
node apps/bot/dist/main.js simulate --pilot       # the pilot week of one class, checked against the requirements
node apps/bot/dist/main.js self-test              # load every feature, render every template sample
node apps/bot/dist/main.js start --fake-channel   # the bot and its admin page, no Zalo
```

Where to read first in the code: `packages/core/src/pipeline/pipeline.ts` (a message's path),
`commands/bus.ts` and `commands/access.ts` (who may do what, where), `outbox/outbox.ts` and `outbox/dispatcher.ts`
(how anything reaches Zalo), `packages/runtime/src/compose.ts` (how it is wired), and
`packs/linglot/features/reminders/` (the smallest complete feature).

## 12. Roadmap

- **Phase 0, base platform: done.** Channel, outbox, commands, approvals, control room, admin page, installer, updates.
- **Phase 1, the weekly rhythm: done.** Timetables, staff, teacher checks, weekly plan, reminders, morning summary.
- **Easy setup and server-ready: done.** First-run setup page, dashboard password, Docker and Linux (sections 8a, 8b).
- **Phase 2, tracking: done.** Vinh in private groups, homework submission tracking, nudges, weekly statistics, sheet sync, natural-language answers.
- **Phase 3, grading** and **Phase 4, oversight: built** ([plan 3](plans/2026-12-20-phase-3-grading.md), [plan 4](plans/2026-12-20-phase-4-oversight.md)).
- **cô Hà's operating requirements (15/12/2026): built.** Groups by kind and the family switch, the class file as the truth,
  the week's fixed times, marking through the teachers, the new tables, K12 and web results, exams, fees, make-up lessons.
  Every class feature starts in drafts until the start switch; going live: [guide](huong-dan/bat-dau-chay-that.md). The plan itself
  is private and stays with Tri.
- **Phase 5, extras: later.** Onboarding, drafted homework, Zoom attendance ([contract](design/2026-12-18-zoom-attendance-integration.md)).

Open questions and what the build still needs from Tri and cô Hà: [plans/needs-from-tri.md](plans/needs-from-tri.md).
