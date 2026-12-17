# Linglot Assistant: base platform design

| | |
|---|---|
| Status | Draft v0.2 (after an independent builder check), for Tri's review |
| Date | 18/12/2026 |
| Parent | [Project description and architecture](2026-12-18-linglot-assistant-design.md) (features, rules, open business questions) |
| Scope | Phase 0 only: the platform every feature runs on, and how it is installed, updated, moved and changed |

---

## 1. What the base must do

From Tri (18/12/2026):

1. **Top-down.** The base is designed and built first; features are added one by one
   afterwards, in the order of the center's processes.
2. **Portable.** It can be moved to another machine or a server and keep working. Work is
   delivered in parts: a feature is built on a branch, merged, released, and the running
   machine picks it up by updating.
3. **Easy for non-technical people.** Cô Hà runs and updates it. Install, update, "open the
   control panel" and "something is wrong" are each one double-click or one button, in
   Vietnamese.
4. **Changeable through an AI agent.** When cô Hà asks an agent for a change, the agent
   follows a written, complete process: understand, document, build, test, review, release,
   explain. The repository tells it how (§9).
5. **Not fragile.** A bad change, a failed update, a crash, a power cut or a Zalo hiccup never
   leaves the bot broken or silently wrong. The safe state is always "the last version that
   worked, with its data".

### Non-goals for the base
- Linglot features beyond the two that prove the base works (§11, step 0h).
- Hosting for other businesses. The platform/pack split makes it possible later; nothing is
  built for it now.
- A web dashboard beyond the small local admin page (§8). Remote access is a separate decision
  (Q-B4).

---

## 2. Approach (picked by Tri)

| | Approach | Verdict |
|---|---|---|
| A | One app in a portable folder | Rejected: Linglot rules mixed into platform code; features hard to ship or test alone. |
| **B** | **Platform packages + a Linglot pack; prebuilt release bundles; native Windows service by default; Docker optional for a server** | **Picked.** |
| C | Single .exe | Rejected: native modules (image processing, SQLite) make it fragile; Windows only. |

**My calls inside B, with reasons:**
- **Native Windows, not Docker Desktop**, on a home PC: Docker Desktop needs hardware
  virtualization, WSL and its own updates, and fails in ways cô Hà cannot fix.
- **The machine never builds code.** CI builds a release bundle (compiled JavaScript,
  production dependencies with their Windows native modules, checksums). The machine only
  downloads, verifies and switches. No Git, no compiler, no npm on cô Hà's PC.
- **A private, pinned Node.js** lives inside the install folder. Nothing else on the PC
  (winget, another program, Windows updates) can change it, so native modules never break
  after a reboot.

---

## 3. Repository layout

npm workspaces, TypeScript (strict), one lockfile.

```
Linglot-Automated/
  AGENTS.md                       rules for any AI agent working in this repo (§9.3)
  README.md                       what this is, links to the guides
  CHANGELOG.md                    plain-Vietnamese list of what changed, per version
  .gitattributes                  line endings and encodings for Windows scripts (§7.7)
  packages/
    core/                         the platform; knows nothing about Linglot
    channel-zalo/                 the only code that imports zca-js
    ai/                           AI gateway (ported from zalo-bot/ai.mjs), tiers, schemas, cost ledger
    admin/                        local admin page (§8)
    testkit/                      fake channel, fake clock, fake AI, simulation harness, assertions
  packs/
    linglot/                      everything specific to Linglot
      features/<id>/              one folder per feature (§5)
      config/defaults.yaml        rules, times, thresholds, each with `source:`
      templates/vi/ templates/en/ every message the bot can send
      directory/                  how class groups and student groups are recognised (§6.3)
  apps/
    bot/                          the program: wires core + channel + ai + pack; CLI (§7.6)
    launcher/                     small, stable supervisor and updater (§7.1); changes rarely
  installer/
    windows/                      setup script, service wrapper config, shortcuts
    docker/                       Dockerfile, compose file (server option)
  docs/
    design/  reference/  features/  huong-dan/
  zalo-bot/                       the prototype; removed when step 0c replaces it
```

