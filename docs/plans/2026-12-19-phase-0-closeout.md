# Phase 0 close-out (19/12/2026)

This note closes Phase 0 of the base platform. It records what was built, what was decided and why,
what was parked, and what to watch next. The build plan is
[2026-12-18-phase-0-base-platform.md](2026-12-18-phase-0-base-platform.md). The design is in
`docs/design/`.

The repository is public. This note holds no real names of students, parents or staff, no Zalo IDs
and no secrets.

## 1. What Phase 0 delivered

- The base platform is installed and running on the centre's PC as a Windows service, with a launcher
  that updates it by itself.
- Releases v2026.12.19-1 to v2026.12.19-8 are published. Each night at 03:00 (Vietnam time) the launcher
  can fetch the newest one, test it, switch to it and roll back if it does not run.
- The bot connects to Zalo with a saved session and has one control group and one test group. Sends to
  families are off (`broadcastTargets: test-only`).
- The core covers the outbox (limits, quiet hours, shadow drafts, no duplicates), commands with typo
  tolerance and approvals, a scheduler, a directory of groups and roles, an AI gateway with a budget,
  alerts to Telegram, backups, restore and move to another PC.
- The admin page (dashboard) is bilingual (Vietnamese, English or both). Alerts, templates and guides
  exist in both languages.
- Two real features run on the base: the control room and the group registry. Both start in shadow mode.
- The build passed a foolproof audit (task 32d) and a final whole-branch review. The review found 0
  Critical and 9 Important problems; all were fixed or ruled.
- Backups, Telegram alerts and the first update (to -7) were checked live on 19/12.

## 2. Rulings made during the build

Each ruling was a call made by the controller during the autonomous run. The "cost if wrong" is as
written in the ledger.

1. **Ask port ahead of its user (tasks 13 and 16).** Task 13 defines an `AskPort` interface and tests
   confirmation with a fake. Task 16 implements it. Why: task 13 comes before task 16. Cost if wrong: a
   small adapter.
2. **Runtime package from task 1.** Task 1 also creates the `packages/runtime` skeleton. Why: amendment
   M11 adds that package but the task 1 list did not. Cost if wrong: none.
3. **Portable Node for development.** Use Node from `.tools/` (ignored by git); `.nvmrc` still says
   24.24.0. Why: the winget installer needs an admin prompt and Tri was asleep. Cost if wrong: none.
4. **Compose lives in `packages/runtime`.** From task 23 on, the composition root is in the runtime
   package, not in `apps/bot`. Why: amendment M11 overrides the task 23 text. Cost: not recorded.
5. **Live install deferred.** Tasks 28 and 33 (real install, service, QR, VM) are built and tested with
   fakes overnight. The live acceptance waits for Tri. Why: they need admin rights, Tri and cô Hà. Cost
   if wrong: Phase 0 exit is not reached overnight.
6. **Branch protection on main.** Applied: it blocks force-push and deletion only. Why: Tri authorised
   repository work. Cost: not recorded.
7. **No merge to main overnight.** Work stays on `build/phase-0`. Why: a merge would start releases once
   task 27 landed. Cost if wrong: Tri merges in the morning.
8. **Log redaction (task 5).** A deep-walk deny-list sanitizer in the log formatter, an error
   serializer without the message line, and a 300-character cap on strings. Why: review found
   redaction gaps and a crash on write errors; strict but cheap. Cost if wrong: some useful debug
   strings are cut short.
9. **Migration lint (task 6).** Migrations may INSERT and UPDATE but not DELETE, REPLACE, PRAGMA,
   VACUUM, ATTACH or DETACH. Why: review found `ALTER TABLE ... DROP` and transaction-control holes.
   Cost if wrong: a future cleanup migration needs a lint exception.
10. **Clock-sanity hold deferred (task 11).** The M13 hold on family sends when the clock looks wrong
    moves to task 23. Why: it needs the doctor's drift check. Cost: not recorded. The ledger also
    accepts that a crash between send and mark-sent can resend once.
11. **Broadcast chain wake-up (task 12).** Interrupted broadcasts notify the chain, with a 60 second
    `advance()` safety poll. Why: recovery did not notify, so the chain could stall. Cost: not recorded.
12. **Admin satisfies every role rule (task 13).** Role `admin` (and the admin page) passes any role
    check. Why: review found the admin superset missing. Cost: not recorded.
13. **Migration edits before the first release.** Editing an existing migration in place is allowed only
    until the first release. After that every schema change is a new migration, and a CI check
    (task 27) enforces it. Why: nothing was installed yet. Cost: not recorded.
