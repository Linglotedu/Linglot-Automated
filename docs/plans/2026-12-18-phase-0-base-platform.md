# Phase 0: Base Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the platform every Linglot feature runs on (core, Zalo channel, AI gateway, admin page, launcher/updater, Windows installer, release pipeline) and prove it with two features (group registry, control-room basics) running a week in shadow mode on the live account.

**Architecture:** npm-workspace monorepo. `packages/core` is a Linglot-agnostic platform (event pipeline, command bus, outbox, scheduler, workflows, settings, storage); `packages/channel-zalo` is the only zca-js code; `packs/linglot` holds business rules and features as plugins. CI turns every green push to `main` into a prebuilt Windows release bundle; a dependency-free launcher on the machine supervises the bot and switches versions atomically through `current.txt`. The machine layer (`packages/host`) is swappable: Windows service now, Linux/Docker later.

**Tech Stack:** Node.js 24.24.0 (private, pinned), TypeScript 6.0.3 (strict, ESM), better-sqlite3 13.2, zod 4.6, pino 10.4 + pino-roll 4, croner 11.2, yaml 2.9, zca-js 2.4.0 (exact), @googleapis/sheets, nodemailer, vitest 5.1, eslint 10 + typescript-eslint 8.76, esbuild 0.28, WinSW 2.12.0.

**Spec:** [`docs/design/2026-12-18-base-platform-design.md`](../design/2026-12-18-base-platform-design.md) (platform) and [`docs/design/2026-12-18-linglot-assistant-design.md`](../design/2026-12-18-linglot-assistant-design.md) (business). Read both before starting; section numbers below (§) refer to the base design unless marked "parent".

## Global Constraints