**Boundaries are enforced, not hoped for.** Lint rules and a test fail the build if:
`packs/` imports `zca-js` or anything inside `channel-zalo/`; `core/` imports from `packs/`;
a feature imports another feature; a feature calls `Date.now()`/`new Date()` instead of
`ctx.clock`; anything outside the outbox calls `channel.send`.

---

## 4. Core: the contracts features rely on

The core is the frozen part. Features depend only on these interfaces, so the core can
improve without touching features, and a feature can be added without touching the core.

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
Two implementations, `channel-zalo` (real) and `testkit` (fake), pass the same **channel
contract suite**. The real one runs it in two modes: read-only against the production
account (through the running service, §7.6), and full, including sends and reactions,
against the **staging account and test group** (Q-B3).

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
The **plugin host** loads enabled features, validates their config, runs their migrations,
registers actions, observers and jobs, and refuses to start a broken feature (not the bot),
reporting why in Vietnamese.

### 4.3 Action
```ts
defineAction({
  id: "stats.postWeekly",
  args: z.object({ classId: zClassId, week: zIsoWeek }),
  permission: ["scheduler", "role:bql", "role:gv(own-class)"],
  idempotencyKey: a => `stats.postWeekly:${a.classId}:${a.week}`,
  async run(ctx, args) { ... }
})
```
The command bus is the only way to run an action: permission → feature mode
(`off | shadow | confirm | auto`) → idempotency → run inside an error boundary → audit.

### 4.4 The context a feature gets (`ctx`)
| Service | What it gives | Guarantees |
|---|---|---|
| `ctx.send` | queue a message (text, images, file) to a thread | outbox only: rate limits, quiet hours, shadow mode |
| `ctx.broadcast` | one message to many threads | staged one thread after another (§6.4) |
| `ctx.db` | the feature's own tables + read access to core tables | prefixed tables; versioned migrations (§6.1) |
| `ctx.ai` | `extract(schema, input)`, `write(template, data)`, `classify(options, input)` | schema-validated, cost recorded, fallback, circuit breaker |
| `ctx.ask` | ask a person and wait (escalation/approval) | persisted; survives restarts; reminders and timeouts |
| `ctx.directory` | people, roles, classes, groups, students, parents | from the registry (§6.3) |
| `ctx.schedule` | one-off and repeating jobs | persisted; catch-up rules |
| `ctx.settings` | this feature's effective settings | defaults from git + runtime overrides (§6.2) |
| `ctx.log`, `ctx.audit` | structured logging with the current correlation ID | – |
| `ctx.clock` | current time (fake in tests) | the only clock features may use |

### 4.5 Events inside the bot
Core publishes typed events (`message.received`, `group.renamed`, `member.joined`,
`action.done`, `workflow.finished`, `channel.disconnected`, ...). Features cooperate through
events, never by importing each other.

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
Adding a feature never edits `core/`. If a feature needs something the core lacks, that is a
core change: its own branch, Tri's review, core version bump (§9.2).

---

## 6. Base services

### 6.1 Storage and migrations
- SQLite (better-sqlite3) in WAL mode, one file.
- **Migrations are additive within a release** (new tables, new nullable columns, new
  indexes). Anything that removes or reshapes data ships one release later, after the
  previous release no longer needs the old shape. So **the previous version can always run on
  the current database**, and rolling back never means restoring an old DB.
- Before each migration run: automatic backup. The backup is restored **only** if the
  migration itself fails, before the new version has started.
- Nightly backup (§6.10) and nightly `PRAGMA integrity_check` (failure → alert + restore offer).

### 6.2 Settings: one owner for every value
| Kind of value | Lives in | Changed by | Example |
|---|---|---|---|
| Defaults (rules, times, thresholds, templates) | `packs/linglot/config/`, git | a PR (content lane, §9.2) | Friday table at 19:00 |
| Runtime overrides | DB table `settings_override`, with who/when/why | admin page, control-room commands | "B1.7: Friday table at 19:30" |
| Feature modes | DB, runtime only | admin page, control room (BQL/admin) | weekly-stats → `confirm` |
| Timetables, classes, people | DB, imported from the student sheet and changed at runtime | sheet import, control-room commands | "B1.7 chuyển sang thứ 3, 5" |
| Machine settings | `data/config/machine.yaml` | installer, admin page | admin page port, backup folder |
| Secrets | `data/config/secrets.enc` (encrypted with Windows DPAPI, machine scope) | admin page only | AI keys, Google key |

