# Linglot Assistant: base platform design

| | |
|---|---|
| Status | Draft v0.1, for Tri's review |
| Date | 18/12/2026 |
| Parent | [Project description and architecture](2026-12-18-linglot-assistant-design.md) (features, rules, open business questions) |
| Scope | Phase 0 only: the platform every feature runs on, how it is installed, updated, moved, and changed |

---

## 1. What the base must do

From Tri (18/12/2026):

1. **Top-down.** The base is designed and built first; features are added one by one
   afterwards, in the order of the center's processes.
2. **Portable.** It can be moved to another machine or a server and keep working. Parts of the
   work can be delivered on their own: a new feature is built on a branch, merged, and the
   running machine picks it up by updating.
3. **Easy for non-technical people.** Cô Hà runs and updates it. Install, start, update and
   "something is wrong" are each one double-click, in Vietnamese.
4. **Changeable through an AI agent.** Cô Hà has access to AI coding agents. When she asks one
   for a new feature or a change, the agent must follow a written, complete process:
   understand, document, build, test, review, release, explain. The repository tells it how.
5. **Not fragile.** A bad change, a failed update, a crash, a power cut or a Zalo hiccup must
   never leave the bot broken or silently wrong. The safe state is always "the last version
   that worked, with its data".

### Non-goals for the base
- Any Linglot feature beyond what is needed to prove the base works (§11, step 0h).
- Multi-tenant hosting for other businesses. The split into platform + pack makes it possible
  later; nothing is built for it now.
- A web dashboard beyond the small local admin page (§8).

---

## 2. Approach (picked by Tri)

| | Approach | Verdict |
|---|---|---|
| A | One app in a portable folder | Rejected: Linglot rules mixed into platform code; features hard to ship or test alone. |
| **B** | **Platform packages + a Linglot pack; native Windows service by default, Docker optional for a server** | **Picked.** |
| C | Single .exe | Rejected: native modules (image processing, SQLite) make it fragile; Windows only. |

**Why native Windows by default (my call):** on a home PC, Docker Desktop needs hardware
virtualization, WSL and its own updates, and fails in ways cô Hà cannot fix. Node.js on
Windows with prebuilt modules installs with one script. The same code builds a Docker image
for a Linux server if Q12 (where it runs) ends up being a VPS.

---

## 3. Repository layout

npm workspaces, TypeScript (strict), one lockfile.

```
Linglot-Automated/
  AGENTS.md                       rules for any AI agent working in this repo (§9)
  README.md                       what this is, links to the guides
  CHANGELOG.md                    plain-Vietnamese list of what changed, per version
  Cai dat.cmd                     one-click install   (Windows)
  Cap nhat.cmd                    one-click update    (Windows)
  Bang dieu khien.cmd             opens the admin page
  packages/
    core/                         the platform; knows nothing about Linglot
    channel-zalo/                 the only code that imports zca-js
    ai/                           AI gateway (ported from zalo-bot/ai.mjs), tiers, schemas, cost ledger
    admin/                        local admin page (status, QR sign-in, features, keys, backups, update)
    testkit/                      fake channel, fake clock, fake AI, simulation harness, assertions
  packs/
    linglot/                      everything specific to Linglot
      features/<id>/              one folder per feature (§5)
      config/defaults.yaml        rules, times, thresholds, each with `source:`
      templates/vi/ templates/en/ every message the bot can send
      directory/                  how class groups and student groups are recognised (§6.3)
  apps/
    bot/                          the program that runs: wires core + channel + ai + pack; CLI (§7.4)
  tools/
    windows/                      install.ps1, update.ps1, service wrapper config
    docker/                       Dockerfile, compose file (server option)
  docs/
    design/                       design documents (this file)
    reference/                    the center's source rules
    features/                     one page per feature: what it does, for whom, when (§9.3)
    huong-dan/                    guides for people, in Vietnamese (§10)
  zalo-bot/                       the prototype; removed when step 0c replaces it
```