14. **Guarded `ctx.db` (task 14).** Prepare-only database access, with an `EXPLAIN` check of which tables
    a statement opens, exact table ownership, two-phase registration with undo, and a failed core
    migration throws. Why: review showed the earlier guard could be bypassed. Cost: not recorded.
15. **Scheduler fixes (task 15).** Token-guarded timer handles, a 60 second resync tick, and alert
    times in Vietnam time. Why: a stale cancel handle and no resync after the PC sleeps. Cost: not
    recorded.
16. **Zalo channel owns reconnection (task 19).** `retryOnClose` is off in zca-js. Group "from self"
    applies only when the source is the account itself. Why: the takeover guard did nothing against
    zca-js retries, and bot added/removed events were dropped. Cost: not recorded (a later note says
    own reconnection drops zca-js endpoint rotation).
17. **Dispatcher disconnect bug fixed in task 31.** Sends are held while the channel is
    disconnected, with no attempts burned, a wake-up on reconnect and staleness rules. Why: a send
    was lost after about 21 minutes offline. Cost: not recorded.
18. **Task 32b added before the install.** Fix usability gaps G1 to G9 first (sign-in again, Vietnamese
    status reasons, setting editing, auto-update and others). Why: the docs found product gaps. Cost:
    not recorded.
19. **Cap on 32b review rounds.** After round 5 only one targeted fix was allowed, for two Important
    findings that broke "never two Zalo logins at once". Everything else was parked. Cost if wrong: a
    429 from Zalo or a wasted QR.
20. **One login gate for every Zalo login.** A structural `LoginGate`, freed only when a login settles,
    with a 10 minute ceiling that raises a critical alert and restarts. Why: QR logins could still start
    a second login. Cost: not recorded.
21. **Not merging to main overnight (standing).** A merge publishes a release, so Tri approves it. Main
    was an ancestor of the branch, so the merge was a fast-forward. Cost: not recorded. Tri later
    allowed the agent to merge.
22. **Unverified minors parked.** About 29 unverified Minor findings of the final review go to the
    Phase 1 backlog. Why: none sends a wrong message or loses data. Cost if wrong: an annoying edge
    case reaches cô Hà before Phase 1.
23. **N2 parked.** The group registry stores `members:<id>` even after a failed member read, so a
    failed group is not read again until its member count changes. Why: its roles stay uninferred and
    nothing is sent wrongly. Cost if wrong: one group lacks inferred roles until its members change.

## 3. Decisions by Tri

- Run overnight on 18/12 and make best-guess decisions with no human input.
- Loosen the outbox limits to careful values: 20 per minute, 1500 per day, per-thread 5 s and 10 per
  10 minutes, jitter 1 to 4 s, broadcast gap 15 to 40 s.
- The AI provider is paid Gemini as main, with Claude as backup. Free tiers are never used for student
  data. Gemini billing is on.
- The repository is public, so no GitHub token is needed to update. Keep the existing public content as
  it is (no history rewrite). The repository moved to the `linglotedu` organisation.
- Telegram carries the alerts. A token pasted in chat was revoked and replaced. Telegram Web may be
  used only to read-confirm that alerts arrive.
- Approved downloading the WinSW service wrapper so its checksum could be pinned. Created the GitHub
  `Release` environment with a main-only rule.
- Everything cô Hà and staff see is bilingual by design. Commands tolerate typos and guess only on
  read-only commands. Foolproof design is a principle for the whole system, with a full audit before
  the install.
- Keep reviews proportional: fix what can hurt during the install and the first weeks, park the rest.
- Do dev properly before the install (32b, then 32c, then 32d, then 33). The admin page has a three-way
  language switch, default both languages.
- A7 (confirm the Zalo account at first sign-in) was dropped: sign-in needs the right phone number
  first, so a wrong account cannot happen.
- Messages and commands typed from the bot's own phone are ignored, as designed.
- Merges to main by the agent are allowed ("You CAN do these kind of merging").
- On install day: the installer console must print English and Vietnamese without accents, and the
  dashboard must be made usable.
- Setup on the dashboard: the BQL roles are cô Hà and Tri, and Tri is listed as admin in `machine.yaml`.
- No healthchecks.io for now. This replaces the earlier approval of an outside ping (item A11).
- No fixed seven-day trial week. Phase 0 closes after the final review fixes, and problems are fixed
  as they are found.
- The old Zalo bot held only the Gemini key. That key is now in the encrypted store, and `keys.env`
  was deleted on 19/12.

## 4. Parked for later (backlog)

Each bullet: file (if known), the problem, the suggested fix. Items fixed later in the ledger are left
out. The full audit backlog (every finding of task 32d not listed in the triage tracks) is in the
scratch file `task-32d-audit.md`; it is not repeated here.