- Node `24.24.0` exactly in dev (`.nvmrc`) and in the bundled runtime; `engines.node` = `">=24.24.0 <25"`; `.npmrc` has `engine-strict=true`.
- TypeScript `6.0.3`, `strict: true`, `module`/`moduleResolution` `NodeNext`, ESM only (`"type": "module"`).
- `zca-js` pinned exactly `2.4.0` (no caret). All other deps pinned by the lockfile.
- All times are `Asia/Ho_Chi_Minh` (UTC+7, no DST), independent of the machine's time zone.
- Outbox limits (defaults, all settings): global ≤ 20 sends/min and ≤ 1500/day; per thread ≥ 5 s apart and ≤ 10 per 10 min; quiet hours 21:30–07:00 for student/parent threads (replies to someone who wrote in the last 10 min are exempt); jitter 1–4 s; broadcast gap random 15–40 s; broadcast to more than 5 groups needs BQL confirmation; text split at line boundaries above 1800 characters.
- A new feature's `defaultMode` is `shadow`. Nothing in a PR or commit changes a running feature's mode.
- Migrations are additive only (no `DROP`, no `RENAME`, no `ADD COLUMN … NOT NULL` without `DEFAULT`).
- Log files never contain message text, secrets, tokens or session data.
- In test mode the outbox sends only to thread IDs on the test allow-list (the group "Linglot – Thử nghiệm").
- A development clone never signs in to the production Zalo account while the production bot runs.
- Install layout: `C:\Linglot\bin\`, `C:\Linglot\versions\<version>\`, `C:\Linglot\current.txt`, `C:\Linglot\data\`. Everything machine-specific lives under the data directory; nothing machine-specific is committed.
- Admin page: `127.0.0.1` only, token required on every request, `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`.
- Heartbeat every 30 s; launcher restarts the bot if the heartbeat is older than 3 min; update health window 5 min.
- Retention defaults: logs 90 days, message archive 365 days, media 120 days, local backups last 30.
- Every person-facing string is Vietnamese (with diacritics, NFC). Code, identifiers, commit messages and developer docs are English.
- Tri's rule: no branch, file, commit message, tag or doc names or credits an AI or model. Sole exception: the one-line `CLAUDE.md`.
- No real student names or class data in the repository (tests use invented names).

## Review Focus

1. **Vietnamese text arriving in NFD** (decomposed diacritics, common from iOS/macOS): every matcher (group names, roster names, commands) must normalize to NFC and diacritic-fold before comparing. Test owner: Task 4 (`normalizeVi`), used in Tasks 17, 29, 30.
2. **A group renamed, or the bot removed from a group, mid-week**: registry marks it renamed/inactive; queued sends to it end `skipped` with a reason; nothing crashes. Test owner: Tasks 11 and 29.
3. **The same Zalo message delivered twice** (reconnect replays): archived once, observers run once. Test owner: Task 8.
4. **The machine's time zone is not Vietnam** (a UTC server, or a PC set wrong): schedules and quiet hours still follow Asia/Ho_Chi_Minh. Test owner: Tasks 4 and 15 (run with `TZ=UTC` and `TZ=America/New_York`).
5. **Paths with spaces and non-ASCII characters** (`C:\Users\Tri Thai\…`, Vietnamese folder names): CLI, launcher, installer and backup work. Test owner: Tasks 20, 22 and 25 (temp dirs named `dữ liệu thử nghiệm`).

---

## Amendments after the independent review (18/12/2026) — these override the task text

Tasks marked **⚠ Amended** below must be read together with these. Where an amendment and a
task disagree, the amendment wins.

| # | Tasks | Change |
|---|---|---|
| M1 | 13, 16, 30 | **Approvals survive restarts.** `ctx.ask(q, { onResolved?: { action: string; args: unknown } })`: on resolution the workflow engine runs that action through the CommandBus with `{ ...args, askOutcome }`, requester = the responder. `confirm` mode stores the original command as the continuation and re-runs it with `confirmed: true` on `approved`. `defineAction` gains `approver?: (args) => ApproverSpec` with `ApproverSpec = { zaloIds?: string[]; role?: Role; ownClass?: (args) => string; threadId?: string }`; the ask's allowed responders come from it. Test: restart between preview and "#A1 ok" → the broadcast still runs once. |
| M2 | 11, 12, 13 | **Shadow never poisons idempotency.** Idempotency rows store `real | shadow`; a shadow outcome never blocks a real run. Outbox unique index on `idempotency_key WHERE state <> 'draft'`. The idempotency check comes **before** the mode step; a pending confirm ask counts as in flight (no second ask). Test: shadow run Monday, switch to auto, real run Monday → posts once. |
| M3 | 8, 17 | **Pipeline order and quiet control room.** Stage order: archive → group bookkeeping → ask-reply matcher (consumes the message if it answers an open ask) → observers → intent. In control/test groups act only on: an intent match, a mention, a "linglot"/"bot" prefix, or a quote of the bot; help text only when explicitly addressed with no intent. DMs: handled only from people with a staff role; others archived silently. |
| M4 | 8 | **Consent before text.** Family threads (main, private, one_to_one, unknown) are archived metadata-only (sender, time, kind, attachment count; no text, no media) until setting `archive.familyText` is turned on per class after the consent notice (feature-architecture F-6). |
| M5 | 7, 17, 24, 29, 30 | **Pinned control and test groups; no automatic roles.** `MachineConfig` gains `controlGroupId?`, `testGroupId?`, `admins: string[]`, `productionAccountId?`. The admin page lists the account's groups; the admin picks the control and test group. Relevance uses these IDs; the registry's name rules only propose. Roles: the admin page lists control-group members and the admin ticks who is `bql`; nothing is granted automatically. |
| M6 | 6, 14, 23, 26 | **Migration order and failure scope.** Order: core → ai → pack → features (load order) → id. One transaction per migration; a feature's failing migration rolls back only itself and the feature fails to load (no file restore). Whole-file DB restore exists only in the updater, with the bot stopped, the connection closed and `-wal`/`-shm` removed. |
| M7 | 14, 23, 29 | **One pack shape.** `definePack({ id, migrations, services, features, defaultsYaml, recognition })` is the only pack type. Defaults: a feature's `settings.defaults` are code defaults; the pack YAML may override them (YAML wins). `source:` lives beside values as `_source: { key: "Điều 14.4" }` in each scope. |
| M8 | 13, 24 | Requester kind `{ kind: "admin-page" }` is treated as `admin`. |
| M9 | 6, 14 | Feature table prefix `f_<id with "-" → "_">_`; the migration lint checks it. |
| M10 | 7, 8, 9, 14, 15 | **Core stays generic and extensible.** `EventBus<E>` is generic; packs declare their events (`declareEvents<LinglotEvents>()`), observers may subscribe to them. `Role` is a string: core roles `admin, bql, staff` + pack-registered roles (`gv, ta, hs, ph, chuyen_mon`). Class IDs are opaque strings in core; `zClassId` moves to `packs/linglot`. `ctx.schedule.once(key, at, handlerId, payload)` and `ctx.schedule.cancel(key)` add persisted one-off timers. `perClass` jobs use a pack-provided `listClasses()`. |
| M11 | 2, 10, 23, 31 | **No circular packages.** New package `packages/runtime` (`@linglot/runtime`) holds `compose`; `apps/bot` and `testkit` both depend on it. The channel contract is framework-free: `channelContractChecks(channel, opts): Promise<CheckResult[]>` in core; testkit wraps it for vitest; `check` runs it in the bot. `send-only-in-outbox` exempts `packages/testkit` and `*.test.ts`. |
| M12 | 8, 16, 17, 19, 29 | **Channel types defined (Task 8):** `MessageRef = { msgId; cliMsgId; threadId; threadKind }`; `GroupInfo = { id; name; memberCount; memberIds?: string[] }`; `MemberInfo = { id; displayName; isSelf: boolean }`; `AttachmentRef = { kind: "photo"\|"file"\|"link"\|"video"\|"voice"; refId; url?; name?; size? }`; `LocalFile = { path; mime; bytes; sha256 }`. `IncomingEvent` gains `ref: MessageRef`; `OutgoingMessage.quote?: MessageRef` (the Zalo channel keeps a 7-day raw-message cache to build zca-js quotes). Reaction mapping: Zalo `/-strong` ↔ `👍`, `/-heart` ↔ `❤`. Group event types: `renamed, member_joined, member_left, self_removed, created`. Core (pipeline) owns `upsertGroup`, rename and `setGroupActive`; the registry only classifies. |
| M13 | 8, 11, 12, 13, 15, 16, 21, 29, 30, 31 | **Smaller contracts.** `EnqueueResult = { id; duplicate; dropped }`; `CommandOutcome.status` adds `"dropped"`; `CoreEvents` adds `send.late`, `alert.raised`, `group.classified`. The limiter derives `audience` from the directory (features cannot pass it) and reads `lastIncomingAt(threadId)` from the archive. `role:gv(own-class)` uses the action's `approver.ownClass`/`scope(args)`. Long text is split at enqueue, parts keyed `<key>#<n>`. `core/help` template lives in `packages/core/templates/vi/help.md`. Relevance handles `staff` groups (observe; addressed on mention/prefix). `Alerts.digestItems(since)` feeds digests; `ctx.platform = { status(); sentSince(d); drafts }`. Heartbeat file is `data/health.json`. Secret names: `AI_<PROVIDER>_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `SMTP_URL`, `GOOGLE_SA_JSON`, `GITHUB_READ_TOKEN`; `SecretStore.meta(name): { setAt; expiresAt? }`. The clock-sanity hold lives in the dispatcher (family sends), not the scheduler. Core-maintenance probes AI health hourly when a key is set (Task 31 day 4 relies on it). Registry confirmations use their own `#G` multi-item ask sent at 18:00; the digest shows a count only. Roster import: first import applies directly; later imports show the diff and apply after `#A` approval. |
| M14 | 9, 29 | **Students live in the pack** (`p_linglot_students`), not the core directory (which keeps people, groups, roles, memberships with opaque `subjectId`). `students.importRoster(classId, rows)` matches with `matchStudent`; 0.6–0.9 → confirmation; identical names in one class are flagged; a spelling change proposes a rename, never a second student. |
| M15 | 22 | **Secrets move with the machine.** `backup --for-move` requires a passphrase; secrets are decrypted from DPAPI and stored inside the encrypted archive; restore re-protects them with the new machine's DPAPI. Nightly local backups exclude secrets. Move order: backup → `MOVED.txt` → disable service → stop last. The launcher respects `MOVED.txt` (idles, no restarts, no alerts). |
| M16 | 19, 23 | **One bot per account.** Exclusive `data/bot.lock` (PID + start time; stale if the PID is gone). On host `dev`, the Zalo channel refuses a session whose account ID equals `productionAccountId` unless started with `--i-stopped-production`; `start --fake-channel` exists for development. |
| M17 | 17, 19 | **Human posts from the account are seen.** `selfListen: true`; own messages matching an outbox `SentRef` are ignored; others are archived as `account_human`, never treated as commands, and counted in the digest. |
| M18 | 23, 24, 26, 32 | **Base requirements added.** Update notes list every release between running and new (by `build`), plus changed defaults that this machine overrides. 24-h post-update watch: the bot reports job errors in the first 24 h via IPC → warn alert + rollback suggestion on the admin page. Downtime and skipped jobs appear in the next digest. Integrity check at start. "Báo lỗi cho Tri" e-mails the bundle (and saves it). AGENTS.md says `changes/` notes where §9.3 says CHANGELOG. |
| M19 | 26, 23 | **Update order:** stop → backup (SQLite backup API) → migrate → switch → start. `self-test` copies the live DB with the backup API, never a file copy. |
| M20 | 8, 14, 15, 17, 22, 23, 25–31 | **Ordering.** `alert.raised` exists from Task 8 (Task 21 subscribes). The job-pause test moves to Task 15. End-to-end tests in Tasks 17 and 23 use a fixture pack (`packages/testkit/fixtures/echo-pack`). The `MOVED.txt` start test lives in Task 23. **New Task 23b** builds `createTestBot` (on `@linglot/runtime`) right after Task 23; Tasks 29–31 use it. Task 23 also builds `LauncherLink` (bot-side IPC client + fake). The release `Manifest` type is defined in Task 25 (`apps/launcher/src/manifest.ts`); Task 27 produces it. |
| M21 | 13, 30 | **Intent arguments come from the original text.** `RuleIntent.args(match, original)`: patterns match folded text; values (broadcast body, names) are cut from the original. Test: "gửi các nhóm thử nghiệm: Mai nghỉ học" posts "Mai nghỉ học" with diacritics. |
| M22 | 13, 14 | **Approval that no mode can bypass.** `defineAction({ requiresApproval?: ApproverSpec })` applies in every mode including `auto`; `defineFeature({ maxMode?: Mode })` caps the mode (ModeRegistry refuses higher). |
| M23 | 9, 11 | **No family sends to unconfirmed groups.** The outbox skips (`"group not confirmed"`) any send to a private group whose student mapping is not person-confirmed. |
| M24 | 12, 30 | **Phase 0 broadcasts stay in the test group.** Setting `control-room.broadcastTargets: "test-only" \| "main-groups"`, default `test-only`; target keyword "nhóm thử nghiệm". Commands accepted in control and test groups. Preview warns if delivery cannot finish before 21:30. The next item is released on any terminal state of the previous; failed items are retried after the rest. |
| M25 | 16 | **Strict approval words.** A reply approves only if, after removing the code and folding, it is entirely one of `ok, oke, okay, dong y, duyet, chuan, 👍`. "ok, nhưng đổi sang B2.3" is `answered` with its text. |
| M26 | 29 | **Student/parent inference.** Parent cues are third-person ("cháu", "bé", "con nhà em", "mẹ/bố <tên>", "phụ huynh"); a child calls themselves "con"/"em" to the teacher. Below 0.7 → unknown until staff confirm. In Phase 0 roles are metadata only. |
| M27 | 5, 19, 20, 22, 25–28 | **Fragility fixes.** Logging: no pino transports; `DailyFileStream` (own, ≈ 60 lines) writes `bot-YYYY-MM-DD.log` by VN date; an allowlist serializer for events (raw zca-js payloads are never logged). Assets via an `assetsRoot` passed from `compose` (repo paths in dev, `assets/` in bundles). Versions compared only by `manifest.build`. Release workflow concurrency group; never publish a build lower than the newest. Node upgrades: when `manifest.node` differs, the updater installs the official zip (SHA-256 from nodejs.org `SHASUMS256.txt`) as `bin\node-<v>\`, then swaps folders with the service stopped and rolls back if boot fails. A staged launcher takes effect immediately: the launcher exits with code 75, WinSW restarts, the boot shim picks it up. Rollback tolerance: unknown override paths and unknown features are warned and ignored. Windows calls are locale-proof: `powercfg` by GUIDs and hex values, `icacls` by SIDs (`*S-1-5-18`, `*S-1-5-32-544`). `data\` grants the installing user read on `config\admin-token` and `logs\`; CLIs use the admin API. TakeoverGuard listens to zca-js `disconnected` and calls `listener.stop()`. First heartbeat immediately at start with `phase: "starting"`; the launcher allows 10 min while `starting` or `needs-qr`. Release externals installed at exact versions copied from the root lock and verified with `npm ls`. Reactions go through the outbox with their own budget; the limiter supports purposes `message`, `reaction` (30/min, 1500/day), `return` (350/day). |

---

## File Structure

```
package.json  package-lock.json  .npmrc  .nvmrc  .editorconfig  .gitattributes  .gitignore
tsconfig.base.json  tsconfig.json  vitest.config.ts  eslint.config.js
AGENTS.md  CLAUDE.md  README.md  changes/README.md
.github/workflows/ci.yml  .github/workflows/release.yml
scripts/repo-checks/{boundaries,encoding,changes}.ts   scripts/build-release.ts  scripts/build-installer.ts
test/repo/*.test.ts                                     repo-wide checks
packages/core/src/
  time/      clock.ts  vn-time.ts  normalize-vi.ts
  log/       logger.ts  correlation.ts
  db/        database.ts  migrate.ts  additive-lint.ts
  settings/  settings.ts  machine-config.ts
  events/    bus.ts  types.ts
  channel/   channel.ts                (interfaces + IncomingEvent/OutgoingMessage types)
  archive/   archive.ts
  directory/ directory.ts  repo.ts
  outbox/    outbox.ts  limiter.ts  dispatcher.ts  broadcast.ts  split.ts
  commands/  action.ts  bus.ts  permissions.ts  modes.ts  audit.ts  intent.ts
  features/  feature.ts  plugin-host.ts  templates.ts
  scheduler/ scheduler.ts
  workflows/ engine.ts  ask.ts
  pipeline/  pipeline.ts  relevance.ts
  alerts/    alerts.ts
  backup/    backup.ts  crypto.ts
  health/    heartbeat.ts  self-test.ts  doctor.ts
  index.ts
packages/testkit/src/   fake-channel.ts  fake-clock.ts  fake-ai.ts  test-bot.ts  channel-contract.ts  simulate.ts
packages/ai/src/        gateway.ts  providers.ts  tiers.ts  breaker.ts  ledger.ts  prompts.ts
packages/channel-zalo/src/ zalo-channel.ts  normalize.ts  session.ts  takeover.ts
packages/host/src/      host.ts  windows/{service,secrets,checks}.ts  linux.ts  dev.ts  run.ts
packages/admin/src/     server.ts  auth.ts  pages/{status,zalo,features,settings,maintenance}.ts  api.ts  layout.ts
apps/bot/src/           main.ts  compose.ts  cli/{start,self-test,check,doctor,backup,restore,features,simulate}.ts
apps/launcher/src/      main.ts  supervisor.ts  updater.ts  github.ts  pointer.ts  ipc.ts   (Node built-ins only)
packs/linglot/src/      index.ts  recognition.ts  roster/{sheet-source,danh-sach}.ts
packs/linglot/features/group-registry/   packs/linglot/features/control-room/
packs/linglot/config/defaults.yaml       packs/linglot/templates/vi/
installer/windows/      Cai dat Linglot.cmd  install.ts  winsw.xml.tmpl  shortcuts.ts
docs/features/{_template,group-registry,control-room}.md   docs/huong-dan/*.md
docs/acceptance/phase-0-windows-checklist.md
```

> **As built:** pack templates are `packs/linglot/templates/<feature>/vi/` (one folder per feature,
> collisions refused by the release build); feature migrations are SQL strings in
> `features/<id>/migrations.ts`; `packages/runtime` (`@linglot/runtime`, M11) holds `compose`. The
> repository is public, so no GitHub token is needed anywhere (installer, updater, doctor, digest).
> Outbox limits are the "careful" values in Global Constraints. AGENTS.md has the real feature layout.

Package names: `@linglot/core`, `@linglot/testkit`, `@linglot/ai`, `@linglot/channel-zalo`, `@linglot/host`, `@linglot/admin`, `@linglot/bot`, `@linglot/launcher`, `@linglot/pack-linglot`.

---

## Part A: Repository and CI

### Task 1: Workspace skeleton and dev toolchain

**Files:**
- Create: `package.json`, `.npmrc`, `.nvmrc`, `.editorconfig`, `.gitattributes`, `.gitignore`, `tsconfig.base.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.js`, `packages/*/package.json` + `src/index.ts` + `tsconfig.json` for every package listed above, `apps/*` and `packs/linglot` likewise.
- Test: `test/repo/skeleton.test.ts`

**Interfaces:**
- Produces: root scripts `npm run typecheck` (`tsc -b`), `npm run lint`, `npm test` (vitest), `npm run check` (all three + repo checks, exit non-zero on any failure).

- [ ] **Step 1: Install Node 24.24.0 for development** (Tri's PC has Node 20.19, end-of-life). `winget install OpenJS.NodeJS.LTS --version 24.24.0` or the official zip; `node --version` prints `v24.24.0`.
- [ ] **Step 2: Write the failing test**

```ts
// test/repo/skeleton.test.ts
it("every workspace is an ESM package named @linglot/*", () => {
  for (const ws of listWorkspaces()) {               // reads root package.json workspaces globs
    const pkg = readJson(`${ws}/package.json`);
    expect(pkg.name).toMatch(/^@linglot\//);
    expect(pkg.type).toBe("module");
    expect(pkg.engines?.node ?? root.engines.node).toBe(">=24.24.0 <25");
  }
});
it("zca-js is pinned exactly", () => expect(depsOf("packages/channel-zalo")["zca-js"]).toBe("2.4.0"));
it(".gitattributes forces CRLF for .cmd and .ps1", () =>
  expect(read(".gitattributes")).toMatch(/\*\.cmd\s+text eol=crlf[\s\S]*\*\.ps1\s+text eol=crlf/));
```

- [ ] **Step 3: Run it, expect FAIL** — `npx vitest run test/repo/skeleton.test.ts` → fails (no workspaces).
- [ ] **Step 4: Create the skeleton.** Workspaces `packages/*`, `apps/*`, `packs/*`. `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `NodeNext`, `target ES2024`, `composite`, `declaration`, `outDir dist`. `.gitignore`: `node_modules/`, `dist/`, `.data/`, `release/`, `*.sqlite*`, `zalo-bot/credentials.json`, `zalo-bot/keys.env`, `zalo-bot/qr.png`. eslint flat config with typescript-eslint `recommendedTypeChecked`.
- [ ] **Step 5: `npm install` then `npm run check`** → PASS.
- [ ] **Step 6: Commit** `git commit -m "Set up the workspace skeleton and toolchain"`

### Task 2: Repository checks (boundaries, encoding, clock use)  ⚠ Amended: M11

**Files:**
- Create: `scripts/repo-checks/boundaries.ts`, `scripts/repo-checks/encoding.ts`, `test/repo/boundaries.test.ts`, `test/repo/encoding.test.ts`, `test/repo/fixtures/**`

**Interfaces:**
- Produces: `findBoundaryViolations(files: {path: string; source: string}[]): Violation[]`, `findEncodingViolations(files: {path: string; bytes: Buffer}[]): Violation[]`, type `Violation = { path: string; rule: string; detail: string }`. Both run over the real repo in `npm run check`.

Rules (exact rule IDs):
| rule | violation |
|---|---|
| `no-zca-outside-channel` | any file outside `packages/channel-zalo/` imports `zca-js` |
| `core-not-pack` | `packages/**` imports from `packs/**` or `@linglot/pack-*` |
| `feature-isolation` | `packs/linglot/features/<a>/**` imports `../<b>/` or `features/<b>` with a ≠ b |
| `no-raw-clock` | `Date.now(`, `new Date()` (no args) or `performance.now(` in `packs/**`, `packages/core/src/**` except `time/clock.ts` |
| `send-only-in-outbox` | `.send(` on an identifier typed/named `channel` outside `packages/core/src/outbox/` (regex on `channel\.send\(`) |
| `launcher-no-deps` | any import in `apps/launcher/src/**` that is not `node:*` or relative |
| `crlf` | `*.cmd`, `*.ps1` containing a bare `\n` |
| `ps1-bom` | `*.ps1` not starting with EF BB BF |
| `no-ai-names` | a file or folder **name** in the repo matching `/(claude|gpt|codex|gemini|openai|anthropic)/i`, except the root `CLAUDE.md` (file contents are not checked: provider names inside `packages/ai` are fine) |

- [ ] **Step 1: Failing tests** — one fixture per rule that must be reported, and one clean fixture that must not:
```ts
it.each(RULES)("%s is caught", (rule) => {
  expect(findBoundaryViolations(fixture(`bad/${rule}`)).map(v => v.rule)).toContain(rule);
});
it("clean fixtures pass", () => expect(findBoundaryViolations(fixture("good"))).toEqual([]));
it("the real repository is clean", () => expect(scanRepo()).toEqual([]));
```
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** with import-specifier regexes over `.ts`/`.mts` (`from "…"`, `import("…")`), path-based rule selection; encoding by bytes.
- [ ] **Step 4: Run, expect PASS**; add both checks to `npm run check`.
- [ ] **Step 5: Commit** `"Add repository boundary and encoding checks"`

### Task 3: CI, change notes, agent instructions v1

**Files:**
- Create: `.github/workflows/ci.yml`, `scripts/repo-checks/changes.ts`, `test/repo/changes.test.ts`, `changes/README.md`, `AGENTS.md`, `CLAUDE.md`, `README.md`

**Interfaces:**
- Produces: `missingChangeNote(changedPaths: string[], addedNotes: string[]): boolean`. A push needs a note in `changes/` when it touches `packages/`, `apps/`, `packs/` or `installer/`. Note file format: `changes/YYYY-MM-DD-<slug>.md` with front matter `kind: feature|fix|content|core|internal` and a plain-Vietnamese body.

- [ ] **Step 1: Failing tests**
```ts
expect(missingChangeNote(["packs/linglot/features/x/a.ts"], [])).toBe(true);
expect(missingChangeNote(["packs/linglot/features/x/a.ts"], ["changes/2026-12-20-x.md"])).toBe(false);
expect(missingChangeNote(["docs/huong-dan/su-dung.md"], [])).toBe(false);
expect(parseNote("---\nkind: core\n---\nĐổi …").kind).toBe("core");
expect(() => parseNote("---\nkind: misc\n---\n…")).toThrow(/kind/);
```
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: `ci.yml`** — on every push and PR: `ubuntu-latest`, Node from `.nvmrc`, `npm ci`, `npm run check`, changes check against the latest release tag (`git describe --tags --match "v*" --abbrev=0`, falling back to the root commit). Concurrency group per ref.
- [ ] **Step 6: `AGENTS.md` v1** — the nine-step process of §9.3 verbatim in substance, the "Never" list, the content/code care rules of §9.2, how to run `npm run check`, where change notes go. `CLAUDE.md` is exactly one line: `Read AGENTS.md and follow it.` `README.md`: what the project is, links to `docs/huong-dan/` and `docs/design/`.
- [ ] **Step 7: Protect `main`**: `gh api -X PUT repos/linglotedu/Linglot-Automated/branches/main/protection` with `allow_force_pushes=false`, `allow_deletions=false`, no required reviews, no required status checks (CI gates releases, not pushes). Verify with `gh api …/protection`.
- [ ] **Step 8: Commit and push**; CI green on GitHub. `"Add CI, change notes and agent instructions"`

---

## Part B: Core foundations

### Task 4: Time, clock and Vietnamese text normalization

**Files:**
- Create: `packages/core/src/time/{clock,vn-time,normalize-vi}.ts`, tests beside them.

**Interfaces:**
- Produces:
  - `interface Clock { now(): Date; sleep(ms: number): Promise<void>; setTimer(at: Date, fn: () => void): () => void }`, `systemClock: Clock`.
  - `vnParts(d: Date): { y: number; m: number; d: number; hh: number; mm: number; weekday: 1|2|3|4|5|6|7 /* 1 = Thứ 2 … 7 = Chủ nhật */ }`
  - `vnDate(y, m, d, hh = 0, mm = 0): Date`, `isoWeekVn(d: Date): string /* "2026-W51" */`, `nextVnTime(from: Date, weekday, "HH:mm"): Date`, `inQuietHours(d: Date, start = "21:30", end = "07:00"): boolean`.
  - `normalizeVi(s: string): string` (NFC, trim, collapse whitespace), `foldVi(s: string): string` (normalizeVi + lowercase + strip diacritics, `đ`→`d`), `compactVi(s)` (foldVi without spaces/punctuation).

- [ ] **Step 1: Failing tests** (run the file under three time zones via `vitest --env TZ`; the test sets `process.env.TZ` in `beforeAll` and the suite runs in a forked pool):
```ts
expect(vnParts(new Date("2026-12-20T17:30:00Z"))).toMatchObject({ d: 21, hh: 0, mm: 30, weekday: 1 }); // Mon 00:30 VN
expect(isoWeekVn(new Date("2026-12-27T17:00:00Z"))).toBe("2026-W53");   // Mon 28 Dec VN → week 53
expect(inQuietHours(vnDate(2026, 12, 18, 21, 30))).toBe(true);
expect(inQuietHours(vnDate(2026, 12, 18, 7, 0))).toBe(false);
expect(nextVnTime(vnDate(2026,12,18,10,0), 7, "10:00")).toEqual(vnDate(2026,12,20,10,0)); // Fri → Sun 10:00
expect(foldVi("Nguyễn Đức Anh".normalize("NFD"))).toBe("nguyen duc anh");
expect(compactVi("Na  Uy")).toBe(compactVi("NaUy"));
expect(foldVi("XÂY ZALO LÀM VIÊC")).toBe("xay zalo lam viec");
```
- [ ] **Step 2–4: FAIL → implement (pure arithmetic on UTC + 7 h; no Intl for parsing) → PASS** under `TZ=UTC`, `TZ=Asia/Ho_Chi_Minh`, `TZ=America/New_York`.
- [ ] **Step 5: Commit** `"Add Vietnam time helpers and Vietnamese text normalization"`

### Task 5: Logging with correlation IDs and redaction  ⚠ Amended: M27

**Files:** Create `packages/core/src/log/{logger,correlation}.ts` + tests.

**Interfaces:**
- Produces: `createLogger(opts: { dir: string; level?: "debug"|"info"|"warn"|"error"; retentionDays?: number /*90*/ }): Logger`; `type Logger = pino.Logger`; `withCorrelation<T>(id: string, fn: () => T): T`; `currentCorrelationId(): string | undefined`; `newCorrelationId(): string` (`crypto.randomUUID()`).
- Every line gets `correlationId` from AsyncLocalStorage. Redacted paths: `text`, `*.text`, `content`, `*.content`, `token`, `*.token`, `apiKey`, `*.apiKey`, `cookie`, `*.cookie`, `password`, `*.password`, `session`, `*.session`.

- [ ] **Step 1: Failing tests**: a line logged inside `withCorrelation("c1", …)` has `correlationId: "c1"`; `log.info({ text: "xin chào", apiKey: "k" })` writes `"[redacted]"` for both; files rotate daily into `dir/bot-YYYY-MM-DD.log`; files older than `retentionDays` are deleted at start.
- [ ] **Step 2–4: FAIL → implement with pino + pino-roll (`frequency: "daily"`, `mkdir: true`) and pino `redact` → PASS.**
- [ ] **Step 5: Commit** `"Add structured logging with correlation and redaction"`

### Task 6: Database, migrations and the additive-only rule  ⚠ Amended: M6, M9

**Files:** Create `packages/core/src/db/{database,migrate,additive-lint}.ts` + tests.

**Interfaces:**
- Produces:
  - `openDatabase(file: string): Db` (better-sqlite3; pragmas `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`); `type Db = Database.Database`.
  - `type Migration = { owner: string /* "core" | feature id */; id: string /* "001_init" */; sql: string }`.
  - `lintAdditive(sql: string): string[]` (list of problems; empty = OK).
  - `migrate(db: Db, migrations: Migration[], opts: { backup: () => string; restore: (path: string) => void }): { applied: string[] }` — applies unapplied ones in `(owner, id)` order inside one transaction per migration, records them in `_migrations(owner, id, applied_at)`, calls `backup()` once before the first, and on any failure calls `restore(path)` and rethrows.
  - `integrityCheck(db: Db): "ok" | string`.

- [ ] **Step 1: Failing tests**
```ts
expect(lintAdditive("ALTER TABLE a DROP COLUMN b")).not.toEqual([]);
expect(lintAdditive("DROP TABLE a")).not.toEqual([]);
expect(lintAdditive("ALTER TABLE a RENAME TO b")).not.toEqual([]);
expect(lintAdditive("ALTER TABLE a ADD COLUMN c TEXT NOT NULL")).not.toEqual([]);
expect(lintAdditive("ALTER TABLE a ADD COLUMN c TEXT NOT NULL DEFAULT ''")).toEqual([]);
expect(lintAdditive("CREATE TABLE IF NOT EXISTS x (id TEXT PRIMARY KEY)")).toEqual([]);
// migrate applies once, in order; second call applies nothing
// a failing 2nd migration → restore() called with the backup path, first migration's table absent afterwards
// integrityCheck on a fresh DB → "ok"
```
- [ ] **Step 2–4: FAIL → implement → PASS.** `lintAdditive` also runs in `test/repo/migrations.test.ts` over every `migrations/*.sql` in the repo.
- [ ] **Step 5: Commit** `"Add database, migrations and the additive-only rule"`

### Task 7: Settings (defaults, overrides, machine config)  ⚠ Amended: M5, M10

**Files:** Create `packages/core/src/settings/{settings,machine-config}.ts`, `packages/core/migrations/001_core.sql` (first core migration; later tasks append `00N_*.sql`) + tests.

**Interfaces:**
- Consumes: `Db`, `migrate` (Task 6).
- Produces:
  - `class SettingsRegistry { register<T>(scope: string, schema: z.ZodType<T>, defaults: unknown): void; effective<T>(scope: string, classId?: string): T; setOverride(scope, path: string, value: unknown, by: string, reason: string, classId?: string): void; clearOverride(scope, path, classId?): void; overrides(scope?): Override[]; hiddenDefaults(): { scope; path; default; override }[] }`
  - Precedence: defaults < global override < per-class override. `setOverride` validates the merged result with the scope's schema and throws `SettingsError` with `messageVi` on failure; nothing is stored then.
  - `loadDefaultsYaml(file: string): Record<string, unknown>` (top-level keys = scopes).
  - `type MachineConfig = { host: "windows-service" | "linux-docker" | "dev"; dataDir: string; adminPort: number /*default 47800*/; testMode: boolean; testAllowList: string[]; backupCopyDir?: string; releaseRepo: string /*"linglotedu/Linglot-Automated"*/ }`; `loadMachineConfig(dataDir: string): MachineConfig` from `data/config/machine.yaml`, zod-validated, defaults filled.
- Table `settings_override(scope, path, class_id, value_json, set_by, reason, set_at)`.

- [ ] **Step 1: Failing tests**: effective = defaults when no override; class override beats global; invalid override (`postAt: "25:00"` against `zTime`) throws `SettingsError` whose `messageVi` contains `"25:00"` and stores nothing; `hiddenDefaults()` lists an override whose default later changed; machine config fills `adminPort: 47800` and rejects `host: "mac"`.
- [ ] **Step 2–4: FAIL → implement → PASS.** Export zod helpers `zTime` (`HH:mm`, 00:00–23:59), `zWeekday` (1–7), `zClassId` (`/^(?:[ABC][12]\.\d+|IE\d+)$/`).
- [ ] **Step 5: Commit** `"Add settings with overrides and machine config"`

### Task 8: Event bus, channel types and the message archive  ⚠ Amended: M3, M4, M10, M12, M13, M20

**Files:** Create `packages/core/src/events/{bus,types}.ts`, `packages/core/src/channel/channel.ts`, `packages/core/src/archive/archive.ts`, migration `002_archive.sql` + tests.

**Interfaces:**
- Produces:
  - `channel.ts`: the `Channel` interface exactly as §4.1, plus
    `type ThreadKind = "user" | "group"`;
    `type IncomingEvent = { kind: "message" | "reaction" | "group" ; msgId: string; threadId: string; threadKind: ThreadKind; senderId: string; senderName: string; text?: string; mentions: string[]; quote?: { msgId: string; senderId: string }; attachments: AttachmentRef[]; reaction?: { emoji: string; targetMsgId: string }; groupEvent?: { type: "renamed" | "joined" | "left" | "removed" | "created"; name?: string; memberIds?: string[] }; at: Date }`;
    `type OutgoingMessage = { threadId: string; threadKind: ThreadKind; text?: string; images?: string[]; files?: string[]; quoteMsgId?: string; mentionIds?: string[] }`;
    `type SentRef = { msgId: string; at: Date }`; `type ChannelStatus = { connected: boolean; since?: Date; account?: { id: string; name: string }; needsQr?: boolean }`.
  - `class EventBus { on<K extends keyof CoreEvents>(k: K, fn: (e: CoreEvents[K]) => void | Promise<void>): () => void; emit<K>(k, e): Promise<void> }` — handlers run sequentially, each in try/catch; a throwing handler is logged with its name and does not stop the others.
  - `CoreEvents` map: `"message.received": IncomingEvent`, `"group.changed": IncomingEvent`, `"action.done": AuditEntry`, `"workflow.finished": {...}`, `"channel.status": ChannelStatus`, `"send.done": {outboxId; sentRef}`, `"send.skipped": {outboxId; reason}`.
  - `class Archive { record(e: IncomingEvent): boolean /* false if msgId already seen */; recordSent(threadId, text, sentRef, outboxId): void; listThread(threadId, sinceDate): ArchivedMessage[]; purgeOlderThan(days: number): number }` (table `messages`, unique on `msg_id`).

- [ ] **Step 1: Failing tests**: `record` twice with the same `msgId` → second returns `false` and one row exists (**Review Focus 3**); a throwing bus handler does not stop the next; `purgeOlderThan(365)` deletes only older rows.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add event bus, channel types and message archive"`