**Boundaries are enforced, not hoped for.** A lint rule and a test fail the build if:
`packs/` imports `zca-js` or anything inside `channel-zalo/`; `core/` imports from `packs/`;
a feature imports another feature directly (features talk through core services and events).

---

## 4. Core: the contracts features rely on

The core is the frozen part. Features depend only on these interfaces, so the core can be
improved without touching features, and a feature can be added without touching the core.

### 4.1 Channel
```ts
interface Channel {
  start(onEvent: (e: IncomingEvent) => void): Promise<void>;
  send(msg: OutgoingMessage): Promise<SentRef>;            // only the outbox calls this
  react(ref: MessageRef, emoji: string): Promise<void>;
  listGroups(): Promise<GroupInfo[]>;                       // id, name, members
  groupMembers(groupId: string): Promise<MemberInfo[]>;
  downloadMedia(att: AttachmentRef): Promise<LocalFile>;
  status(): ChannelStatus;                                  // connected, since, account
}
```
Two implementations: `channel-zalo` (real) and `testkit` (fake). Both must pass the same
**channel contract test suite**; the real one runs it read-only against the live account
(`check` command), the fake one in CI.

### 4.2 Feature manifest
```ts
export default defineFeature({
  id: "weekly-stats",
  version: "1.0.0",
  title: { vi: "Thống kê bài tập tuần", en: "Weekly homework stats" },
  source: ["Điều 14.4", "Điều 16"],             // where the rule comes from
  config: z.object({ postAt: zTime, ... }),      // validated at start-up
  defaultMode: "shadow",                         // a new feature can never start in auto
  actions:   [postWeeklyStats, ...],             // things that change something
  observers: [watchStaffPosts, ...],             // react to events silently
  jobs:      [{ id: "post", schedule: cfg => weekly("Mon", cfg.postAt) }],
  workflows: [approvalFlow, ...],
  templates: "./templates",
  migrations: "./migrations",
});
```
The **plugin host** loads every feature listed as enabled in config, validates its config,
runs its migrations, registers its actions, observers and jobs, and refuses to start the
feature (not the bot) if anything is invalid, reporting why in Vietnamese.

### 4.3 Action
```ts
defineAction({
  id: "stats.postWeekly",
  args: z.object({ classId: zClassId, week: zIsoWeek }),
  permission: ["scheduler", "role:bql", "role:gv(own-class)"],
  idempotencyKey: a => `stats.postWeekly:${a.classId}:${a.week}`,
  async run(ctx, args) { ... }                   // ctx: send, db, ai, ask, log, clock, config
})
```
The command bus is the only way to run an action: permission → feature mode
(`off | shadow | confirm | auto`) → idempotency → run inside an error boundary → audit.

### 4.4 The context a feature gets (`ctx`)
| Service | What it gives | Guarantees |
|---|---|---|
| `ctx.send` | queue a message (text, images, file) to a thread | goes through outbox, rate limits, quiet hours, shadow mode; never sends directly |
| `ctx.broadcast` | the same message to many threads | staged one thread after another at the broadcast pace (§6.4) |
| `ctx.db` | the feature's own tables + read access to core tables | feature tables are prefixed with its id; migrations versioned |
| `ctx.ai` | `extract(schema, input)`, `write(template, data)`, `classify(options, input)` | schema-validated output, cost recorded, provider fallback |
| `ctx.ask` | ask a person and wait (escalation/approval) | persisted; survives restarts; timeouts and reminders |
| `ctx.directory` | people, roles, classes, groups, students, parents | from the registry (§6.3) |
| `ctx.schedule` | one-off and repeating jobs | persisted; catch-up rules |
| `ctx.log`, `ctx.audit` | structured logging with the current correlation ID | – |
| `ctx.clock` | current time (fake in tests) | features never call `Date.now()` directly (lint rule) |
| `ctx.config` | this feature's validated config | read-only at run time |

### 4.5 Events inside the bot
Core publishes typed events (`message.received`, `group.renamed`, `member.joined`,
`action.done`, `workflow.finished`, `channel.disconnected`, ...). Features subscribe; this is
how features cooperate without importing each other (e.g. "submissions" emits
`submission.recorded`, "weekly-stats" listens).