Rules: a PR may change defaults and a new feature's `defaultMode`, never a running feature's
mode. Wherever an override hides a default, the admin page shows it ("đang dùng giá trị
riêng: 19:30, mặc định 19:00 – đặt lại?"), and an update that changes a default which is
overridden on this machine says so in its notes. Every value is validated (zod) when it is
set and at start-up; an invalid one is refused with a plain message.

### 6.3 Directory and group registry
Generic in core (people, roles, groups, memberships, confidence, evidence); Linglot's
recognition rules in the pack:
- **Student sheet** (Google Sheet or CSV): class, student name, optional parents. Imported on
  change; the diff is shown before it is applied.
- **Group matching**: group name → class + student using the pack's patterns
  (`<Lớp> NHÓM CHÍNH`, `<Lớp>. <Tên HS>`), fuzzy name matching against the sheet (accents,
  nicknames, word order), with a confidence. Confident matches apply; unsure ones go to a
  "cần xác nhận" list (admin page and the daily digest).
- **Renames and new groups** are caught from events and a sync every 6 h and at start.
- **Student or parent** inside a private group: inferred from display names, how they write
  ("con", "mẹ", "cô ơi", "ạ") and who posts homework; stored with evidence and confidence;
  staff correct it with one reply; a confirmed answer is never overwritten by a guess.

### 6.4 Outbox, limits, broadcasts and shadow drafts
- Every send is a row first (`queued → sending → sent | failed | skipped`) with an
  idempotency key, so a crash never loses or repeats a message.
- Limits from the parent design (§6.11) are settings: global per minute/day, per-thread
  spacing, quiet hours, jitter, priorities.
- **Broadcast** (Tri's rule): one queued item per group, released one after another with a
  random 45–90 s gap, below deadline-bound posts in priority. The requester sees progress
  ("đã gửi 6/15 nhóm") and can cancel the rest. More than 5 groups needs BQL confirmation.
- **Shadow drafts do not use Zalo sends.** They are listed on the admin page ("Bản nháp")
  and summarised in **one** control-room message per day (what the bot would have sent, by
  class, with a link to the admin page for the full text). So shadow weeks cost no send budget
  and do not flood cô Hà.

### 6.5 Scheduler, workflows, escalation
As in the parent design §6.5, §6.6, §6.12: jobs and workflows are DB rows with catch-up
windows; everything is keyed and resumable after a restart.

### 6.6 AI gateway
Ported from `zalo-bot/ai.mjs` with its tests, plus tiers, schema-validated output, versioned
prompt files, a cost ledger with caps, and a circuit breaker per provider.

### 6.7 Logging and health
- pino JSON lines in `data/logs/`, daily files, kept 90 days. Correlation ID through every
  event, action, AI call and send. No message text and no secrets in log files.
- The bot writes a heartbeat every 30 s. The **launcher** (§7.1) watches it and restarts the
  bot if it stops for 3 minutes. The Windows service wrapper restarts the launcher if it exits.
- After any restart the bot reports downtime and skipped steps in the next digest.
- `doctor` checks everything a person would otherwise check by hand.

### 6.8 Degrading gracefully
| If this fails | The bot keeps doing | And it |
|---|---|---|
| AI providers | scheduled posts, reminders, tracking that needs no AI | queues AI work, says so |
| Google Sheets | everything | queues sheet writes, retries, tells BQL if more than a day behind |
| Zalo connection | nothing outward | retries with back-off; alerts on the admin page and the backup alert channel (§6.9) |
| Zalo session taken over twice in 10 min | – | stops listening and alerts "có một phiên Zalo khác đang chạy" (another bot or a browser), instead of fighting it |
| One feature keeps erroring | every other feature | pauses that feature's failing job after 3 errors, alerts |
| Disk nearly full | sends | stops storing new media, alerts |

### 6.9 Backup alert channel
When Zalo is down the bot cannot use Zalo to say so. The base supports one backup channel
for alerts only (e-mail via SMTP or a Telegram bot), off by default; Tri picks (Q-B5).

### 6.10 Backups
- Local, nightly: DB, settings, Zalo session, encrypted secrets → `data/backups/`, last 30.
- **Off-site copy (OneDrive/Google Drive folder, USB) is off by default.** When turned on it
  is encrypted with a passphrase chosen at setup and written on a paper recovery sheet kept
  by cô Hà and Tri. Without the passphrase a lost USB stick reveals nothing; with it, a
  restore on a new machine works. This keeps the parent design's §9.4 (children's data stays
  with the center).

---

## 7. Install, run, update, move

### 7.1 Folders on the machine
```
C:\Linglot\
  bin\                     stable part, replaced only by a launcher update (rare)
    node\                  private, pinned Node.js (checksum-verified)
    launcher\              supervisor + updater (apps/launcher)
    service\               Windows service wrapper (WinSW) + its config
  versions\
    1.3.2\  1.4.0\         unpacked release bundles; the last 3 are kept
  current.txt              the version to run ("1.4.0"); written atomically
  data\                    everything that belongs to this machine (§6.2, §6.10)
    config\  db\  zalo\  media\  logs\  backups\  drafts\
```
- **No folder is ever renamed.** Switching versions means writing `current.txt` (to a temp
  file, then an atomic replace). After a power cut it names either the old or the new
  version, both complete on disk, so the next start always works.
- The launcher and updater live in `bin\`, outside the versions they manage, so an update
  never moves the code that is doing the update.
- `data\` is readable only by the service account and administrators.
- Agents and Tri develop in a separate clone (e.g. `D:\Linglot-Automated`), never under
  `C:\Linglot\`.

### 7.2 Release bundles
CI builds, on each release tag: `linglot-<version>-win-x64.zip` (compiled code, production
`node_modules` with Windows native modules, the pack, templates, migrations, a manifest with
the minimum launcher version) plus its SHA-256, and a Linux image for the server option.
Where the machine downloads them from is Q-B2.

### 7.3 Install (one double-click)
Tri (or whoever installs) gives cô Hà one zip: `Linglot-CaiDat.zip`. Inside, one file:
`Cai dat Linglot.cmd`. It:
1. Explains what it will do and asks for administrator permission **once** (to create the
   service).
2. Unpacks the private Node and the launcher into `C:\Linglot\bin\`; downloads the latest
   release bundle; verifies the checksum.
3. Creates `data\`, locks down its permissions, registers the service "Linglot Assistant"
   (starts at boot, restarts on failure), and sets the PC's power plan so it never sleeps
   while on mains power (Q-B4 covers BIOS and Windows Update hours).
4. Puts three shortcuts on the desktop: **Bảng điều khiển Linglot**, **Cập nhật Linglot**,
   **Báo lỗi cho Tri**.
5. Opens the admin page: enter keys, scan the Zalo QR (§8). Done.
Each step prints what it is doing in Vietnamese and writes `data\logs\install.log`. Running
it again repairs an install instead of duplicating it.

### 7.4 Update: never leaves the bot broken
Started by the admin page button or the desktop shortcut. The shortcut only asks the running
service to update (through the local API), so there is **no administrator prompt** and no
two-accounts file conflict: the service's own updater does the work.
1. Check for a newer release. Nothing new → "Đã là bản mới nhất".
2. Show the CHANGELOG entries since the running version, in plain Vietnamese, including any
   default that this machine overrides (§6.2). Cô Hà presses "Cập nhật".
3. Download the bundle into `versions\<new>\`, verify the checksum and the minimum launcher
   version.
4. Check it **without switching**: validate this machine's settings against the new version;
   run its migrations on a **copy** of the DB; start it once in `--self-test` mode (loads
   every feature, renders every template, opens the DB copy, sends nothing, signs in to
   nothing). The machine does not run the developer test suite; CI already did.
5. All good: back up the DB, stop the bot, run migrations, write `current.txt`, start.
6. **Health** for the next 5 minutes means: process up, DB opens, settings valid, every
   feature loaded, heartbeat steady. Zalo being connected or not is **not** part of it, so a
   Zalo blip or a QR request never undoes a good update.
7. If step 3–5 fails or health fails: write the old version back to `current.txt` and start
   it. Because migrations are additive (§6.1) the old version runs on the new DB; nothing
   recorded or sent is lost. The DB backup is restored only if a migration itself failed.
   Cô Hà sees: "Bản 1.4.0 chưa cài được vì … Bot vẫn chạy bản 1.3.2." Tri gets the details.
8. **For 24 hours after an update** the bot watches the first run of each scheduled job. An
   error there does not roll back automatically (time has passed, things were sent); it alerts
   with a one-button "Quay lại bản trước" that switches `current.txt` back.

### 7.5 Updating the launcher itself
Rare. A release that needs a newer launcher says so in its manifest. The launcher downloads
the new launcher next to itself, verifies it, and the service wrapper swaps it at the next
restart; if the new launcher fails to start twice, the wrapper starts the old one.

### 7.6 The bot's command line (used by scripts, Tri and agents)
| Command | What it does |
|---|---|
| `start` | run the bot (the launcher calls this) |
| `start --dry-run` | run everything, send nothing |
| `self-test` | load, validate, render, migrate a copy; no network (used by updates and CI) |
| `check` | live check. On a machine where the service is running it **asks the running service** (no second Zalo sign-in). With no service running it signs in only with a staging session; it refuses to sign in to the production account from a development clone. |
| `doctor` | every health check, with plain-language results and fixes |
| `backup [--for-move]` / `restore <file>` | one archive with DB, settings, session, secrets |
| `features` | features, versions, modes, overrides |
| `simulate --weeks 2` | the simulation harness against current settings (development) |

### 7.7 Windows scripts that do not break
- Scripts are tiny: they set `chcp 65001`, call the private Node with `-ExecutionPolicy Bypass`
  where PowerShell is unavoidable, and hand over to JavaScript. All Vietnamese text lives in
  JavaScript (UTF-8), not in `.cmd` or `.ps1`.
- `.gitattributes`: `*.cmd` and `*.ps1` checked out with CRLF; `.ps1` files saved with a BOM.
  A CI check fails the build otherwise.
- The install guide shows how to "Unblock" a downloaded zip (SmartScreen).

### 7.8 Moving to another machine or a server
1. Old machine: admin page → **Chuyển máy**. This makes the backup archive, then **stops and
   disables** the old service so it cannot start again at the next boot, and marks the old
   `data\` as moved.
2. New machine: install (§7.3) → **Khôi phục** → the archive (and the passphrase if it was
   encrypted).
3. Zalo may ask for a new QR sign-in from a new device or IP: have the account's phone ready.
4. If two bots ever run anyway, §6.8's "session taken over twice" rule stops the newer one
   from fighting and alerts.
A checklist lives in `docs/huong-dan/chuyen-may.md`.

### 7.9 Server option
The same release as a Linux image with one volume for `data/`. Choosing a server is more than
Docker: cô Hà then has no local admin page, no desktop shortcuts and no QR at hand, so it
also needs the remote access of Q-B4. Built only if Q-B4/Q-B6 choose it.

---

## 8. Admin page (local)

- Served on `http://127.0.0.1:<port>` only. Every request needs a **token** (stored in
  `data\`, put into the desktop shortcut's URL by the installer) and a correct `Host` header,
  so a website open in the same browser cannot reach it (cross-site requests, DNS rebinding).
  Changing modes, settings or starting a broadcast also needs a confirmation click.
- Vietnamese, large text, five screens:
  1. **Trạng thái**: lights for Zalo, AI, Google, queue, last message sent, last backup,
     version; one sentence on anything red and what to do.
  2. **Đăng nhập Zalo**: the QR when a sign-in is needed.
  3. **Tính năng**: each feature with its plain description, its mode (tắt / nháp / cần
     duyệt / tự động) and its drafts; moving to "tự động" asks for confirmation and is logged.
  4. **Cài đặt**: keys and settings, validated as they are typed, overrides marked.
  5. **Bảo trì**: update, roll back, back up, restore, move, recent errors, "Báo lỗi cho Tri"
     (bundles the last logs, without message text or secrets).

---

## 9. Changing the bot through an AI agent

### 9.1 Release flow
```
feature/<name> ──PR──► main ──tag vX.Y.Z──► CI builds bundles ──► release channel ──► machines
               CI must pass                 (§7.2)                  (Q-B2)
```
- **CI** (GitHub Actions): on every push, Linux: type-check, lint (with the boundary rules),
  unit, feature, workflow and simulation tests, template checks, migration tests on a sample
  DB, script encoding check. On PRs to `main` and on tags, also Windows: build the bundle,
  `self-test` it. This keeps Windows minutes (billed double on a private repo) to what matters.
- `main` is protected: no direct pushes, CI required. (Today it has no protection; step 0a
  turns it on.)
- Machines install only tagged releases.

### 9.2 Two lanes for changes
| Lane | Examples | Path to release |
|---|---|---|
| **Content** | message wording, default times and thresholds, a new template | CI passes → merge → tag (Q-B1 decides who may merge and tag) |
| **Code** | a new feature, changed logic, anything in `packages/` or `apps/` | Tri reviews the PR before merge |

Feature modes and per-machine values are not changed by PRs at all; they are runtime settings
(§6.2).

### 9.3 `AGENTS.md`: the process every agent follows
The file at the repo root, with this mandatory process for any request from a person:

1. **Understand.** Restate the request in plain Vietnamese; get the requester's "đúng rồi"
   before touching anything. One question at a time; never guess business rules.
2. **Is it a setting?** If it is a runtime value (a time for one class, a mode, a timetable),
   tell the requester how to change it on the admin page or in the control room. No code.
3. **Trace to the rules.** Find the article in `docs/reference/`. A new rule is added there
   first, with the date and who asked.
4. **Document first.** Create or update `docs/features/<id>.md` from the template: purpose,
   who it serves, when it runs, exact Vietnamese messages, approvals, what can go wrong, how
   to switch it off.
5. **Stay in the lane.** Content: config defaults and templates only. Code: only inside
   `packs/linglot/` unless the core truly lacks something; then stop and tell Tri.
6. **Test.** Tests for the new behaviour, including a simulated week. `npm run check`
   (everything CI runs on Linux) passes locally before a PR.
7. **Ship safely.** New features start in `shadow`; never change a running feature's mode.
8. **Record.** Version bump, CHANGELOG entry in plain Vietnamese, PR with the checklist filled.
9. **Explain.** Tell the requester what changed, that the update will appear in "Cập nhật
   Linglot", what they will see in shadow mode, and how to turn it on after a week.

Never: work under `C:\Linglot\`; read `data\`, secrets or the Zalo session; sign in to the
production Zalo account or send real messages while testing (testkit, or the staging account
when one exists); push to `main` or tag directly; disable tests or lint rules; add a
dependency without saying why in the PR.

Alongside it: `.github/pull_request_template.md` (the same checklist) and
`docs/features/_template.md`.

---

## 10. Guides for people (`docs/huong-dan/`, Vietnamese)

| File | For | Content |
|---|---|---|
| `cai-dat.md` | whoever installs | requirements, unblocking the zip, double-click install, first QR, keys, checking it works |
| `su-dung.md` | cô Hà | control room, daily digest, approving, commands with examples, drafts, switching features |
| `cap-nhat.md` | cô Hà | updating, reading what changed, rolling back |
| `su-co.md` | cô Hà | "bot im lặng", "đèn đỏ Zalo", "cần quét QR", "cập nhật lỗi", "máy tắt": what to do |
| `yeu-cau-tinh-nang.md` | cô Hà | how to ask an agent for a change, what it will ask, what she gets back |
| `chuyen-may.md` | Tri | moving machines or to a server |

A change without its guide update fails review.

---

## 11. Building the base (Phase 0), in order

| Step | Delivers | Done when |
|---|---|---|
| 0a | Workspace skeleton, TypeScript, lint with boundary rules, vitest, CI (Linux every push, Windows on PRs/tags), branch protection, `.gitattributes`, AGENTS.md v1, PR template | CI green on the skeleton; a forbidden import and a wrong line ending each fail CI |
| 0b | Core: settings (§6.2), storage + additive migrations + backups, logging, clock, events, directory model | unit tests; migration, backup/restore and "old version on new DB" tests |
| 0c | Channel contract; fake channel; Zalo channel (port of the prototype); outbox with limits, broadcast, shadow drafts | contract suite on fake; read-only on production through `check`; full on staging (if Q-B3 gives one); prototype retired |
| 0d | Command bus, permissions, modes, plugin host, scheduler, workflows (approval, escalation) | kill-and-restart-mid-flow tests; idempotency tests |
| 0e | AI gateway port + tiers, schemas, circuit breakers, cost ledger | the prototype's 13 checks ported, plus new ones |
| 0f | CLI (§7.6); admin page with token | each command tested; page usable at 125% Windows scaling; cross-site request test |
| 0g | Launcher (supervisor + updater), release bundles in CI, installer, desktop shortcuts, guides | on a **clean Windows 10/11 machine that is not a CI runner** (VirtualBox VM or a spare PC; Tri's PC is Windows 11 Home, without Sandbox or Hyper-V): install as a normal user, update, a deliberately broken release is refused, power cut simulated during an update, rollback |
| 0h | Two proving features: **group registry** and **control-room basics** (status, "bot đã gửi gì hôm nay?", broadcast) | a week on the live account in shadow mode, no unplanned restart |

---

## 12. Robustness checklist (each is tested)

- One bot per Zalo account: dev clones cannot sign in to production; two takeovers in 10 min
  stop the newer bot; "Chuyển máy" disables the old service.
- Crash at any point → restart resumes without loss or duplicates (outbox, jobs, workflows).
- Power cut during a DB write → WAL recovers; integrity check at start.
- Power cut during an update → `current.txt` names a complete version; nothing half-moved.
- Roll back → the old version runs on the current DB (additive migrations); nothing lost.
- Bad settings → refused when set; at start-up the feature, not the bot, stays off.
- Private pinned Node; native modules built in CI for exactly that Node; nothing on the PC
  can change them.
- Exact versions: lockfile; zca-js pinned exactly; dependency updates only through PRs.
- Clock wrong (drift > 2 min) → warning; scheduled posts wait for a sane clock.
- No feature can send without the outbox, use AI without the gateway, or touch another
  feature's tables (lint + runtime checks).
- Admin page: token + Host check; no secrets in its responses.

---

## 13. Open questions for the base

1. **Q-B1 Accounts and who ships.** Will cô Hà's agent use its own GitHub account? GitHub
   does not let anyone approve their own PR, so if her agent signs in as you, "Tri reviews
   code PRs" cannot be enforced, and path rules for the content lane need a separate account.
   And who may merge and tag a release: only you, or her account too for content-lane PRs
   that pass CI?
2. **Q-B2 Where machines download releases.** The repo is private. Either each bot PC keeps a
   read-only GitHub token (fine-grained, repo-limited; it expires, so the admin page warns 2
   weeks before), or CI publishes bundles to a place that needs no sign-in (a separate
   releases-only repository, or a Google Drive folder). The bundles contain code, no data or
   secrets.
3. **Q-B3 A staging Zalo account.** Is there a second Zalo account (and a small test group
   with your accounts) for real-send tests? Without it, the bot's first real send happens in
   production, in shadow-limited form.
4. **Q-B4 The phone, the PC and remote access.** Who holds the Linglot account's phone, and
   are they near the bot PC? Do you need to see status or scan a QR from elsewhere? If yes, the
   base needs a secure remote view (a real block of work). For the PC: always on, sleep off,
   BIOS "power on after power loss", Windows Update active hours, cable or Wi-Fi?
5. **Q-B5 Backup alert channel** when Zalo is down: e-mail, Telegram, or none.
6. **Q-B6 Where cô Hà's agent runs.** On the bot PC, it works in its own clone and must not
   run as administrator; even so, an agent on the same PC can read what her Windows account
   can read. On another machine is safer.
7. **Q-B7 Agent instructions file.** Your machine-wide rule says no file is named after an
   AI. The repo uses `AGENTS.md`. Claude Code reads `CLAUDE.md`. May the repo have a
   one-line `CLAUDE.md` that only says "read AGENTS.md"?
8. **Q-B8 For step 0h:** the student sheet (one per class or one for all, which columns) with
   access for a Google service account, and which Zalo group is the control room.