### Task 9: Directory (people, roles, groups, students)  ⚠ Amended: M10, M14, M23

**Files:** Create `packages/core/src/directory/{directory,repo}.ts`, migration `003_directory.sql` + tests.

**Interfaces:**
- Produces:
  - `type Role = "admin" | "bql" | "gv" | "ta" | "hs" | "ph" | "staff"`;
    `type GroupKind = "main" | "private" | "control" | "staff" | "one_to_one" | "test" | "unknown"`.
  - `type Evidence = { source: "rule" | "sheet" | "ai" | "person"; detail: string; at: Date }`.
  - `class Directory {`
    `upsertGroup(g: { zaloId; name; memberCount }): { created: boolean; renamedFrom?: string };`
    `classifyGroup(zaloId, c: { kind: GroupKind; classId?: string; studentId?: string; confidence: number; evidence: Evidence }): void;`
    `confirmGroup(zaloId, by: string): void; setGroupActive(zaloId, active: boolean): void;`
    `upsertStudent(s: { classId; name; sheetRow?: number }): string /* stable studentId */;`
    `setMemberRole(groupZaloId, personZaloId, r: { role: Role; studentId?: string; confidence; evidence }): void;`
    `grantRole(personZaloId, role: Role, scope?: { classId?: string }): void; rolesOf(personZaloId): {role; classId?}[];`
    `group(zaloId); groupsOfClass(classId); unconfirmed(): GroupRecord[]; studentsOf(classId) }`
  - Invariant: a classification or member role with `evidence.source === "person"` (confirmed) is never replaced by one from another source; the attempt is logged and ignored.