---

## 5. A feature, end to end

```
packs/linglot/features/weekly-stats/
  index.ts                manifest (§4.2)
  actions.ts  jobs.ts  observers.ts
  templates/vi/post.md  templates/en/post.md
  migrations/001_init.sql
  weekly-stats.test.ts    unit + feature tests with the testkit
  simulation.test.ts      the feature inside a simulated week
docs/features/weekly-stats.md   what it does, for whom, when, which rule, which messages
```
Adding a feature never edits `core/`. If a feature needs something the core does not offer,
that is a core change: separate branch, separate review, core version bump (§9.2).

---

## 6. Base services in detail

### 6.1 Storage
- SQLite (better-sqlite3, prebuilt for Windows and Linux) in WAL mode, one file.
- Migrations per package and per feature, forward-only, run at start **after an automatic
  backup**. A failed migration restores the backup and keeps the previous version (§7.3).
- Nightly backup (DB + config + Zalo session) to `data/backups/`, last 30 kept; optional
  second copy to a folder Tri chooses (OneDrive/Google Drive folder, USB).
- Nightly `PRAGMA integrity_check`; failure → alert + restore offer on the admin page.

### 6.2 Configuration
Layered, later wins: pack defaults (`packs/linglot/config/defaults.yaml`, in git) →
machine settings (`data/config/local.yaml`, not in git) → environment variables.
Secrets (AI keys, Google key) live only in `data/config/secrets.env`, entered through the
admin page, never in git, never in logs. The whole config is validated with zod at start-up;
an invalid value stops start-up with a plain message: *"Giờ đăng thống kê (stats.postAt =
'25:00') không hợp lệ. Sửa trong Bảng điều khiển → Cài đặt."*

### 6.3 Directory and group registry
Generic in core (people, roles, groups, memberships, confidence, evidence); Linglot's
recognition rules in the pack:
- **Student sheet** (Google Sheet or CSV): class, student name, optional parent names/phones.
  Imported on change; a diff is shown before it is applied.
- **Group matching**: group name → class + student using the pack's patterns (`<Lớp> NHÓM
  CHÍNH`, `<Lớp>. <Tên HS>`), fuzzy name match against the sheet (accents, nicknames,
  order). Each match has a confidence. Confident matches apply; unsure ones go to a
  "cần xác nhận" list in the control room and admin page.
- **Renames and new groups** are detected from events and a periodic sync (every 6 h and at
  start), so the registry never drifts silently.
- **Who is who inside a private group**: student vs parent is inferred from display name,
  how they write ("con", "mẹ", "cô ơi", "ạ") and who posts homework. Stored with evidence and
  confidence; corrected by staff with one reply; a confirmed answer is never overwritten by a
  guess.

### 6.4 Outbox, rate limits and broadcasts
- Every send is a row first (`queued → sending → sent | failed | skipped`), so a crash never
  loses or repeats a message (idempotency key per send).
- Limits from the parent design (§6.11) are config: global per minute/day, per-thread
  spacing, quiet hours, jitter, priorities.
- **Broadcast** (Tri's rule): a message for many groups becomes one queued item per group,
  released one after another with a minimum gap (default 45–90 s, random), lowest priority
  after deadline-bound posts. The requester gets a progress line ("đã gửi 6/15 nhóm") and can
  cancel the rest. A broadcast to more than N groups (default 5) needs BQL confirmation.
- Shadow mode: the item is rendered and posted to the control room as "sẽ gửi", not sent.

### 6.5 Scheduler, workflows, escalation
As in the parent design §6.5, §6.6, §6.12: jobs and workflows are DB rows; catch-up windows;
everything keyed and resumable after a restart.

### 6.6 AI gateway
Ported from `zalo-bot/ai.mjs` with its tests, plus tiers, schema-validated output, prompt
files with versions, a cost ledger with caps, and a **circuit breaker** per provider (a
failing provider is skipped for a cool-down instead of slowing every call).

### 6.7 Logging and health
- pino JSON lines in `data/logs/`, daily files, 90 days.
- Correlation ID through every event, action, AI call and send.
- Heartbeat every minute to `data/health.json`; the service wrapper restarts the bot if the
  heartbeat stops for 3 minutes.
- After any restart the bot reports downtime and skipped steps to the control room.
- `doctor` command (§7.4) checks everything a person would otherwise have to check by hand.

### 6.8 Degrading gracefully
| If this fails | The bot keeps doing | And it |
|---|---|---|
| AI providers | scheduled posts, reminders, tracking that needs no AI | queues AI work, tells the control room |
| Google Sheets | everything | queues sheet writes, retries, tells BQL if > 1 day behind |
| Zalo connection | nothing outward | retries with back-off; after 5 min alerts via the admin page and the second channel (§6.9) |
| One feature crashes | every other feature | disables only that feature's failing job after 3 errors, alerts |
| Disk nearly full | sends | stops storing new media, alerts |

### 6.9 A second alert channel
When Zalo itself is down, the bot cannot tell anyone through Zalo. The base supports one
backup channel for alerts only: e-mail (SMTP) to Tri, or a Telegram bot. Off by default;
Tri picks one (Q-B4).

---

## 7. Install, run, update, move

### 7.1 Folder layout on the machine
```
C:\Linglot\
  app\                    the git checkout the service runs (never edited by hand or by agents)
  data\                   everything that belongs to this machine
    config\ local.yaml, secrets.env
    db\ linglot.sqlite
    zalo\ session.json
    media\  logs\  backups\
  previous\               the last version that worked (for rollback)