### Sending and the outbox

- `packages/core/src/outbox/dispatcher.ts:548`: three refusals from different chats in a row hold all
  sends as an account refusal, even for per-chat errors. Count only codes known to be account-level.
- `dispatcher.ts:386`: the account-hold probe bypasses the test-mode allow-list and `inspect()`. Run
  the probe target through `inspect()` and keep the hold if it is not sendable.
- `dispatcher.ts:339`: stale-message rules do not run after an account hold or a "stop sending" pause,
  so old replies go out. Record when the hold began and run `dropStale` when it lifts.
- Dispatcher: a disconnect across midnight drops a digest due just before 00:00. Re-send or exempt
  digests.
- Dispatcher: asks (priority 1) are dropped as stale after 2 hours while the ask stays open. Exempt
  asks or re-send on resume.
- Dispatcher: `dropStale` ignores `nextAttemptAt`, and `offlineSince` is not persisted. Use the
  attempt time and store the value. Also add a unit test on the exact 2 hour boundary.
- Outbox: a split key such as `x#1` can collide with part 1 of `x`. Use a separator that cannot occur.
- Outbox: `sent_unrecorded` rows are not repaired at restart (the map is in memory). Rebuild them at
  start.
- Broadcasts: progress counts dip below the total for a moment, and skipped or draft items still wait
  the gap. Count and pace only real sends.
- Broadcasts: the poll test passes without the poll, and `outbox.notify()` runs inside the release
  transaction before commit. Test a missed finish after `start()` and notify after commit.
- Group registry sync (`packs/linglot/features/group-registry/engine.ts:244`): one list omission
  deactivates the pinned control group at once. Never deactivate the pinned groups on one omission;
  need two syncs or a removal event.

### Commands, approvals and workflows

- `packages/core/src/workflows/ask.ts:270`: an approval given after the deadline but before the expiry
  timer is announced as approved and then denied. Treat a past deadline as expired first.
- `ask.ts`: a failed continuation does not call `releasePending`, so the command stays blocked until
  the approval deadline (24 hours). Release on failure.
- `ask.ts`: a crash between the state update and finalize loses the `workflow.finished` event. Emit it
  again on resume.
- Role-only approvals for a class teacher land in the control room. Route by class later.
- Command bus: if the idempotency write fails after a run, a retry runs the non-send effects again; the
  duplicate guard is in-process only. Make the guard durable.
- Command bus: the pending row is checked before shadow mode, so a shadow run reports "awaiting
  confirmation". `mayAttempt` and `isPermitted` parse rules twice. Check shadow first and share the
  parsing.
- A name-only addressed message gets no help while a question is open. Answer with the help text.
- `packs/linglot/features/control-room/engine.ts:617`: a second digest run on the same day marks
  unreported alerts and joiners as reported. Check the enqueue result and skip marking on a duplicate.
- `control-room/engine.ts:401`: a restore brings back a held broadcast cancelled after the backup.
  Drop every held row after a restore and name them in the restore alert.
- `control-room/actions.ts:154`: a target group that went inactive or was reclassified gets a
  misleading "trial phase" refusal. Separate the two causes and say what to do.
- `control-room/vi/help.md:4` (and the held and preview templates): the times 07:30, 21:30 and 07:00 are
  fixed in text but can be changed in settings. Pass the real values into the templates.
- `packs/linglot/src/services.ts:55`: removing an id from `machine.yaml` also removes an admin role later
  confirmed on the page. Record the page as its own source and revoke only when no source remains.
- The 32d note: broadcasts held late appear only in the status reply, not on the approval list (B5 was
  accepted as partial). Show them in every list of open work.