- [ ] **Step 1: Failing tests**: rename detection returns `renamedFrom`; a `"rule"` classification after a `"person"` confirmation leaves the confirmed one; `upsertStudent` with the same class + folded name returns the same ID (`"Ngọc  Hân"` vs NFD `"Ngọc Hân"` — invented names only); `setGroupActive(false)` hides the group from `groupsOfClass`.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the directory of people, roles, groups and students"`

### Task 10: Testkit (fake channel, fake clock, fake AI, channel contract)  ⚠ Amended: M11

**Files:** Create `packages/testkit/src/{fake-channel,fake-clock,fake-ai,channel-contract}.ts` + tests.

**Interfaces:**
- Consumes: `Channel`, `IncomingEvent`, `Clock` (Tasks 4, 8).
- Produces:
  - `class FakeClock implements Clock { constructor(start: Date); advance(ms: number): Promise<void> /* fires due timers in order */; set(d: Date): Promise<void> }`.
  - `class FakeChannel implements Channel { sent: OutgoingMessage[]; reactions: {...}[]; groups: GroupInfo[]; deliver(e: Partial<IncomingEvent>): void; disconnect(code?: number): void; failNextSend(err: Error): void }`.
  - `packages/core/src/ai/types.ts` (created in this task): the `AiClient`, `Tier` and `AiInput` types exactly as listed in Task 18; Task 18 implements them.
  - `class FakeAi implements AiClient { reply(match: RegExp | ((input: AiInput) => boolean), out: unknown): this; calls: { method: string; input: AiInput; tier: Tier }[]; failWith(err: Error): this }`.
  - `runChannelContract(name: string, make: () => Promise<{ channel: Channel; deliver?: (e) => void; canSend: boolean; testThreadId?: string }>): void` — a vitest `describe` block: start/status, listGroups shape, event normalization shape, `send` returns `SentRef` (only when `canSend`), `react` (only when `canSend`).

- [ ] **Step 1: Failing tests**: `runChannelContract("fake", …)` passes for `FakeChannel`; `FakeClock.advance` fires timers in time order and `now()` moves.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the testkit: fake channel, clock, AI and channel contract"`

---

## Part C: Core behaviour

### Task 11: Outbox, rate limiter and dispatcher  ⚠ Amended: M2, M13, M23

**Files:** Create `packages/core/src/outbox/{outbox,limiter,dispatcher,split}.ts`, migration `004_outbox.sql` + tests.

**Interfaces:**
- Consumes: `Db`, `Clock`, `Channel`, `Directory`, `EventBus`, `SettingsRegistry` (scope `"outbox"`).
- Produces:
  - `type Priority = 0 | 1 | 2 | 3 /* 0 deadline-bound, 1 reply, 2 nudge, 3 digest/broadcast */`.
  - `class Outbox { enqueue(m: OutgoingMessage, o: { priority: Priority; idempotencyKey: string; notBefore?: Date; deadline?: Date; feature: string; correlationId: string; audience: "family" | "staff" | "control" }): { id: string; duplicate: boolean }; cancel(id: string, reason: string): void; get(id); pending(): OutboxItem[] }` — states `queued | sending | sent | failed | skipped | cancelled | draft`.
  - `class Limiter { canSend(threadId: string, audience, now: Date): { ok: true } | { ok: false; retryAt: Date; reason: string }; recordSend(threadId, now) }` — limits from Global Constraints; quiet hours apply to `audience: "family"` unless the thread had an incoming message in the last 10 min.
  - `class Dispatcher { start(): void; stop(): Promise<void>; tick(): Promise<void> }` — picks the highest-priority due item that the limiter allows, waits jitter (1–4 s via injected `random`), sends, records `SentRef` in outbox + archive, emits `send.done`; on channel error: retry with back-off 1, 5, 15 min, then `failed` + alert; item for an inactive or unknown group → `skipped` with reason (**Review Focus 2**); an item past its `deadline` while blocked → emits `send.late` once.
  - `splitText(text: string, max = 1800): string[]` — split on line boundaries, never inside a line unless the line alone exceeds `max`.

- [ ] **Step 1: Failing tests (FakeClock + FakeChannel)**:
```ts
// same idempotencyKey twice → one row, second returns duplicate: true
// 10 items to 10 threads at once → at most 6 sent in the first minute
// with small test limits set via settings: items to one thread respect the spacing and the 10-minute window
// family thread at 22:00 VN → not sent until 07:00; same thread with an incoming message at 21:55 → sent
// priority 0 queued after priority 3 → sent first
// send error ×3 → state failed after the 15-min retry; alert emitted
// enqueue to a group then setGroupActive(false) → skipped with reason "group inactive"
// splitText of 3 lines of 1000 chars → 3 parts, none > 1800
// restart: a "sending" row at start-up becomes "queued" again only if no SentRef was recorded
```
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the outbox, rate limiter and dispatcher"`

### Task 12: Broadcasts, shadow drafts and the test allow-list  ⚠ Amended: M2, M13, M24

**Files:** Create `packages/core/src/outbox/broadcast.ts`, extend `outbox.ts`, migration `005_drafts_broadcasts.sql` + tests.

**Interfaces:**
- Produces:
  - `class Broadcasts { create(b: { threadIds: string[]; message: Omit<OutgoingMessage, "threadId" | "threadKind">; requestedBy: string; feature: string }): { id: string; needsConfirmation: boolean }; confirm(id, by): void; cancel(id, by): void; progress(id): { total; sent; skipped; cancelled; nextAt?: Date } }` — items released one at a time; the next item's `notBefore` = previous `sent_at` + random 15–40 s; `needsConfirmation` when `threadIds.length > 5`.
  - Outbox mode hook: `Outbox.enqueue` consults `modeOf(feature)` (Task 13 provides `ModeRegistry`; here inject `modeOf: (feature) => Mode`): `shadow` → row stored with state `draft`, never dispatched; `off` → not stored, returns `{ id: "", duplicate: false, dropped: true }`.
  - Test mode: when `machine.testMode` is true, the dispatcher marks every item whose `threadId` is not in `testAllowList` as `skipped` with reason `"test mode: not on allow-list"` — checked again immediately before `channel.send`.
  - `Drafts { list(filter: { feature?; since? }): DraftItem[]; summaryForDay(date): { byFeature: Record<string, number>; byClass: Record<string, number> } }`.

- [ ] **Step 1: Failing tests**: broadcast to 3 groups sends them ≥ 45 s apart; to 6 groups → `needsConfirmation` and nothing sent before `confirm`; `cancel` after 2 → remaining `cancelled`; restart mid-broadcast continues without resending; shadow feature → `draft` rows, `FakeChannel.sent` empty; test mode + thread not allowed → `skipped`, even if inserted directly in the DB as `queued`.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add staged broadcasts, shadow drafts and the test allow-list"`

### Task 13: Actions, permissions, modes, audit and intent resolution  ⚠ Amended: M1, M2, M8, M13, M21, M22

**Files:** Create `packages/core/src/commands/{action,bus,permissions,modes,audit,intent}.ts`, migration `006_commands.sql` + tests.

**Interfaces:**
- Consumes: `Directory.rolesOf`, `Outbox`, `SettingsRegistry`, logger, `withCorrelation`.
- Produces:
  - `type Mode = "off" | "shadow" | "confirm" | "auto"`; `class ModeRegistry { get(feature): Mode; set(feature, mode, by, reason): void; defaults(feature, mode): void }` (runtime-only, table `feature_modes`; `set` to `auto` requires `by` to have role `bql` or `admin`).
  - `type Requester = { kind: "scheduler" } | { kind: "person"; zaloId: string; threadId: string }`.
  - `defineAction<A>(d: { id: string; feature: string; args: z.ZodType<A>; permission: PermissionRule[]; idempotencyKey: (a: A) => string; run: (ctx: ActionCtx, a: A) => Promise<ActionResult> }): ActionDef<A>`.
  - `type PermissionRule = "scheduler" | \`role:${Role}\` | \`role:${Role}(own-class)\``.
  - `class CommandBus { register(a: ActionDef<any>): void; run(cmd: { action: string; args: unknown; requester: Requester; reason: string }): Promise<CommandOutcome> }` where `CommandOutcome = { status: "done" | "duplicate" | "denied" | "invalid" | "awaiting_confirmation" | "error"; result?; messageVi?: string; auditId: string }`. Order: validate args → permission → mode (`off` → dropped; `shadow` → `run` executes with a ctx whose `send` writes drafts; `confirm` → opens an approval via `ctx.ask` (Task 16 provides; inject) and returns `awaiting_confirmation`; `auto` → run) → idempotency (table `idempotency(key, outcome_json)`) → `run` in try/catch → audit row (`audit(id, at, correlation_id, actor, action, args_json, status, result_json, reason)`).
  - `interface IntentResolver { resolve(input: { text: string; requester: Requester; threadKind: GroupKind | "dm"; allowed: ActionSummary[] }): Promise<Intent | null> }`; `type Intent = { action: string; args: unknown; confidence: number; source: "rule" | "ai" }`; `class RuleIntentResolver` built from features' declared patterns (`{ action, patterns: RegExp[] /* over foldVi(text) */, args: (m: RegExpMatchArray) => unknown }`); `chainResolvers(...r): IntentResolver` (first non-null with `confidence ≥ 0.7` wins).