```
Agents and Tri develop in a **separate clone** (e.g. `D:\Linglot-Automated`), never in
`C:\Linglot\app`. The running bot changes only through the update script.

### 7.2 Install (`Cai dat.cmd`, double-click)
1. Checks Windows version, disk space, internet.
2. Installs Node.js LTS (pinned major) and Git with `winget` if missing.
3. Clones the `release` branch into `C:\Linglot\app`, runs `npm ci --omit=dev`, builds.
4. Creates `data\` from templates.
5. Registers the Windows service "Linglot Assistant" (WinSW wrapper: starts at boot,
   restarts on failure). Asks for administrator permission once.
6. Opens the admin page: enter AI key, Google key, scan the Zalo QR. Done.
Every step prints what it is doing in Vietnamese and writes `data\logs\install.log`. Re-running
it is safe (it repairs instead of duplicating).

### 7.3 Update (`Cap nhat.cmd`, or the button on the admin page): never leaves the bot broken
1. Fetches the `release` branch. Nothing new → "Đã là bản mới nhất".
2. Shows the CHANGELOG entries since the running version, in plain Vietnamese.
3. Backs up `data\` (DB, config, session).
4. Prepares the new version **next to** the running one (`C:\Linglot\next`), `npm ci`, build.
5. Checks it before switching: config validation against this machine's `data\`, migrations
   on a **copy** of the DB, the offline test suite, `doctor --offline`.
6. Only if all pass: stop service → move `app` to `previous`, `next` to `app` → run
   migrations → start → watch health for 3 minutes.
7. If any step fails, or health is bad after the switch: put `previous` back, restore the DB
   backup, start the old version, and explain what happened ("Bản cập nhật 1.4.0 chưa cài
   được vì ... Bot vẫn chạy bản 1.3.2."). The failure is logged for Tri.
8. `Quay lai ban truoc` (rollback) is also one button.

### 7.4 Command line (`apps/bot`), used by scripts and agents
| Command | What it does |
|---|---|
| `start` | run the bot |
| `start --dry-run` | run everything, send nothing (all sends go to the log and control room) |
| `check` | read-only live check: Zalo sign-in, groups, registry matches, Sheets, AI keys |
| `doctor [--offline]` | every health check with plain-language results and fixes |
| `backup` / `restore <file>` | one archive with DB, config, session (and media if asked) |
| `migrate --dry-run` | show what migrations would do on a copy |
| `features` | list features, versions, modes |
| `simulate --weeks 2` | run the simulation harness against the current config |

### 7.5 Moving to another machine or a server
1. Old machine: admin page → Sao lưu (backup) → one file.
2. New machine: `Cai dat.cmd` (or `docker compose up` on a server) → Khôi phục (restore) → the
   file.
3. Stop the old one first (only one bot may run per Zalo account; a lock in the session
   folder and the Zalo session itself enforce this).
4. Zalo may ask for a new QR sign-in from a new device or IP: have the account's phone ready.
A written checklist lives in `docs/huong-dan/chuyen-may.md`.

### 7.6 Server option
The same build as a Docker image with one volume for `data/`. Used only if Q12 picks a VPS
(a Vietnamese IP is preferred for Zalo).

---

## 8. Admin page (local)

Served on `http://127.0.0.1:<port>` only, so it is reachable just from the bot's machine.
Vietnamese, large text, five screens:
1. **Trạng thái**: green/red lights for Zalo, AI, Google, queue, last message sent, last
   backup, version; one sentence on anything red and what to do.