- Held ask unreachable while the account is held (read #A on the status page). Make the code readable
  there.
- Duplicate main groups (`fp-gap-duplicate-main-groups`) matter once family broadcasts start (Phase 1).
  Detect two groups for one class before enabling family sends.

### Zalo channel and AI

- `packages/channel-zalo/src/zalo-channel.ts:66`: the zca-js update check is on, so every login first
  calls the npm registry. Pass `checkUpdate: false`.
- `packages/core/src/channel/sign-in-limit.ts:41`: writing the sign-in count is unguarded, so a
  transient Windows lock breaks sign-in. Wrap it in try/catch with a short retry; the limit is only
  advisory.
- `zalo-channel.ts`: own reconnection drops zca-js endpoint rotation. Add rotation back to the
  channel's own retry.
- Mentions are skipped until member names are known (Phase 1, `getGroupMembersInfo`). Fetch names
  first.
- The pipeline drops all "from self" events before bookkeeping (`packages/core/src/pipeline/pipeline.ts:199`),
  so group events by a person on the account's own phone are not recorded. Keep group events in
  bookkeeping.
- 32b parked: a refused session is shown with the needs-sign-in text; the 20 minute down alert has the
  wrong text when the state is QR or takeover. Pick the text from the actual state.
- 32b parked: a late login success after a second `start()` can race (no production caller today);
  `check --allow-signin` beside a dry-run bot is not guarded across processes; the login-stuck alert is
  not deduped across restarts (up to about 3 per hour); the slow-retry timeout sets `stopped=true` and
  drops a late success. Guard with an epoch, take the bot lock, dedupe by outage and keep the late
  success.
- `packages/ai/src/gateway.ts:111`: the day and month 80% warnings share the alert key
  `ai-budget-80`, so the month warning is swallowed. Use distinct keys.
- `gateway.ts:171`: a database error while recording a good AI call throws away the paid answer and
  trips the breaker. Wrap the ledger write in its own try/catch.
- AI media sandbox: no symlink test, and the name `..a.png` is wrongly refused. Add the test and anchor
  the check on path segments.

### Core infrastructure (logging, time, migrations, settings, data)

- `packages/core/src/health/doctor.ts:129`: doctor shows a fresh heartbeat as "running" even when the
  phase is failed or needs-qr. Map the phase to fail or warn.
- `doctor.ts:102-119`: doctor still warns that `GITHUB_READ_TOKEN` is missing and treats it as having
  an expiry, but the repository is public. Drop the check.
- `packages/core/src/backup/nightly.ts:14`: manual, pre-update and pre-restore backups are never pruned,
  and they hide a failing nightly backup from doctor. Prune them with their own limit and make doctor
  check only the nightly name.
- `apps/launcher/src/updater.ts`: the `*.before-restore` files are never pruned. Add them to the
  cleanup.
- `packages/core/src/backup/backup.ts:14`: the plain-text secret files of the Linux and dev hosts are
  packed into ordinary backups. Exclude any `config/secrets.*` file.
- `packages/core/src/scheduler/scheduler.ts:295`: a failed timer's retry overwrites a timer its handler
  re-armed under the same key. Add `AND at = ?` to the retry update.
- `packages/runtime/src/compose.ts:351`: any error opening the database is reported as "database
  damaged, restore from backup", and the pending alert repeats on the next good start. Treat only a real
  integrity failure as damage; set `busy_timeout` before the journal pragma.
- Clock helpers: `setTimer` runs the callback at once for a past time and does not catch callback errors;
  `nextVnTime` does not check the weekday at runtime; `normalizeVi` keeps zero-width characters.
- Logging: pruning happens only at start (add a day-rollover prune); `serializeEvent` copies
  non-primitive fields whole; the sanitizer can throw on throwing getters or revoked proxies;
  substring matching over-redacts words such as `context` and `author`; no test that stack frames survive
  for a normal error.
- Migration lint (`packages/core`): `blank()` handles only single quotes, so other quote styles can hide
  statements; a column named `rename` or `drop` gives a false positive; `;` inside a quoted identifier
  splits a statement; DML inside trigger bodies is not linted; `lintFeatureTables` ignores views,
  triggers and `ALTER` of other owners' tables. Parse the SQL properly.
- Migrations: `restoreDatabaseFile` does not fsync before the rename, and there is no cross-process
  migrate lock. Add both.
- Settings: passthrough schemas defeat unknown-path detection; record keys with dots cannot be
  addressed; the warning dedupe never resets; `withPath` replaces arrays with `{}`; validation messages
  carry English zod text. Fix each in the settings module.
- `settings.test.ts` hardcodes the core migration list. Read the list from the code.
- Directory: `evidence.source` is asserted by the caller, and `upsertGroup` does not re-activate an
  inactive group. Check the source and re-activate on a fresh sighting.
- Channel contract checks: the event-shape listener leaks if `deliver` throws, and `advance` during a
  callback and `set()` backwards are untested.
- Plugin host: the write-target regexes are not stripped of literals (false refusals, fail closed).
- Testkit resolves `@linglot/core` from `dist`, so tests need `tsc -b` first. Add a vitest alias to
  `src`.
- Admin page (task 24): no test that `start()` closes a real admin port on stop; `onQr` to the holder is
  untested; the restore-failure text may be wrong after the stop; there is a second Host instance in
  `startAdminForBot`.
- Scoped fetch (task 29): add Content-Type and Content-Length handling on 303 to GET, and header-form
  tests.
- Control-room releases (task 30): add a test for the 10-try cap, move `heldRefusal` and the drop inside
  the `try` in `releaseHeld`, and read `approverOf` once.

### Launcher, installer and release

- `scripts/build-release.mjs:212` follow-up: F8 was fixed, but there is still no CI check that fails
  when `apps/launcher/src` changes without a launcher version bump. Add the check.
- `.github/workflows/ci.yml`: no `permissions: contents: read`, and `cancel-in-progress` also cancels runs
  on main. Add the permission and cancel only on pull-request branches.
- `.github/workflows/ci.yml:13`: CI runs only on Linux, so Windows-only launcher, installer and host
  code is untested before release. Add a Windows job for those suites.
- `apps/launcher/src/updater.ts:712`: the health watch never checks that the version it watches is the
  one running. Return a problem when `supervisor.runningVersion` differs.
- `apps/launcher/src/supervisor.ts:273`: pointer recovery after a manual rollback picks the version the
  person rolled back from. Store the known-good version in `update-status.json`.
- `updater.ts:287`: `resume()` treats a cut-off manual rollback as an update, so the hold is not written.
  Record the operation kind and use the rollback path.
- `apps/launcher/src/boot.ts:123`: the boot shim trusts a pointer whose `launcher.mjs` is missing, then
  loops with no alert. Treat it as a broken pointer and fall back. The boot fallback also ranks by
  modification time; rank by version.
- `apps/launcher/src/log.ts:18`: launcher daily logs are never pruned. Delete files older than 90 days.
- 32b parked: markBad and the pointer write can both fail and the report is wrong; `update()`,
  `rollback()` and `check()` still read `current.txt` for the running version. Use
  `supervisor.runningVersion`.
- Installer: the Windows antivirus message at install (first half of `fp-install-av-silent-death`) is
  not done. Show a bilingual note about antivirus.
- The CLI (`apps/bot`) prompts are Vietnamese only. Add English. (The installer console was fixed on
  19/12: English plus Vietnamese without accents.)
- Dashboard: Settings is still one long page with jump buttons; the Zalo and Features pages only got
  the new look. (The admin names, the "Automatic update" value and the stale "newest" version were
  fixed on 19/12 in release -8.)
- Repo checks (`scripts/repo-checks`): a file directly under `features/` is treated as another feature;
  checks ignore comments; no test for the `features/<b>` alias branch or the `zca-js/` subpath;
  `.PS1` and `.CMD` are matched case-sensitively (`encoding.ts:166-167`, `scan.ts:213`); a lone `\r` is
  not flagged; `from\s*["']` is not anchored to import and export; `SKIPPED_DIRS` matches `dist` and
  `zalo-bot` at any depth; `.gitignore` covers only `.claude/worktrees/`, not all of `.claude/`.
  Tighten each check.
- `scripts` change-note check: the BOM regex uses an invisible literal (write the escape), and
  `changes-cli` ignores git stderr, so a bad base gives an unclear crash. Use the escape and print
  stderr.
- Machine-written English change-note translations (27 notes) need a human read.

### Operations and decisions waiting

- No outside dead-man check: when the PC is off, asleep or offline, or antivirus kills the service,
  nobody is told. Tri chose no healthchecks.io for now. Revisit before family sends.

## 5. Watch next

- **The first night after release -8.** The launcher was swapped from version 0.0.0 on 19/12 (finding
  F8) and was confirmed working once. At 03:00 on the next night, check that the update run finished,
  Telegram got one line for the result, the Windows service is running, the bot is back within a few
  minutes, and the dashboard opens. If the launcher fails to restart, the boot shim should fall back; read
  `data/logs/launcher-*.log`.
- **Zalo account load.** The first group sync after install makes about two API calls per private group.
  The fix wave addressed the burst (F11). Watch for HTTP 429 or a "Zalo is blocking" alert after the
  6-hourly sync.
- **Live checks never confirmed in the ledger.** The echo message id equals the id from `sendMessage`;
  `update` events mean a group rename; close codes 3000 and 3003; whether a QR sign-in alone kicks the
  web session; whether mention positions are UTF-16 in Zalo. Check each when the case comes up.
- **Open items from the morning list.** The AI provider prices and budget (defaults: 1 USD a day, 30
  USD a month) need real values on the admin page. The `BS-<n>` convention for added rules needs Tri's
  yes.
- **Group registry N2.** If a group has no inferred roles for a long time, check whether its member read
  failed once and its member count has not changed since.
- **First week of shadow mode.** Problems are fixed as found (no trial week). Do not move any feature out
  of shadow, and keep `broadcastTargets: test-only`, until cô Hà says yes.