- [ ] **Step 1: Failing tests**: invalid args → `invalid` with a Vietnamese `messageVi`; `role:gv(own-class)` allows a GV of B1.7 for `classId: "B1.7"` and denies for `"B2.2"`; same idempotency key → `duplicate` and `run` called once; a throwing `run` → `error`, audit row written, bus keeps working; `ModeRegistry.set("x", "auto", personWithoutBqlRole)` throws (the admin page acts as `admin`, since only someone at the machine with the token can reach it); rule resolver matches `"trang thai"` from NFD `"Trạng thái"`.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add actions, permissions, feature modes, audit and intent rules"`

### Task 14: Features, plugin host and templates  ⚠ Amended: M6, M7, M9, M10, M20, M22

**Files:** Create `packages/core/src/features/{feature,plugin-host,templates}.ts` + tests.

**Interfaces:**
- Consumes: everything in Tasks 6–13 (injected as a `Platform` object).
- Produces:
  - `defineFeature(f: FeatureDef): FeatureDef` with `FeatureDef = { id: string /* kebab-case */; version: string; title: { vi: string; en: string }; source: string[]; settings: { schema: z.ZodType; defaults: unknown }; defaultMode: Mode; actions?: ActionDef[]; observers?: Observer[]; jobs?: JobDef[]; workflows?: WorkflowDef[]; intents?: RuleIntent[]; templatesDir?: string; migrations?: Migration[]; selfTest?: (ctx) => Promise<void> }`.
  - `type Observer = { id: string; on: keyof CoreEvents; filter?: (e) => boolean; handle: (ctx: FeatureCtx, e) => Promise<void> }`.
  - `FeatureCtx` = the table of §4.4: `send`, `broadcast`, `db` (a wrapper that throws if SQL touches a table not prefixed `f_<id>_` for writes; reads of core tables allowed), `ai`, `ask`, `directory`, `schedule`, `settings`, `log`, `audit`, `clock`, `templates.render(name, data, lang = "vi")`.
  - `definePack<S>(p: { id: string; migrations: Migration[]; services: (platform: Platform) => S; features: FeatureDef[] }): PackDef<S>` — a pack's shared services (Linglot's domain layer: classes, weeks, assignments, submissions; see the feature architecture doc §2) are created once and exposed to that pack's features as `ctx.pack`. Pack tables are prefixed `p_<packId>_` and are writable only through the pack's services; features stay isolated from each other.
  - `class PluginHost { load(pack: PackDef<unknown>, enabled: string[]): LoadReport; report(): LoadReport }` with `LoadReport = { loaded: string[]; failed: { id: string; reasonVi: string }[] }` — one feature failing (bad settings, migration error, duplicate action id) does not stop the others; three consecutive errors from one job pause that job and raise an alert.
  - `renderTemplate(source: string, data: Record<string, unknown>): string` — `{{name}}`, `{{#each list}}…{{/each}}`, `{{#if x}}…{{/if}}`; missing variable → throws `TemplateError` naming it (never renders an empty hole). Every template `<name>.md` has a sibling `<name>.sample.json`; `self-test` renders each template with its sample, and a template without a sample makes the feature fail to load.

- [ ] **Step 1: Failing tests**: feature with invalid defaults → in `failed` with Vietnamese reason, others loaded; feature writing to `f_other_x` → throws; template with a missing variable throws naming the variable; three failing job runs → job paused + alert emitted.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add feature definitions, the plugin host and strict templates"`

### Task 15: Scheduler  ⚠ Amended: M10, M13, M20

**Files:** Create `packages/core/src/scheduler/scheduler.ts`, migration `007_jobs.sql` + tests.