2. **Đăng nhập Zalo**: the QR when a sign-in is needed.
3. **Tính năng**: each feature with its plain description, its mode (tắt / nháp / cần duyệt /
   tự động) and a switch. Moving to "tự động" asks for confirmation and is logged.
4. **Cài đặt**: keys and machine settings, validated as they are typed.
5. **Bảo trì**: update, rollback, backup, restore, recent errors, "gửi báo cáo lỗi cho Tri"
   (bundles the last logs, without message text or secrets).

---

## 9. Changing the bot through an AI agent

### 9.1 Release flow
```
feature/<name> branch ──PR──► main ──(tag vX.Y.Z)──► release ──► machines update from here
                     CI must pass        CI + simulation pass
```
- **CI** (GitHub Actions, Windows and Linux): type-check, lint (including the boundary
  rules), unit, feature, workflow and simulation tests, template checks, migration test on a
  sample DB, install-script smoke test on Windows.
- `main` is protected: no direct pushes, CI required.
- `release` moves only to a tagged version that passed CI on `main`.
- Machines only ever install from `release`.

### 9.2 Two lanes for changes
| Lane | Examples | Who can take it to release |
|---|---|---|
| **Content** | message wording, reminder times, thresholds in config, a new template, turning a feature's mode | cô Hà's agent, after CI passes; ships in the mode the feature already has |
| **Code** | a new feature, changed feature logic, anything in `packages/` | needs Tri's review on the PR before merge (Q-B2) |

### 9.3 `AGENTS.md`: the process every agent follows
The file at the repo root, written for agents, with this mandatory process for any request
from a person:

1. **Understand.** Restate the request in plain Vietnamese and get the requester's "đúng
   rồi" before touching anything. Ask one question at a time; never guess business rules.
2. **Trace to the rules.** Find the article in `docs/reference/` it relates to. If it is a
   new rule, add it there first, marked with the date and who asked.
3. **Document first.** Create or update `docs/features/<id>.md` from the template: purpose,
   who it serves, when it runs, messages (exact Vietnamese text), approvals, what can go
   wrong, how to switch it off.
4. **Stay in the lane.** Content changes: config and templates only. Code: only inside
   `packs/linglot/` unless the core truly lacks something; then stop and tell Tri.
5. **Test.** Add tests for the new behaviour, including a simulated week. `npm run check`
   (everything CI runs) must pass locally before a PR.
6. **Ship safely.** New features start in `shadow`. Never set a feature to `auto` in a PR.
7. **Record.** Version bump, CHANGELOG entry in plain Vietnamese, PR with the checklist filled.
8. **Explain.** Tell the requester in plain words what changed, how to update
   (`Cap nhat.cmd`), what they will see in shadow mode, and how to turn it on after a week.

Never, under any circumstances: edit `C:\Linglot\app` or `data\`; read or print secrets or
the Zalo session; send real Zalo messages while testing (use the testkit; live checks are
read-only); push to `main` or `release` directly; disable tests or lint rules to make CI pass;
add a dependency without saying why in the PR.

The repo also carries `.github/pull_request_template.md` with the same checklist, and
`docs/features/_template.md`.

---

## 10. Guides for people (`docs/huong-dan/`, Vietnamese)

| File | For | Content |
|---|---|---|
| `cai-dat.md` | whoever installs | requirements, double-click install, first QR sign-in, keys, checking it works |
| `su-dung.md` | cô Hà | the control room, daily digest, approving, commands with examples, switching features |
| `cap-nhat.md` | cô Hà | updating, reading what changed, rolling back |
| `su-co.md` | cô Hà | "bot im lặng", "đèn đỏ Zalo", "cần quét QR", "cập nhật lỗi": what to do for each |
| `yeu-cau-tinh-nang.md` | cô Hà | how to ask an agent for a change, what it will ask her, what she will get back |
| `chuyen-may.md` | Tri | moving machines or to a server |

Guides are part of "done": a feature or base change without its guide update fails review.

---

## 11. Building the base (Phase 0), in order

| Step | Delivers | Done when |
|---|---|---|
| 0a | Workspace skeleton, TypeScript, lint with boundary rules, vitest, CI on Windows + Linux, AGENTS.md first version, PR template | CI green on an empty skeleton; a forbidden import fails CI |
| 0b | Core: config loader, storage + migrations + backups, logging, clock, events, directory model | unit tests; migration and backup/restore tests |
| 0c | Channel contract; fake channel; Zalo channel (port of the prototype's sign-in and listener); outbox with limits and broadcast | contract suite passes on fake; `check` passes read-only on the live account; prototype retired |
| 0d | Command bus, permissions, modes, plugin host, scheduler, workflows (approval, escalation) | restart-in-the-middle tests; idempotency tests |
| 0e | AI gateway port + tiers, schemas, circuit breakers, cost ledger | the prototype's 13 checks ported and passing, plus new ones |
| 0f | CLI (`start`, `check`, `doctor`, `backup`, `restore`, `features`, `simulate`); admin page | each command tested; admin page usable at 125% Windows scaling |
| 0g | `Cai dat.cmd`, `Cap nhat.cmd`, rollback, Windows service; guides in `docs/huong-dan/` | update-and-rollback test passes on a clean Windows VM: a deliberately broken release is refused and the old version keeps running |
| 0h | Two proving features: **group registry** (needed by everything) and **control-room basics** (status, "bot đã gửi gì hôm nay?", broadcast command) | both run a week on the live account in shadow mode with no unplanned restart |

---

## 12. Robustness checklist (each is tested)

- One bot per Zalo account (lock file + session check).
- Crash at any point → restart resumes without loss or duplicates (outbox, jobs, workflows).
- Power cut during a DB write → WAL recovers; integrity check at start.
- Power cut during an update → the next start finds `next`/`previous` and completes or rolls back.
- Bad config → feature or bot refuses to start with a plain message; old config kept.
- Clock wrong (drift > 2 min) → warning; scheduled posts wait for a sane clock.
- Exact versions: `package-lock.json`, zca-js pinned exactly, Node major pinned in `engines`.
- Dependency updates only through a PR that runs the full suite.
- No feature can send without the outbox, run AI without the gateway, or touch another
  feature's tables (lint + runtime checks).

---

## 13. Open questions for the base

1. **Q-B1 Agent instructions file.** Your machine-wide rule says no file is named after an AI.
   I used `AGENTS.md`, which several agents read. Claude Code reads `CLAUDE.md`. May the repo
   have a one-line `CLAUDE.md` that only says "read AGENTS.md", or should it stay AGENTS.md
   only?
2. **Q-B2 Who approves code changes** that cô Hà's agent makes (§9.2): you review every code
   PR, or may her agent merge when CI passes for some kinds of change?
3. **Q-B3 The machine.** Which PC will run it (always on, Windows 10/11, who restarts it after
   a power cut)? If no PC can stay on, a small VPS in Vietnam with the Docker option.
4. **Q-B4 Backup alert channel** when Zalo is down: e-mail, Telegram, or none.
5. **Q-B5 Where cô Hà's agent runs.** On the same PC as the bot (fine, with the separate
   clone of §7.1) or on another machine?