**Interfaces:**
- Consumes: `Clock`, `Db`, `PluginHost` job registration, `withCorrelation`.
- Produces:
  - `type JobDef = { id: string; schedule: (settings, classId?) => ScheduleSpec; perClass?: boolean; catchUpMinutes: number; run: (ctx, info: { classId?: string; scheduledFor: Date; late: boolean }) => Promise<void> }`; `type ScheduleSpec = { cron: string /* croner syntax, evaluated in Asia/Ho_Chi_Minh */ } | { at: Date }`.
  - `class Scheduler { start(): void; stop(): Promise<void>; regenerate(feature?: string): void /* after settings/timetable change */; pause(jobKey, reason); resume(jobKey); list(): JobRow[] }` — rows `jobs(key, feature, job_id, class_id, next_run_at, last_run_at, last_status, paused_reason)`. On start, a job whose `next_run_at` is in the past runs once if within `catchUpMinutes`, otherwise is recorded `skipped` and reported via `alerts`. **Clock sanity:** the scheduler reads the last clock-drift result (`doctor`'s check, refreshed hourly by `core-maintenance`); while drift is above 2 min it holds jobs whose sends have `audience: "family"`, raises one warn alert, and releases them when the clock is sane again (still inside their catch-up window). A run is recorded `running` before and `done|error` after; a `running` row found at start is treated as interrupted and re-run only if within the catch-up window (actions are idempotent, Task 13).

- [ ] **Step 1: Failing tests** (FakeClock, run under `TZ=UTC` — **Review Focus 4**): cron `0 10 * * 0` fires at Sunday 10:00 VN = 03:00Z; bot "down" from Sat 16:00 to Sat 17:30 with `catchUpMinutes: 180` → Saturday 17:00 job runs at 17:30 with `late: true`; down until Sun 08:00 → skipped and alerted; per-class job regenerated after a class override changes its time.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the persistent scheduler with catch-up windows"`

### Task 16: Workflows, approvals and asking a person  ⚠ Amended: M1, M12, M13, M25

**Files:** Create `packages/core/src/workflows/{engine,ask}.ts`, migration `008_workflows.sql` + tests.

**Interfaces:**
- Consumes: `Outbox`, `Scheduler` (timers), `EventBus` (`message.received`), `Directory`.
- Produces:
  - `defineWorkflow<S, D>(w: { id: string; initial: S; states: Record<S, { onEnter?; on?: Record<string /*event*/, (ctx, data, payload) => Promise<S>>; timeoutAfter?: (data) => Date; onTimeout?: (ctx, data) => Promise<S> }>; final: S[] }): WorkflowDef`; `WorkflowEngine.start(def, data): string`, persisted in `workflows(id, def_id, state, data_json, next_timeout_at, updated_at)`.
  - `ctx.ask(q: { to: { zaloId?: string; threadId?: string }; textVi: string; kind: "approval" | "question"; deadline?: Date; remindAt?: Date[]; escalateTo?: string[]; context: Record<string, unknown> }): AskHandle` — sends the question with a short code (`#A12` for approvals, `#E12` for questions; counter per kind, never reused), and resolves when the asked person replies by: quoting the bot's message, writing the code, or reacting 👍 (approval only). Replies `ok|đồng ý|duyệt|👍` → `approved`; text after the code → `answered` with the text; reminders at `remindAt`; at `deadline` → `escalateTo` next person, or `expired` when none remain.
  - `AskHandle = { id: string; code: string; result(): Promise<{ outcome: "approved" | "answered" | "rejected" | "expired"; text?: string; by?: string }> }` — survives restarts (stored in `asks(...)`).

- [ ] **Step 1: Failing tests**: approval answered by 👍 on the bot's message → `approved`; by `"#A3 ok"` → `approved`; by `"#E4 Lớp nghỉ thứ 5"` → `answered` with text `"Lớp nghỉ thứ 5"`; a reply from someone not asked → ignored; reminder sent at `remindAt`; escalation then `expired`; engine restarted between ask and reply → still resolves.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add persisted workflows, approvals and escalation"`

### Task 17: The message pipeline and relevance  ⚠ Amended: M3, M5, M12, M13, M17, M20

**Files:** Create `packages/core/src/pipeline/{pipeline,relevance}.ts` + tests.

**Interfaces:**
- Consumes: `Archive`, `Directory`, `EventBus`, `PluginHost` observers, `IntentResolver`, `CommandBus`, `Outbox`.
- Produces:
  - `relevance(e: IncomingEvent, me: { id: string; names: string[] }, group?: GroupRecord): "addressed" | "observe" | "ignore"` — addressed: DM; any message in a `control` or `test` group; `mentions` includes `me.id`; `quote.senderId === me.id`; `foldVi(text)` starts with one of `me.names` folded (default `["linglot", "bot"]`). In `main`/`private`/`one_to_one` groups everything else is `observe`; `unknown` groups → `observe`.
  - `class Pipeline { handle(e: IncomingEvent): Promise<void> }` — new correlation ID → `archive.record` (stop if duplicate) → `directory` updates for group events → `bus.emit("message.received" | "group.changed")` (observers) → if addressed: resolve intent → `CommandBus.run` → reply with `messageVi` via outbox (priority 1). If no intent is found: in control/test/DM threads reply with a short help text (template `core/help`); elsewhere do nothing. **Phase 0 never replies in main, private or 1-1 groups**: `pipeline.replyKinds` setting, default `["control", "test", "dm"]`.

- [ ] **Step 1: Failing tests**: a message in a main group mentioning the bot is archived and observed but gets no reply (Phase 0 setting); `"Trạng thái"` (NFD) in the control group runs the status action; a duplicate event runs nothing twice; an observer throwing does not stop the intent path.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the message pipeline and relevance rules"`

---

## Part D: Integrations

### Task 18: AI gateway (port, tiers, breaker, ledger)

**Files:** Create `packages/ai/src/{gateway,providers,tiers,breaker,ledger,prompts}.ts`, migration in the package `001_ai.sql`; port `zalo-bot/test-ai.mjs` checks to `packages/ai/src/*.test.ts`.

**Interfaces:**
- Consumes: `Db`, `Clock`, secrets via `getSecret(name)` (injected), settings scope `"ai"`.
- Produces (implements the types declared in `packages/core/src/ai/types.ts`, Task 10):
  - `interface AiClient { extract<T>(schema: z.ZodType<T>, input: AiInput, o: { tier: Tier; feature: string; prompt: string }): Promise<T>; write(input: AiInput, o): Promise<string>; classify<K extends string>(options: K[], input: AiInput, o): Promise<{ choice: K; confidence: number }> }`; `type Tier = "fast" | "vision" | "writer"`; `type AiInput = { text?: string; images?: string[]; system?: string }`.
  - Provider config (settings `ai.providers[]`) keeps the prototype's shape (`name, type: openai|anthropic, baseUrl, model, keyName, extra, enabled`) plus `tiers: Tier[]`.
  - `extract` asks for JSON, parses, validates with zod; on failure retries once with the validation error appended; then throws `AiSchemaError`.
  - Circuit breaker per provider: 3 failures within 5 min → skipped for 10 min.
  - Ledger `ai_calls(at, feature, tier, provider, model, prompt_id, prompt_version, input_tokens, output_tokens, cost_usd, ok, correlation_id)`; caps `ai.dailyUsd` / `ai.monthlyUsd`; at 80 % → alert once; at 100 % → every call with `o.essential !== true` throws `AiBudgetError`.
  - Prompts: files `packages/ai/prompts/<id>.v<N>.md` (and in packs: `packs/linglot/prompts/`), loaded by `prompts.get(id)` returning `{ id, version, text }`.

- [ ] **Step 1: Port the 13 prototype checks** (fallback past 429/401/empty/timeout; skip disabled/no model/no key; Claude adapter headers; keyless provider; clear errors; model list; memory trimming dropped — memory is not part of the gateway any more) **and add**: schema retry then `AiSchemaError`; breaker opens after 3 failures and closes after 10 min (FakeClock); budget 80 % alert, 100 % refusal; ledger row per call.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Port the AI gateway with tiers, breakers and a cost ledger"`

### Task 19: Zalo channel  ⚠ Amended: M12, M16, M17, M27

**Files:** Create `packages/channel-zalo/src/{zalo-channel,normalize,session,takeover}.ts` + tests (unit tests on recorded, anonymised zca-js payload fixtures in `packages/channel-zalo/fixtures/`).

**Interfaces:**
- Consumes: `Channel` types (Task 8), `Clock`, logger, `onQr: (png: Buffer) => void` callback (admin page shows it, Task 24).
- Produces:
  - `class ZaloChannel implements Channel` — `constructor(o: { sessionFile: string; selfNames: string[]; onQr; clock; log })`. Sign-in: saved session, else QR flow (zca-js `loginQR`, QR PNG passed to `onQr`, never opened on screen). Session refreshed to disk every 30 min (atomic write: temp + rename). Listener with `retryOnClose`.
  - `normalizeZca(msg: unknown, ownId: string): IncomingEvent | null` — text, mentions, quote, attachments (photo/file/link), reactions, group events; returns `null` for own messages.
  - `class TakeoverGuard { onClose(code: number, at: Date): "retry" | "stop" }` — codes 3000/3003 twice within 10 min → `"stop"` (emit `channel.status` with `connected: false` and reason `"another session"`).
  - `send` maps `OutgoingMessage` to `api.sendMessage` (text, quote, mentions) and attachments; `react` to `api.addReaction`. Images need zca-js's `imageMetadataGetter`; Phase 0 supports text only and throws `NotSupportedError` for images (Phase 3 adds sharp).
- `scripts`: none; the live check is the `check` command (Task 23).

- [ ] **Step 1: Failing tests**: each fixture normalizes to the expected `IncomingEvent` (text with NFD diacritics passes through unchanged; normalization to NFC happens in matchers); own message → `null`; takeover guard: 3000 then 3003 within 10 min → `"stop"`, 3000 then 3000 after 11 min → `"retry"`; session write is atomic (a crash mid-write leaves the old file).
- [ ] **Step 2: Contract run on a fake zca-js API** (a stub object shaped like zca-js's `api`) via `runChannelContract`.
- [ ] **Step 3–4: implement → PASS.**
- [ ] **Step 5: Commit** `"Add the Zalo channel with takeover protection"`

### Task 20: Host layer (Windows service, dev, Linux)  ⚠ Amended: M27

**Files:** Create `packages/host/src/{host,run,dev,linux}.ts`, `packages/host/src/windows/{service,secrets,checks}.ts` + tests.

**Interfaces:**
- Produces:
  - `interface Host { kind: MachineConfig["host"]; paths: { root: string; data: string; bin: string; versions: string; currentFile: string }; secrets: SecretStore; service: ServiceControl; checks(): Promise<HostCheck[]> }`.
  - `interface SecretStore { get(name: string): Promise<string | undefined>; set(name: string, value: string): Promise<void>; list(): Promise<string[]> }` — Windows: DPAPI `LocalMachine` scope via `powershell -NoProfile -ExecutionPolicy Bypass -Command` using `[System.Security.Cryptography.ProtectedData]`, values passed on stdin (never on the command line), stored in `data/config/secrets.enc` (JSON of base64 blobs); dev: `.data/config/secrets.dev.json` with a warning at start; Linux: file mode 600.
  - `interface ServiceControl { install(o: { name: "LinglotAssistant"; display: "Linglot Assistant"; exe: string; args: string[] }): Promise<void>; uninstall(); start(); stop(); status(): Promise<"running" | "stopped" | "missing">; disable(): Promise<void> }` — Windows via WinSW 2.12.0 (`bin/service/LinglotAssistant.exe` + generated XML: `onfailure restart` delays 10 s/30 s/60 s, `startmode Automatic`, log mode `roll`).
  - `HostCheck = { id: string; ok: boolean; messageVi: string; fixVi?: string }` — Windows checks: power plan sleep on AC = never (`powercfg /query`), free disk ≥ 2 GB, data folder ACL, time sync service running.
  - `runCommand(cmd: string, args: string[], o?: { input?: string; cwd?: string }): Promise<{ code: number; stdout: string; stderr: string }>` — the only process launcher in this package; tests inject a fake.
  - `createHost(cfg: MachineConfig, root: string): Host`.

- [ ] **Step 1: Failing tests (fake `runCommand`)**: DPAPI `set` passes the value on stdin, not in args; `get` round-trips through the fake; WinSW XML contains the three restart delays and quotes paths with spaces (`C:\Linglot Test\bin\node\node.exe` — **Review Focus 5**); `checks()` parses a sample `powercfg` output into `ok: false` with a Vietnamese fix.
- [ ] **Step 2: Windows-only integration test** (skipped elsewhere): real DPAPI round-trip in a temp dir named `dữ liệu thử nghiệm`.
- [ ] **Step 3–4: implement → PASS.**
- [ ] **Step 5: Commit** `"Add the host layer: Windows service, secrets, checks"`

### Task 21: Alerts (Telegram, e-mail)  ⚠ Amended: M13

**Files:** Create `packages/core/src/alerts/alerts.ts` + tests.

**Interfaces:**
- Produces: `type Alert = { level: "info" | "warn" | "critical"; key: string /* dedupe key */; titleVi: string; detailVi: string; at: Date }`; `interface AlertSink { name: string; send(a: Alert): Promise<void> }`; `TelegramSink(o: { botToken; chatId })` (fetch to Bot API `sendMessage`), `EmailSink(o: { smtpHost; port; user; pass; from; to: string[] })` (nodemailer); `class Alerts { raise(a: Omit<Alert, "at">): void; drainPendingFiles(dir: string): Promise<void> }` — same `key` within 1 h is sent once; `critical` → all sinks; `warn` → Telegram + the next digest; `info` → digest only. `drainPendingFiles` sends alerts the launcher wrote to `data/alerts/pending/*.json` while the bot was down, then deletes them.

- [ ] **Step 1: Failing tests (fetch and transport stubbed)**: dedupe within 1 h; critical goes to both sinks; a failing sink does not block the other; pending files drained once.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add alerts by Telegram and e-mail"`

### Task 22: Backup, restore and moving machines  ⚠ Amended: M15, M20, M27

**Files:** Create `packages/core/src/backup/{backup,crypto}.ts` + tests.

**Interfaces:**
- Produces:
  - `createBackup(o: { dataDir: string; outFile: string; includeMedia: boolean; db: Db }): Promise<{ file: string; bytes: number }>` — DB via `db.backup()` (consistent), plus `config/`, `zalo/`, a `manifest.json` (`{ createdAt, version, host, includesMedia, forMove: boolean }`), packed with the `tar` package as `.tar.gz`.
  - `encryptFile(inFile, outFile, passphrase)` / `decryptFile(...)` — AES-256-GCM, key from scrypt (N=2^15, r=8, p=1, 16-byte salt), header `LGLBK1`.
  - `restoreBackup(o: { file: string; dataDir: string; passphrase?: string }): Promise<void>` — refuses if `dataDir/db` exists unless `force`; writes into a temp dir then renames into place.
  - `prepareMove(host: Host, o): Promise<string>` — backup with `forMove: true`, then `host.service.stop()` and `host.service.disable()`, then writes `data/MOVED.txt` (the bot refuses to start while it exists, with a Vietnamese message).
  - `nightlyBackup` job (core feature `core-maintenance`, Task 23 registers it): 02:30 VN, keep last 30, copy to `backupCopyDir` encrypted if set; `integrityCheck` after.

- [ ] **Step 1: Failing tests**: backup → restore into a fresh dir gives an identical DB row count and config files, in a path with spaces and Vietnamese (**Review Focus 5**); wrong passphrase → clear error, nothing written; `MOVED.txt` present → `start` refuses; keeps exactly 30.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add backups, encrypted copies, restore and machine moves"`

---

## Part E: The running program

### Task 23: The bot app and its command line  ⚠ Amended: M6, M7, M11, M16, M18, M19, M20

**Files:** Create `apps/bot/src/{main,compose}.ts`, `apps/bot/src/cli/*.ts`, `packages/core/src/health/{heartbeat,self-test,doctor}.ts` + tests.

**Interfaces:**
- Consumes: everything above; `@linglot/pack-linglot` default export `pack: { features: FeatureDef[]; defaultsYaml: string; recognition: … }`.
- Produces:
  - `compose(o: { dataDir: string; host: Host; channel: Channel; ai: AiClient; clock: Clock; dryRun: boolean }): Bot` with `Bot = { start(): Promise<void>; stop(): Promise<void>; status(): BotStatus }`.
  - `writeHeartbeat(file, status)` every 30 s: `{ at, version, pid, channel: ChannelStatus, queue: { queued, drafts }, features: LoadReport }`.
  - CLI (`node bot.mjs <command>`):
    - `start [--dry-run]`
    - `self-test [--data <dir>]` — no network: load all features, validate settings against the given data dir's overrides, run migrations on a **copy** of its DB, render every template with each feature's sample data; exit 0/1 with a Vietnamese summary.
    - `check` — if the admin API answers on `127.0.0.1:<adminPort>`, call `GET /api/check` (the running bot runs the read-only contract and returns it); otherwise refuse with "Bot đang không chạy; `check` không đăng nhập Zalo từ bản phát triển" unless `--allow-signin` **and** `machine.host === "dev"` **and** the user confirms the production bot is stopped.
    - `doctor` — host checks + DB integrity + settings validity + secrets present + heartbeat age + last backup age + GitHub token expiry (from secret metadata) + clock drift (HTTP `Date` header of `https://www.google.com` vs local, > 2 min → warn); prints ✓/✗ lines in Vietnamese.
    - `migrate [--dry-run] [--data <dir>]` — runs pending migrations (core, pack, features) with the backup/restore of Task 6; `--dry-run` runs them on a copy and prints what would change. Used by the updater (Task 26).
    - `backup [--media] [--for-move]`, `restore <file>`, `features`, `simulate --days N` (testkit, Task 31).
  - Core maintenance feature `core-maintenance` (in `packages/core/src/health/`): nightly backup, archive/media/log purges, daily integrity check, `alerts.drainPendingFiles` at start.

- [ ] **Step 1: Failing tests**: `compose` with fakes starts, processes a control-room "trạng thái" end to end, and writes a heartbeat; `self-test` against a data dir whose override is now invalid exits 1 naming the setting; `check` with no admin API refuses; `MOVED.txt` blocks `start`.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the bot app, its command line and health checks"`

### Task 23b: Test bot (on the runtime package)

**Files:** Create `packages/runtime/src/compose.ts` (moved from `apps/bot`, M11), `packages/testkit/src/test-bot.ts`, `packages/testkit/fixtures/echo-pack/` + tests.

**Interfaces:**
- Consumes: `compose` (`@linglot/runtime`), FakeChannel, FakeClock, FakeAi.
- Produces: `createTestBot(o?: { start?: Date; pack?: PackDef<unknown>; enabled?: string[]; modes?: Record<string, Mode>; machine?: Partial<MachineConfig> }): Promise<TestBot>` with `TestBot = { channel: FakeChannel; clock: FakeClock; ai: FakeAi; bot: Bot; dir: string; restart(): Promise<void>; say(threadId: string, fromId: string, text: string): Promise<void>; run(ms: number): Promise<void> }` (Task 31 adds `simulateDays`).

- [ ] **Step 1: Failing test**: with the echo pack, `say(controlId, bqlId, "bot ping")` → one reply "pong" in `channel.sent`; `restart()` keeps the DB and pending outbox rows; a temp dir named `dữ liệu thử nghiệm` works.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the test bot on the runtime package"`
### Task 24: Admin page  ⚠ Amended: M5, M8, M18

**Files:** Create `packages/admin/src/{server,auth,api,layout}.ts`, `packages/admin/src/pages/*.ts` + tests.

**Interfaces:**
- Consumes: `Bot.status()`, `ModeRegistry`, `SettingsRegistry`, `Drafts`, `Directory.unconfirmed()`, `SecretStore`, `ZaloChannel` QR callback, launcher IPC (`requestUpdate()`, `requestRollback()`, `updateStatus()`) from Task 25.
- Produces:
  - `startAdmin(o: { port: number; tokenFile: string; deps }): Promise<{ close(): Promise<void>; url: string /* with ?t=<token> */ }>` — `node:http` only; binds `127.0.0.1`; token = 32 random bytes hex in `data/config/admin-token`; accepted from the `t` query on first load, then an `HttpOnly; SameSite=Strict` cookie; every request checks the token and `Host ∈ {127.0.0.1:<port>, localhost:<port>}`; state-changing requests are `POST` with a per-session CSRF field.
  - Screens (Vietnamese, server-rendered HTML, one shared CSS, base font 18 px): `/` Trạng thái; `/zalo` QR (auto-refresh 5 s while `needsQr`); `/tinh-nang` modes + drafts per feature (mode change to `tu-dong` needs a confirm step, records `by: "admin-page"`); `/cai-dat` keys (write-only fields; shows "đã có" / "chưa có", never the value), overrides with "đặt lại", people and roles, test allow-list; `/bao-tri` update/rollback/backup/restore/move/recent errors/"Báo lỗi cho Tri" (zip of last 3 days of logs + heartbeat + doctor output, no archive, no secrets).
  - JSON API for CLI and launcher: `GET /api/status`, `GET /api/check`, `POST /api/update`, `POST /api/rollback`.

- [ ] **Step 1: Failing tests (real server on an ephemeral port)**: no token → 401; wrong `Host` (`evil.example:47800`) → 403; POST without CSRF → 403; secrets page response never contains a stored key's value; mode change to `tu-dong` without the confirm step → unchanged.
- [ ] **Step 2–4: FAIL → implement → PASS.** Manual: page readable at 125 % Windows scaling on a 1366×768 screen.
- [ ] **Step 5: Commit** `"Add the local admin page"`

### Task 25: Launcher: supervisor and IPC  ⚠ Amended: M20, M27

**Files:** Create `apps/launcher/src/{main,supervisor,ipc,pointer}.ts` + tests. Node built-ins only (Task 2 rule `launcher-no-deps`).

**Interfaces:**
- Produces:
  - `readPointer(root): string | null`; `writePointer(root, version)` — write `current.txt.tmp`, `fs.renameSync` over `current.txt` (atomic on NTFS for same-volume rename).
  - `class Supervisor { constructor(o: { root; nodeExe; clock?; spawn? }); start(): void; stop(): Promise<void> }` — forks `versions/<current>/bot.mjs start` with an IPC channel and `cwd` = that version folder; restarts on exit with back-off 5 s, 30 s, 2 min, 10 min (reset after 1 h up); kills and restarts when `data/health.json` is older than 3 min; after 5 crashes in 30 min writes a critical alert file to `data/alerts/pending/` and keeps retrying every 10 min.
  - IPC messages bot → launcher: `{ type: "update-request" } | { type: "rollback-request" } | { type: "status-request" }`; launcher → bot: `{ type: "update-status"; status: UpdateStatus }`. `UpdateStatus` is also written to `data/update-status.json`.
  - **Boot shim** `bin/launcher/boot.mjs` (≈ 50 lines, shipped by the installer, never updated by the updater): the Windows service runs `node boot.mjs`; it reads `bin/launcher/current.txt`, runs `bin/launcher/<v>/launcher.mjs`, and if a launcher version that was just switched to exits within 60 s twice in a row, writes the previous version back to `bin/launcher/current.txt` and starts that (§7.5). Test: a fake new launcher that exits immediately twice → the old one is running and the pointer is reverted.
  - Launcher alerting while the bot is down: Telegram only (token and chat id read through DPAPI with the same PowerShell call as Task 20, reimplemented with `node:child_process` — no package imports), plus a pending file for e-mail.

- [ ] **Step 1: Failing tests (fake spawn + FakeClock-like injected timers)**: crash → restart after 5 s, then 30 s; stale heartbeat → restart; 5 crashes in 30 min → alert file; `writePointer` interrupted between temp write and rename leaves the old pointer readable; paths with spaces (`C:\Linglot Test`).
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the launcher supervisor and IPC"`

### Task 26: Launcher: updater and rollback  ⚠ Amended: M6, M18, M19, M20, M27

> **As built:** the repo is public: releases are read without a token (token support stays optional,
> with no expiry). The launcher updates by itself every night at `updates.autoAt` (Task 32b,
> `apps/launcher/src/auto-update.ts`), and "Cập nhật bây giờ" updates at once; the launcher also
> checks GitHub when the page asks for its status, at most every 10 minutes.

**Files:** Create `apps/launcher/src/{updater,github}.ts` + tests.

**Interfaces:**
- Consumes: `readPointer`/`writePointer`, `Supervisor`, IPC (Task 25); release manifest format (Task 27).
- Produces:
  - `type UpdateStatus = { state: "idle" | "checking" | "downloading" | "verifying" | "testing" | "switching" | "watching" | "done" | "rolled_back" | "failed"; from?: string; to?: string; messageVi: string; at: string }`.
  - `latestRelease(o: { repo; token?: string; fetchImpl? }): Promise<{ version: string; build: number; notesMd: string; assetUrl: string; shaUrl: string } | null>` — GitHub REST `GET /repos/{repo}/releases/latest`; private repo → `Authorization: Bearer <token>`; asset download with `Accept: application/octet-stream`.
  - `runUpdate(o): Promise<UpdateStatus>` — steps of §7.4: compare `build` with the running manifest; download to `versions/<v>.zip.part`, verify SHA-256, extract with Windows' built-in `tar.exe -xf` into `versions/<v>/`; check `manifest.minLauncher` ≤ own version (else stage launcher update, §7.5); run `node versions/<v>/bot.mjs self-test --data <dataDir>` (exit 0 required); backup DB; stop bot; `bot.mjs migrate` (new version); `writePointer(v)`; start; **watch 5 min**: process alive, heartbeat fresh, `features.failed` empty (Zalo connection ignored). Any failure before `writePointer` → delete nothing, state `failed`, old bot keeps running. Failure during watch → `writePointer(old)`, restart old, state `rolled_back` (DB not restored — migrations are additive). Migration failure → restore the DB backup, `writePointer(old)`.
  - `runRollback(o)` — switch to the newest other version in `versions/` (or a chosen one), no DB change.
  - Prune: keep the 3 newest versions plus the running one.
  - Token expiry: the token's expiry date is stored beside it (entered on the admin page); `doctor` and the digest warn from 30 days before.

- [ ] **Step 1: Failing tests (local fake release server via `node:http`, fake bot scripts that exit 0/1 or stop heart-beating)**: checksum mismatch → `failed`, pointer unchanged; self-test exit 1 → `failed`, pointer unchanged; new bot stops heart-beating at minute 2 → `rolled_back`, pointer = old; migration failure → DB restored + pointer old; success → pointer new, old version kept, 4th-oldest pruned; `minLauncher` higher → launcher staged, bot not switched.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the updater with verified downloads and rollback"`

### Task 27: Release bundles and the release workflow  ⚠ Amended: M20, M27

**Files:** Create `scripts/build-release.ts`, `.github/workflows/release.yml`, `test/repo/release.test.ts`.

**Interfaces:**
- Produces:
  - Bundle layout `linglot-<version>-win-x64.zip`: `bot.mjs` (esbuild bundle of `apps/bot`, `platform: node`, `format: esm`, externals `better-sqlite3`, `zca-js`, `nodemailer`, `@googleapis/sheets`), `node_modules/` (externals only, installed by `npm ci --omit=dev` from a generated `package.json` + lock subset), `launcher.mjs` (esbuild bundle of `apps/launcher`, no externals), `assets/` (pack defaults, templates, prompts, all `migrations/*.sql`), `manifest.json` `{ version, build, commit, node: "24.24.0", minLauncher, createdAt }`.
  - Version: `YYYY.M.D-<run_number>` (e.g. `2026.12.20-57`), `build` = GitHub `run_number` (monotonic).
  - `release.yml`: on `workflow_run` of CI completed with success on `main` → job `windows-latest`: checkout that commit, `npm ci`, `node scripts/build-release.ts`, then `node release/stage/bot.mjs self-test --data test/fixtures/sample-data` (fixture data dir), then **compatibility check**: download the previous release's bundle, migrate a copy of the sample DB with the **new** bundle, then run the **previous** bundle's `self-test` against it — must pass (§6.1). Publish a GitHub Release `v<version>` with the zip, its `.sha256`, and notes = concatenated bodies of `changes/*.md` added since the previous release tag, grouped by `kind` (core changes first, marked "Thay đổi lõi").
- [ ] **Step 1: Failing test**: `buildRelease({ outDir })` (run on the current platform) produces a zip whose `manifest.json` has the fields above and whose `bot.mjs` does not contain the string `zca-js` source (externalised) — `test/repo/release.test.ts`.
- [ ] **Step 2–4: FAIL → implement → PASS**; push; on GitHub the first release `v2026.…` appears with zip + sha256 + notes.
- [ ] **Step 5: Commit** `"Build Windows release bundles in CI and publish releases"`

### Task 28: Windows installer  ⚠ Amended: M27

**Files:** Create `installer/windows/{Cai dat Linglot.cmd,install.ts,winsw.xml.tmpl,shortcuts.ts}`, `scripts/build-installer.ts` + tests.

**Interfaces:**
- Produces:
  - `Linglot-CaiDat.zip` (built by `scripts/build-installer.ts`, attached to each release): `Cai dat Linglot.cmd`, `node/node.exe` (official 24.24.0 win-x64, checksum verified at build), `install.mjs` (bundled `install.ts`), `WinSW-x64.exe` 2.12.0 (checksum pinned in the script).
  - `Cai dat Linglot.cmd` (CRLF, ASCII only): `chcp 65001 >nul`, self-elevate once via `powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -Verb RunAs …"`, then `"%~dp0node\node.exe" "%~dp0install.mjs" %*`.
  - `install.ts` steps (each printed in Vietnamese, logged to `C:\Linglot\data\logs\install.log`, re-runnable): check Windows ≥ 10 19041, free disk ≥ 5 GB, internet; create `C:\Linglot\{bin,versions,data}`; copy node, `boot.mjs`, the launcher (as `bin\launcher\<v>\` with `bin\launcher\current.txt`) and WinSW into `bin\`; the service command is `bin\node\node.exe bin\launcher\boot.mjs`; ask on the console for the GitHub read-only token and its expiry (stored via DPAPI) — skipped when the repo is public; download and verify the latest release; `writePointer`; write `machine.yaml` (`host: windows-service`); lock `data\` ACL to SYSTEM + Administrators (`icacls`); install + start the service; set AC sleep to never (`powercfg /change standby-timeout-ac 0`); create desktop shortcuts **Bảng điều khiển Linglot** (URL with token), **Cập nhật Linglot** (same URL, `/bao-tri`), **Báo lỗi cho Tri** (`/bao-tri#bao-loi`); open the admin page.
  - Repair mode: an existing install is detected; files are refreshed, data untouched, service reinstalled only if missing.
- [ ] **Step 1: Failing tests (fake host + fake runCommand)**: second run does not duplicate the service or overwrite `data\`; token is never written to the log; shortcuts point to `127.0.0.1:47800` with the token.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the Windows installer"`

---

## Part F: The Linglot pack and proving features

### Task 29: Group registry feature  ⚠ Amended: M5, M7, M12, M13, M14, M26

**Files:** Create `packs/linglot/src/{index,recognition}.ts`, `packs/linglot/src/roster/{sheet-source,danh-sach}.ts`, `packs/linglot/features/group-registry/{index,actions,jobs,observers,intents}.ts`, `templates/vi/*.md`, `migrations/001_init.sql`, tests; `packs/linglot/config/defaults.yaml` (`group-registry` scope).

**Interfaces:**
- Consumes: `Directory`, `Channel.listGroups/groupMembers` (via ctx), `ctx.ask`, settings.
- Produces:
  - `recognizeGroup(name: string, cfg): { kind: GroupKind; classId?: string; studentName?: string; confidence: number }` — rules (from settings, defaults): control group names `["XÂY ZALO LÀM VIỆC"]`; test group `["Linglot – Thử nghiệm"]`; staff groups `["GV LINGLOT ONLINE"]`; one-to-one when the folded name contains `1-1`; main group: class code + `nhom chinh`; private: class code followed by a separator (`.`, `-`, space) and a remaining name. Class code regex from `zClassId`, matched on `foldVi`, case-insensitive (`b1.10` → `B1.10`, `ie9` → `IE9`).
  - `interface RosterSource { read(classId: string): Promise<{ name: string; row: number }[]> }`; `GoogleSheetRoster` (service-account JSON key in secrets as `GOOGLE_SA_JSON`; spreadsheet per class from settings `group-registry.sheets: Record<ClassId, string /* spreadsheet id */>`; tab whose folded title starts with `danh sach`); `CsvRoster` (tests and manual import).
  - `parseDanhSach(rows: string[][]): { name: string; row: number }[]` — find the header row containing a cell folding to `ho ten`; take that column's non-empty cells below until two consecutive empty rows; ignore numeric-only cells.
  - `matchStudent(candidate: string, roster: { id; name }[]): { id?: string; score: number; alternatives: { id; score }[] }` — score = max(token-set similarity of `foldVi`, equality of `compactVi`, given-name-only match bonus when unique in class); apply ≥ 0.90, confirm 0.60–0.90, unmatched < 0.60 (thresholds are settings).
  - Jobs: `sync` (at start and every 6 h): list groups → `upsertGroup` → `recognizeGroup` → `classifyGroup` (rule evidence) → for private groups `matchStudent` against the class roster; `rosterImport` (daily 06:00 and on command): read each class roster, show diff, apply.
  - Observers: `group.changed` (renamed/joined/left/removed) → re-recognize; removed → `setGroupActive(false)`.
  - Member roles in private groups: `inferMemberRole(member: { name: string; messages: string[] }, studentName: string): { role: "hs" | "ph"; confidence: number; evidence: string }` — rules: display name matches the student name → `hs` 0.8; messages with first-person "con"/"mẹ"/"bố"/"ba" referring to the child, or "cô ơi … cháu" → `ph` 0.75; writes homework photos → +0.1 `hs`; otherwise unknown.
  - Confirmation: unsure items batched into **one** ask per day in the control room listing up to 10 (`#G` codes, e.g. "#G7 nhóm 'B2.2. Minh Hiền' → Minh Hiền (B2.2)? Trả lời #G7 đúng / #G7 sai / #G7 là <tên>"); answers stored with `evidence.source = "person"`.
  - Intents: `"dong bo nhom"` → `registry.sync`; `"nhom chua khop"` → list unconfirmed; `"nhap danh sach <lop>"` → `registry.importRoster`.
  - Settings defaults (`group-registry`): `syncEveryHours: 6`, `apply: 0.9`, `confirm: 0.6`, `maxConfirmPerDay: 10`, `sheets: {}`.

- [ ] **Step 1: Failing tests** (invented names only):
```ts
expect(recognizeGroup("B1.10 NHÓM CHÍNH", cfg)).toMatchObject({ kind: "main", classId: "B1.10" });
expect(recognizeGroup("IE9- NHÓM CHÍNH- Linglot", cfg)).toMatchObject({ kind: "main", classId: "IE9" });
expect(recognizeGroup("B2.2. Minh Hiền", cfg)).toMatchObject({ kind: "private", classId: "B2.2", studentName: "Minh Hiền" });
expect(recognizeGroup("IELTS- NGỌC ÁNH 1-1", cfg).kind).toBe("one_to_one");
expect(recognizeGroup("XÂY ZALO LÀM VIÊC".normalize("NFD"), cfg).kind).toBe("control");
expect(parseDanhSach(sampleRows)).toHaveLength(11);            // header on row 3, "Vào từ 8/10" cells ignored
expect(matchStudent("NaUy", roster).id).toBe(idOf("Na Uy"));   // compact match ≥ 0.9
expect(matchStudent("Minh Trí", rosterWithTwoTri).score).toBeLessThan(0.9); // ambiguous → confirm
// rename event → classification updated, studentId kept; removed → inactive (Review Focus 2)
// a person-confirmed mapping is not changed by the next sync
```
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add the group registry feature"`

### Task 30: Control-room basics feature  ⚠ Amended: M1, M5, M13, M21, M24

> **As built:** broadcasts are test-only in Phase 0 (M24); `control.broadcast` is `noConfirm` and its
> internal second step `control.broadcastSend` has `requiresApproval: { role: "bql" }`, so a broadcast
> is approved exactly once, in every mode. The digest has no GitHub token warning (public repo).
> See `docs/features/control-room.md`.

**Files:** Create `packs/linglot/features/control-room/{index,actions,jobs,intents}.ts`, `templates/vi/{status,sent-today,broadcast-preview,broadcast-progress,digest,help}.md`, tests; defaults scope `control-room`.

**Interfaces:**
- Consumes: `Bot.status()` (via ctx platform info), `Archive`/outbox audit queries, `Broadcasts`, `Drafts.summaryForDay`, `Directory.unconfirmed()`, `Alerts` digest queue.
- Produces:
  - Actions (permission `role:bql`, `role:admin`; only from the control group or a DM from those roles): `control.status`, `control.sentToday({ classId? })`, `control.broadcast({ targets: string /* "B1.7, B2.2" | "tất cả nhóm chính" */, text })`, `control.help`.
  - Broadcast flow: resolve targets via the directory (classes → their main groups; "tất cả nhóm chính" → all active main groups) → reply with a preview (target list + text + `#A` code) → on approval `Broadcasts.create` (+ `confirm` automatically when the requester is BQL and the preview was approved) → progress replies at 50 % and done, at most two.
  - **First roles:** when the registry first classifies the control group, every human member of it is granted `bql`; Zalo IDs listed in `machine.yaml` `admins:` (Tri) get `admin`. Roles are editable on the admin page (Task 24, Cài đặt → people). Test: a fresh bot with the control group of 3 members grants `bql` to the 2 humans and not to the bot.
  - Job `digest` daily 07:30 VN: one control-room message: bot health line, yesterday's sends count, drafts summary by feature, unconfirmed registry items count, alerts of level info/warn since the last digest, GitHub token warning when < 30 days.
  - Intents (folded): `^(trang thai|tinh hinh bot)` → status; `^(bot )?da gui gi( hom nay)?( lop (\S+))?` → sentToday; `^gui (cac )?nhom (.+?):\s*([\s\S]+)$` → broadcast; `^(huong dan|giup|help)$` → help.
  - `defaultMode: "shadow"` like every new feature (§4.2). While in shadow its replies are drafts; Tri switches it to `auto` on the admin page after the first check (it only ever writes to the control group and the test group).
- [ ] **Step 1: Failing tests (test bot)**: "Trạng thái" (NFD) in the control group → status reply; same text from a non-BQL member → polite refusal; "gửi các nhóm B1.7, B2.2: Mai nghỉ học" → preview with `#A` code, nothing queued; "#A1 ok" → two queued broadcast items ≥ 45 s apart; "gửi các nhóm tất cả nhóm chính: …" with 15 main groups → preview says 15 and needs approval; digest at 07:30 is one message even with 30 drafts.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `"Add control-room basics: status, sent today, broadcast, digest"`

### Task 31: Simulation harness and the Phase 0 week  ⚠ Amended: M11, M13, M20

**Files:** Create `packages/testkit/src/{test-bot,simulate}.ts`, `apps/bot/test/phase0-week.test.ts`.

**Interfaces:**
- Produces: `createTestBot(o?: { start?: Date; features?: string[]; modes?: Record<string, Mode>; machine?: Partial<MachineConfig> }): Promise<TestBot>` with `TestBot = { channel: FakeChannel; clock: FakeClock; ai: FakeAi; bot: Bot; dir: string; restart(): Promise<void>; say(threadId, fromId, text): Promise<void>; run(ms): Promise<void> }`; `simulateDays(tb, days, script: { at: string /* "Mon 08:00" */; do: (tb) => Promise<void> }[])`.
- [ ] **Step 1: Write the week test** (start Monday 00:00 VN, 15 main groups + 30 private groups + control group in the fake channel):
  - Day 1: sync classifies all fixture groups; 3 unsure → one confirmation ask next morning at 07:30 digest.
  - Day 2 10:00: broadcast to 6 groups requested and approved; **restart at the 3rd send**; afterwards exactly 6 sent, none twice, gaps ≥ 45 s.
  - Day 3: a group renamed and another removed; queued send to the removed one → skipped.
  - Day 4: AI provider failing all day → nothing in Phase 0 depends on it; no crash; one warn alert.
  - Day 5: two Zalo takeovers within 10 min → channel stops, critical alert raised once.
  - Throughout: ≤ 20 sends/min, ≤ 1 message per 5 s per thread, no family-thread sends 21:30–07:00, `FakeChannel.sent` contains nothing to main/private groups except the approved broadcast.
- [ ] **Step 2: Run, fix what fails in the owning task's code, re-run → PASS.**
- [ ] **Step 3: `bot.mjs simulate --days 7`** runs the same scenario against the current settings and prints a Vietnamese summary.
- [ ] **Step 4: Commit** `"Add the simulation harness and the Phase 0 week"`

---

## Part G: Documents, install and acceptance

### Task 32: Agent and user documentation  ⚠ Amended: M18

**Files:** Modify `AGENTS.md`; create `docs/features/{_template,group-registry,control-room}.md`, `docs/huong-dan/{cai-dat,su-dung,cap-nhat,su-co,yeu-cau-tinh-nang,chuyen-may}.md`, `changes/README.md` (final).

- [ ] **Step 1: `AGENTS.md` final** — add the exact commands that now exist (`npm run check`, `node apps/bot/dist/... self-test`, `simulate`), how to add a feature (folder layout of §5, `defineFeature`, settings, templates, migrations, tests, change note), the safety list, and "how to tell a setting from a code change" with three examples each.
- [ ] **Step 2: Feature docs** from the template: purpose, for whom, when, which rule (`source`), exact Vietnamese messages, approvals, failure modes, how to switch off.
- [ ] **Step 3: Guides** in plain Vietnamese with screenshots of the admin page (taken from the running dev bot): install, daily use (control-room commands with examples, reading the digest, answering `#G`/`#A` codes, drafts), updating and rolling back, six trouble cases, asking an agent for a change, moving machines.
- [ ] **Step 4: Review by reading** — every command and path in the docs exists (`test/repo/docs-links.test.ts`: every `` `node …` `` and every relative link in `docs/huong-dan` and `AGENTS.md` resolves).
- [ ] **Step 5: Commit** `"Write the agent guide, feature docs and Vietnamese user guides"`

### Task 33: Install on this PC, acceptance and the shadow week

**Files:** Create `docs/acceptance/phase-0-windows-checklist.md`; delete `zalo-bot/` at the end.

- [ ] **Step 1: Clean-machine acceptance** on a VirtualBox Windows 11 VM (Tri's PC has no Hyper-V/Sandbox) as a **standard user** who elevates once: unblock the zip, install, admin page opens, QR shown (do not scan in the VM), update to a newer release, publish a deliberately broken release (self-test fails) → refused, old version runs; kill power during an update (VM hard reset at "switching") → next boot runs a complete version; rollback button; "Chuyển máy" then restore into a second VM. Record results in the checklist.
- [ ] **Step 2: Install on this PC** into `C:\Linglot\` (production host for now; dev clone stays at `D:\Linglot\Linglot-Automated`). Stop and do not run the old `zalo-bot` anymore. Scan the QR with the Linglot phone (cô Hà). Create the Zalo group "Linglot – Thử nghiệm" (bot, Tri, cô Hà) and add its ID to the test allow-list.
- [ ] **Step 3: Live checks** — `check` through the running service (read-only contract); in the test group: `trạng thái`, a broadcast to the test group only, a `#G` confirmation.
- [ ] **Step 4: Shadow week** — group-registry `shadow` → `auto` after the first sync looks right (it never posts to class groups); control-room `auto` (posts only in the control room). No fixed seven-day wait (Tri, 19/12/2026): the registry matches are reviewed with cô Hà and problems found in use are fixed as they come. The remote check (healthchecks.io) is left out for now.
- [ ] **Step 5: Retire the prototype** — remove `zalo-bot/` (the Zalo session is now under `C:\Linglot\data\zalo\`; the old `credentials.json` is deleted from disk, never committed).
- [ ] **Step 6: Commit** `"Accept Phase 0 and retire the prototype"`; Phase 0 exit criteria (parent §11) met.

---

## Exit criteria (from the designs)

- CI green; the first automatic release published with a Windows bundle that passed self-test and the previous-version compatibility check.
- Bot installed from the installer on this PC, running 7 days in shadow with zero unplanned restarts.
- Nothing sent outside the control room and the test group.
- Clean-VM acceptance checklist fully ticked.
