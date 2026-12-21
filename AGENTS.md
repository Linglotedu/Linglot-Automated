# AGENTS.md: how any agent works in this repo

This file is the single entry point for every agent. Read it fully before you change anything.
For how the system is built, start with [docs/architecture.md](docs/architecture.md).

Who asks you for things:
- **Tri** (builder, technical).
- **cô Thu Hà** (owner, not technical). She asks for changes in Vietnamese and cannot review code.
  Explain in plain Vietnamese, one question at a time, no jargon. Her guide for asking you is
  [docs/huong-dan/yeu-cau-tinh-nang.md](docs/huong-dan/yeu-cau-tinh-nang.md).
- **Staff who read English** (for example a teacher or assistant). They ask in English with
  [docs/guides/feature-requests.md](docs/guides/feature-requests.md) and say who they are and their role.
  Work with them in English. A request that changes what families receive, or that the rules reserve for
  cô Hà (sending to the main groups, a new rule), waits for cô Hà's own "đồng ý"; anything in the core
  goes to Tri.

Everything cô Hà, the staff and the control room see is **bilingual by design: Vietnamese with
diacritics (NFC) first, English second**. Every template exists in `vi/` and `en/` (one shared sample),
every admin page string lives in the admin catalogue with `vi` and `en`, every alert has `titleEn` and
`detailEn`, every labelled setting has `labelEn`, change notes and guides come in both languages
(`docs/huong-dan/` is primary, `docs/guides/` its English twin). Messages to students and parents
follow the setting `language.family` (Vietnamese by default). Code, identifiers, logs, commit messages
and developer docs are English. Use invented names in tests; never put real student names or class data
in the repo.

**The repository is public.** Anything you commit can be read by anyone: no secrets, tokens, Zalo or
Telegram IDs, phone numbers, real names of students or parents, or real class lists. Use generic
examples ("B1.7", "Cô Lan", "Phạm Minh Hiền").

## Process for every request from a person

1. **Understand.** Restate the request in the requester's language (plain Vietnamese for cô Hà, plain
   English for staff who wrote in English) and get their confirmation ("đúng rồi" / "yes, that's right") before
   touching anything. Never guess business rules.
2. **Is it a setting?** If it is a runtime value (a feature mode, a key, which group is the control
   room, who is BQL, a time or number in a feature's settings), tell the requester how to change it
   on the admin page. No code. See "Setting, content or code" below.
3. **Trace to the rules.** Find the article in `docs/reference/`. A new rule is added there first,
   with the date and who asked.
4. **Document first.** Create or update `docs/features/<id>.md` from
   [docs/features/_template.md](docs/features/_template.md): purpose, who it serves, when it runs,
   which rule, exact messages in Vietnamese and English, approvals, what can go wrong, how to switch it off.
5. **Stay in the lane.** Content = config defaults and templates only. Code = only inside
   `packs/linglot/` unless the core truly lacks something; then stop and tell Tri.
6. **Test.** Tests for the new behaviour, including a simulated week. `npm run check` must pass.
7. **Ship safely.** A new feature starts in `shadow` mode (one that writes only to the management may
   start in `auto`, see "Adding a feature"). Never change a running feature's mode in a
   commit; modes are runtime settings.
8. **Record.** Add a change note (below), commit with a clear English message, push to `main`, then
   check that CI went green and the release appeared (`gh run list`). If CI is red, fix it before
   anything else.
9. **Explain.** Tell the requester what changed, that the machine installs it by itself the next
   night at 03:00 (or at once with "Cập nhật bây giờ" under Bảo trì → Cập nhật, where the notes are
   shown), what they will see in shadow mode, and how to turn it on after a week.

## Commands

Use Node 24.24.0 (`.nvmrc`); install with `npm ci`.

| Command | What it does |
|---|---|
| `npm run check` | Type-check (builds every `dist/`), lint with the boundary rules, all tests and repo checks. This is what CI runs on Linux; run it before every push. |
| `npm run typecheck` | Only `tsc -b`. Run it before the bot commands below: they use the built files in `apps/bot/dist/`. |
| `npm run lint` | ESLint, including the package boundary rules. |
| `npm test` | All tests (`vitest run`). For one file: `npx vitest run <path>`. |
| `node apps/bot/dist/main.js --help` | The bot's command line (text in Vietnamese). |
| `node apps/bot/dist/main.js simulate` | One day of the whole bot on the fake channel in a temporary folder: 47 groups, an announcement over a restart, the send limits. Never touches real data or Zalo. Exit 0 = every check held. |
| `node apps/bot/dist/main.js simulate --pilot` | The pilot week of one class, checked against cô Hà's requirements: each feature's steps and checks in `apps/bot/src/simulation/pilot/t1.ts` … `t9.ts`, and every fixed time of the week, read from when each message went, in `t10.ts`. Same fake channel and temporary folder; time passes in steps of five minutes. |
| `node apps/bot/dist/main.js grading-eval --folder <path>` | Grades the eval set (photos with a `truth.json` each, see `docs/features/grading.md`) with the machine's real vision tier and writes each level's result for the accuracy line. Costs money; on the PC only, never with data in the repository. |
| `node apps/bot/dist/main.js talk --file <script.json> [--live \| --print-prompt]` | A scripted conversation with Vinh through the real pipeline, on the fake channel and a temporary copy of the data; prints each answer with its time and cost and sends nothing. `--live` uses this machine's AI key, at most 20 calls; `--print-prompt` calls nobody and writes each turn's full input to `<script>.prompt.txt`. Script format: `apps/bot/src/cli/talk.ts`. |
| `node apps/bot/dist/main.js self-test --data <folder>` | Loads every feature, renders every template sample, validates `machine.yaml`, and tries the migrations on a copy of the database. No network. Without `--data` it uses `.data/` of the clone. |
| `node apps/bot/dist/main.js features` | Every feature with its version, mode and number of overrides. Read-only. |
| `node apps/bot/dist/main.js start --fake-channel` | Runs the bot on the fake channel (no Zalo) with the admin page, for development. |
| `node apps/bot/dist/main.js migrate --dry-run --data <folder>` | Runs pending migrations on a copy and prints what would change. |
| `node dist/scripts/scripts/repo-checks/changes-cli.js` | The CI check that a change to shipped code adds a change note (after `npm run typecheck`). |

The other bot commands (`start` without `--fake-channel`, `check`, `doctor`, `backup`, `restore`,
`settings reset`) work on a real machine's data and Zalo. Agents do not run them. `settings reset
<scope.path> [--class <id>]` is Tri's way to clear an override the page will not reset (read-only or
unlabelled settings): through the running bot's admin API, or under the bot lock when no bot runs; audited as `cli`.

After every push: `gh run list --branch main --limit 5`, then `gh run view <id> --log-failed` for a
red run. A release appears under `gh release list` a few minutes after CI goes green on `main`.

## Adding a feature

Copy the shape of `packs/linglot/features/control-room/` (the smaller of the two real features):

```
packs/linglot/features/<id>/
  index.ts          defineFeature({ id, version, title: { vi, en }, source, defaultMode: "shadow", settings,
                    secrets?, hosts?, actions, observers, jobs, intents, templatesDir, migrations })
  settings.ts       zod schema + code defaults (`<ID>_DEFAULTS`)
  actions.ts        defineAction: permission (e.g. ["role:bql", "role:admin"]), idempotencyKey from a nonce,
                    requiresApproval for anything that sends outside the control room
  intents.ts        RuleIntent: patterns run on folded text (no diacritics, lower case), Vietnamese AND English;
                    values are cut from the original text with cutOriginal, so they keep their diacritics;
                    label/example { vi, en } and triggers for typos; `guess` only on read-only noConfirm commands
  jobs.ts           cron in Vietnam time, catchUpMinutes
  observers.ts      reactions to events (group renamed, member joined...)
  migrations.ts     the feature's SQL as strings in code (the single-file bundle must carry them)
  engine.ts         the logic
  <id>.test.ts      tests on createTestBot (`@linglot/testkit/test-bot`)
packs/linglot/templates/<id>/vi/<name>.md         every message in Vietnamese, with {{variables}}
packs/linglot/templates/<id>/en/<name>.md         the same message in English, reading the same variables
packs/linglot/templates/<id>/vi/<name>.sample.json   sample values shared by both languages; self-test renders each
packs/linglot/config/defaults.yaml                scope `<id>`: values and `_source:` beside them
docs/features/<id>.md                             from docs/features/_template.md
changes/YYYY-MM-DD-<slug>.md                      kind: feature
```

Rules the code enforces, and what to do about them:

- **Register it** in `packs/linglot/src/index.ts` (`features: [...]`). Load order is the array order.
- **`defaultMode: "shadow"`.** Add `maxMode` when the feature must never run above a mode. The one exception:
  a feature that writes only to the management (the control group, the test group, DMs to the management,
  alerts; anything that could reach families or staff waits for an approval) sets `managementOnly: true` and
  `defaultMode: "auto"`, as control-room, group-registry and core-maintenance do. Drafts that only the
  management would read protect nobody and make a new install look broken. The plugin host refuses `auto` on
  any other feature.
- **Declare what it reaches.** `secrets: [...]` lists the secret names its services may read and
  `hosts: [...]` the hosts its `fetch` may call; anything else is refused (group-registry declares
  `GOOGLE_SA_JSON` and the two Google hosts).
- **Templates** live in `templates/<feature>/vi/` and `templates/<feature>/en/` so two features can never
  share a name (the release build refuses a collision). Both languages are required and must read the
  same variables (`test/repo/templates.test.ts`). Resolve the folder as `control-room/index.ts` does
  (repository path, else `templates/<id>` under the assets root of a bundle).
- **Both languages in every message.** Render with `ctx.templates.both(name, data)` and send
  `{ text: b.vi, textEn: b.en }` (`biText(b)`); return `biMessage(b)` from an action. The outbox writes
  the reader's language from the setting `language.<audience>` (Vietnamese by default for everyone; English, or both with
  Vietnamese first, can be chosen; a long bilingual message is split per language). A reply to a person is in the one
  language they wrote in. A data value
  that differs by language is passed as `{ vi, en }` and renders in each template's own language. A
  person's own words (a broadcast body, a name) are passed once and never translated. Alerts carry
  `titleEn`/`detailEn` (the type requires them). An action that describes its approval gives `describeVi`
  and `describeEn` together (the bus refuses one without the other); an action's reply is `biMessage(b)`
  (`messageVi` + `messageEn`). A reason or error a person reads (health, family hold, feature load,
  launcher state, settings refusal) carries its English beside the Vietnamese from where it is made; never
  translate at display time.
- **Migrations** are embedded strings with `owner: "<id>"` and ids `001_init`, `002_...`. Tables are
  named `f_<id with - as _>_...`. Additive only: no `DROP`, no `RENAME`, no `ADD COLUMN ... NOT NULL`
  without `DEFAULT`. A released migration is never edited (CI compares with the last release). Lint
  them in the feature's test with `lintAdditive` and `lintFeatureTables` from `@linglot/core`, as
  `control-room.test.ts` does.
- **Forgiving commands.** Give every command its Vietnamese and English phrasings, a `label` and an `example`
  in both languages, and `triggers` (folded phrases). When no pattern matches, the resolver strips Telex/VNI
  residue, collapses repeated letters, allows swapped words and one-letter typos, and compares with the
  triggers (thresholds `commands.fuzzyConfident` 0.8 and `commands.fuzzySuggest` 0.6). Guessing happens only
  for a message addressed to the bot; unaddressed messages act on an exact pattern only (`intents.exact()`),
  whoever writes them. A guess runs only a read-only `noConfirm` command that has `guess`, and only when the
  text is the whole command (every trigger word, one typo at most in a word of five letters or more, nothing
  else). A value such a command reads must be a named group (`(?<cls>…)`): it is taken again from the typed
  words, never from the cleaned text. Any other near miss goes to the conversation; only when the AI cannot be
  reached does he ask "Ý cô là “X”?" (valid 10 minutes, `commands.suggestionMinutes`, for that person in that thread; an
  open approval for that person wins) or show the exact form. A command with side
  effects never runs on a guess: the person gets the exact command to type, and its payload is never
  altered (M21). Approval words stay strict (M25).
- **Conversation.** Every message for Vinh that is no exact command is one conversation turn
  (`packages/core/src/conversation/turn.ts`, prompt `packages/ai/prompts/conversation.v1.md`); an action becomes one of his
  tools just by being declared. Give it a `description: { vi, en }` (what the model reads), `readOnly: true` only when it
  changes and sends nothing (only those, and a family `notice`, run at once; everything else is read back and waits for the
  person's yes), `verbatim: ["text"]` for words that will be sent (the read-back must hold them letter for letter),
  `bookkeeping: true` (with `noConfirm`) for what stays inside and is undone by saying so (his notes, a timetable, a mark, who
  teaches), which runs without a read-back; never for what reaches a family, a main group or another person,
  `grounded` for classes and groups, and a nonce with a schema default (the model never fills it). Return the facts as
  `data` beside the message when families may hear them: the check of a family reply reads them. An intent's
  `command(args)` gives the plain read-back. The account speaks as the persona (setting `persona`, default Vinh, "em"):
  write `{{Me}}`/`{{me}}`/`{{myName}}` in Vietnamese text instead of "mình", "bot" or "Linglot"; the outbox fills them in
  (English text says "I"). Try it with `talk` (above). Tests script the fake AI with `hears`, `calls` and `says` from
  `@linglot/testkit/test-bot`.
- **A staff tool copes.** Wrap every tool the staff reach in `staffTool` (`packs/linglot/src/coping.ts`) and take `classId` as
  `zSaidClass`. It makes a class nobody has set up (`pack.classes.ensure`), calls only an impossible code unknown, and keeps
  what was said when the tool could not act. Say so with `notDone(reply, { why, need })`: never "check the code", never a command to
  retype. Read names with `findStudent`/`pickStaff` and days and times with `domain/when.ts`. A step that needs the management's
  approval runs with `agreed: decides(ctx, requester)`. Every new tool needs a line in `packs/linglot/test/tools-cope.test.ts`.
- **`noConfirm`** only on read-only actions, or on the first step of a command whose later step asks
  for approval (so the person is asked once). Never on an action that changes something by itself.
- **Domain services and the step ledger (Phase 1).** A feature that works on classes, sessions, weeks or staff does not
  keep its own copy: it reads and writes through the pack services on `ctx.pack` (`packs/linglot/src/services.ts`,
  code in `packs/linglot/src/domain/`, tables `p_linglot_*`): `classes`, `calendar`, `weeks`, `people`, `lapses`,
  `sheets`, `emit`. `classes.mainGroupOf(classId)` is the only way to find the class group to post to: with none, several or an
  unconfirmed one it posts nothing and the feature raises one alert per class per day. A main-group message needs
  `cleared` (the three posts the centre allows) or goes to the operations group for "duyệt" first. Teachers are written to
  with `tellTeachers` (`packs/linglot/src/teachers.ts`), the management with `ctx.pack.askOperations`; a family's group only
  while `ctx.pack.families.isOn(studentId)`. Anything that happens at a time
  relative to a lesson or a week (T−30 minutes, Friday 20:30, Sunday 08:00) runs from a once-a-minute `tick` job
  and a `StepLedger` (`domain/steps.ts`) over the feature's own `f_<id>_steps` table (its SQL from `STEPS_TABLE_SQL`,
  pasted into `001_init`): `ledger.claim(key, { dueAt, until, now })` answers `run` at most once per key, `done`,
  `skipped` (the closing time passed while the bot was down: it is recorded for the morning message and never run
  late) or `not-yet`; after the step the feature calls `ledger.finish(key, outcome)` (or `markByPerson` when a person
  already did it). The step key is `<feature>:<step>:<classId>:<sessionId|isoWeek>` and is
  also the send's idempotency key. Read the current timetable on every tick, so a cancelled or moved session is never
  acted on at its old time. Copy the shape of `packs/linglot/features/reminders/` (the smallest tick feature).
- **Sends** go through `ctx.send` only (the outbox applies limits, quiet hours, shadow drafts and
  idempotency). A lint rule refuses any other send. `defineAction` has no `audience` or `priority`
  field: the options belong to each send. In an action, `actx.send(msg, { priority?, idempotencyKey? })`;
  in a job or observer, `ctx.send(msg, { idempotencyKey, priority?, notBefore?, deadline? })`.
  `priority` is 0 deadline-bound, 1 reply (the default), 2 nudge, 3 digest/broadcast. The audience
  (family, staff or control, which decides quiet hours and the family limits) is never passed: the
  outbox derives it from the directory, so a feature cannot mark a family group as staff.
- **Template samples.** Every `<name>.md` needs `<name>.sample.json` beside it, or the feature fails
  to load. The sample is one JSON object (not an array) with a key for every variable the template
  uses: `{{name}}` needs a string, number or boolean; `{{#each list}}` needs an array (`{{this}}`
  is the item, or use the item's keys); `{{#if flag}}` takes any value (missing, null, false, 0, ""
  and [] count as false). A missing variable is an error. self-test renders every sample, so write
  realistic values with invented names; the one sample (in `vi/`) is rendered in both languages, e.g.
  `control-room/vi/sent-today.sample.json`:
  `{ "head": { "vi": "Hôm nay (21/12) bot đã gửi 14 tin:", "en": "Today (21/12) the bot sent 14 messages:" }, "lines": [] }`.
- **Title on the admin page.** The Tính năng (Features) page shows `title` and `description` of
  `defineFeature` in the page's language: the bot passes them as `featureInfo`
  (`apps/bot/src/cli/admin.ts`). The fallback table `FEATURES.known` in `packages/admin/src/strings.ts`
  is used only for features outside the pack (core-maintenance shows "Bảo trì tự động" / "Automatic
  maintenance"). Pick a short, plain title in both languages; it is all cô Hà sees.
- **Rules come first.** `source: [...]` in `defineFeature` and `_source:` in `defaults.yaml` name an
  article of `docs/reference/quy-che-chuyen-mon-linglot.md` as it is written there ("Điều 14.4",
  "Quy trình trợ giảng 6"). That file keeps the BQL's text: chapters `### CHƯƠNG …`, articles
  `**Điều N. Title**` with numbered clauses. Never reword it. A rule that is not in it goes under a
  section `## QUY ĐỊNH BỔ SUNG` at the end, one entry each:
  `**BS-<n>. <title>** (thêm ngày dd/mm/yyyy, theo yêu cầu của <who>)` followed by the rule in the
  requester's words; the feature then cites `"BS-<n>"`. A change to an existing article is the
  same kind of entry ("sửa Điều 11.2: …").
- **Tests** use `createTestBot({ pack: createLinglotPack(), modes: { "<id>": "auto" } })`, drive it
  with `say()` and `run(ms)`, and cover shadow mode, a restart in the middle (`restart()`), and a
  week of `run()` for anything scheduled. Use invented names.
- **Change note kind** (one note per change; a change spanning kinds takes the highest in this
  order): anything under `packages/` → `core`; a new feature or a new command → `feature`; changed
  logic that fixes wrong behaviour → `fix`; only defaults in `defaults.yaml` or templates →
  `content`; tests, tooling, docs → `internal` (no note is required when nothing under
  `packages/`, `apps/`, `packs/` or `installer/` changes).

## Setting, content or code

| | Who changes it, where | Examples |
|---|---|---|
| **Setting** (runtime, no commit) | the person, on the admin page (Bảng điều khiển) | 1. Turn "Phòng điều khiển" from "nháp" to "tự động" (mục Tính năng). 2. Make a new staff member BQL (mục Cài đặt, "Người và vai trò"). 3. Send the morning message at 07:00 on this machine (mục Cài đặt, "Sửa cài đặt", `control-room.digestAt`); also keys, the control group, pausing the nightly update. |
| **Content** (commit: defaults, templates; feature doc and tests updated) | an agent, `kind: content` | 1. Change a default for every machine, e.g. `control-room.digestAt` in `defaults.yaml`. 2. Reword a message the bot sends (a template). 3. Let broadcasts reach the main groups by default (`control-room.broadcastTargets: main-groups`), only after cô Hà says so. |
| **Code** (commit: logic; simulated week and change note) | an agent, `kind: feature` or `fix`; `core` goes to Tri first | 1. A new command, e.g. "nhắc lịch học lớp B1.7" (a new feature). 2. Recognise a new style of group name (`packs/linglot/src/recognition.ts`). 3. Anything under `packages/` (outbox limits logic, approvals): stop and tell Tri. |

"Sửa cài đặt" is an allowlist: a scope labels its fields when it registers them
(`settings.fields: { path: { labelVi, labelEn, edit: "page" | "confirm" | "readonly", optionsVi?, optionsEn? } }` in
`defineFeature`, or `register(scope, schema, defaults, { fields })`). Unlabelled fields are not shown; an enum needs
`optionsVi` and `optionsEn` to be editable; `confirm` needs the typed word THAY DOI or CHANGE (rate limits, quiet
hours); `readonly` is Tri's (anything with group IDs, roles, URLs, consent). Changes are validated by the schema and
audited with old and new value. A default for every machine is content. A new feature setting that people should
change gets `labelVi` and `labelEn`.

The admin page takes every word from one catalogue, `packages/admin/src/strings.ts` (`{ vi, en }` per text, functions
for sentences with values); pages never write their own text. The header switch "Tiếng Việt · English · Song ngữ"
(cookie `lgl_lang`, default Song ngữ: Vietnamese, then English smaller and grey) is a browser preference, not a
setting. `admin-lang.test.ts` renders every page in the three positions and fails on Vietnamese left in the English
page. Typed words take both languages: THAY DOI / CHANGE, KHOI PHUC / RESTORE, CHUYEN MAY / MOVE.

## Care rules

- **Content** (wording, default times, thresholds, templates): update the feature doc and tests.
- **Code** (new feature, changed logic): also pass a simulated week and write the change note.
- Changes under `packages/` are the core: mark the note `kind: core` so Tri sees it first.
- Update the matching guide in `docs/huong-dan/` and its English twin in `docs/guides/` whenever behaviour
  people rely on changes (same sections; each links to the other; `test/repo/docs-links.test.ts` checks
  both). A change without its guide update is incomplete.

## Foolproof rules

Design principle (full text: [base platform design §1](docs/archive/2026-12-18-base-platform-design.md)):
a normal mistake by cô Hà or staff either cannot happen, does no harm, or is caught at once with a
clear next step. Check every change against these before you call it done:

- **Impossible first.** Can the person reach a harmful state from the page, a command or a typo? Remove
  the path (readonly setting, exact command + approval, safe default) rather than warn about it.
- **Twice is harmless.** Double clicks, repeated commands, retries, re-running a script: no second send,
  no second change. Prefer loss over a duplicate.
- **Undoable.** A person's change can be undone, and the page or reply says how.
- **Every refusal says what next**, in Vietnamese then English: what happened, what it means, the one
  next step. No raw errors, no codes without words, no silence when something they asked for failed.
- **Forgiving input, strict action.** Tolerate typos, missing accents and either language for reading;
  never guess on anything that sends, changes or deletes.
- **Same words everywhere.** A button, command or feature has one name in the page, messages and guides.
- **A test for each guarantee.** Add the test that would fail if the mistake became possible again.

## Safety list

- **Where Vinh writes is checked in one place** (`packages/core/src/outbox/gate.ts`, see architecture §4a): never in a group that is not
  settled (by a person, or by a plain name with somebody of the centre in it), in a private group that was switched off, in GV LINGLOT
  ONLINE, or in a main group without a clearance. Never go around it. Do not add approvals either: the start switch (`vinh.start`) is
  the one yes for reminders, chasing and tables; only announcements and unusual messages are read back.
- **Prefer loss over a duplicate.** A message whose fate is unknown (the bot stopped while sending) is
  never re-sent; idempotency keys make every command and send run once. Keep it that way: never add
  a retry that could post twice.
- **Never commit secrets, IDs or student names.** The repo is public. Keys live in the machine's
  encrypted store, IDs in `machine.yaml` on the machine.
- **Never sign in to Zalo, and never repeatedly.** A development clone never signs in to the
  production account; repeated sign-ins and sessions fighting over the account get it flagged.
  Use `--fake-channel` and `simulate`.
- **CI must be green after a push.** Check with `gh run list`; a red CI means no release, fix it first.
- **Migrations are additive only**, and released ones are never edited.

## Change notes

Any change touching `packages/`, `apps/`, `packs/` or `installer/` needs a new
`changes/YYYY-MM-DD-<slug>.md` with front matter `kind: feature|fix|content|core|internal` and a
bilingual body: plain Vietnamese, a line `<!-- en -->`, then plain English (what changed, for whom, why; say why
if you add a dependency). See
[changes/README.md](changes/README.md). CI fails without it. The notes become the release notes and
the "Ghi chú cập nhật" shown before an update.

## Release flow

```
push to main ──► CI (Linux: npm ci, npm run check, change note, released migrations)
                   │ green
                   ▼
                 Release workflow (Windows): build the bundle, self-test it, check it against the
                 previous release's database, publish GitHub Release v<yyyy.m.d>-<build> with the zip,
                 its SHA-256, manifest.json, the notes from changes/, and the installer kit
                 Linglot-CaiDat.zip
                   │
                   ▼
                 On the machine: every night at 03:00 Vietnam time (setting `updates.autoAt`,
                 paused with `updates.auto` or "Tạm dừng tự cập nhật" under Bảo trì) the launcher
                 updates by itself, skipping a night while a broadcast runs; a person can also press
                 "Cập nhật bây giờ" under Bảo trì → Cập nhật. Telegram gets one line per result.
                 The launcher downloads, verifies SHA-256, self-tests, stops the bot, backs up,
                 migrates, switches, starts, watches 5 minutes and rolls back by itself if the
                 new version does not run. Job errors in the next 24 hours suggest "Quay lại bản trước".
```

A red CI produces no release, so a broken push never reaches the machine. A bad commit is undone
with `git revert`, which becomes a new release. The repo is public: the machine needs no GitHub token.

## Never

- Work under `C:\Linglot\`, or read `data\`, secrets or the Zalo session.
- Sign in to the production Zalo account from a development clone.
- Send real messages anywhere except the pinned test group (today "Testing ground").
- Push on top of a red `main`, force-push, or rewrite history. After every push, check CI and fix a
  red run before anything else.
- Disable tests or lint rules.
- Add a dependency without saying why in the change note.
- Name or credit an AI or model in a commit, branch, tag, file or doc (the one-line `CLAUDE.md` is the
  only exception).

## Where things are

- **Start with [docs/architecture.md](docs/architecture.md)**: what the system is, its parts, how a message and a
  scheduled step flow, the safety rails, the access table, data, releases and how to add a feature.
- How Vinh behaves (access table, tone, scenarios): [docs/design/2026-12-19-vinh-conduct.md](docs/design/2026-12-19-vinh-conduct.md).
  Zoom attendance handoff contract (planned): [docs/design/2026-12-18-zoom-attendance-integration.md](docs/design/2026-12-18-zoom-attendance-integration.md).
- Phase 2 plan (tracking and conversations): `docs/plans/2026-12-20-phase-2-tracking.md`; its top-down spec, what people say to Vinh and which tool answers, is `docs/design/2026-12-20-vinh-scenarios.md`. Every line people say there is labelled with its tool in `packs/linglot/test/conversation-evals.json`, checked on the fake AI in CI (`apps/bot/test/eval/conversation-evals.test.ts`, at least 95 % right, where a line the bot refuses or sends to the shared group counts as wrong) and run against the real AI by hand (`apps/bot/test/eval/conversation-eval.ts --live`).
- Phase 3 plan (grading): `docs/plans/2026-12-20-phase-3-grading.md`; feature docs `docs/features/answer-keys.md` and `docs/features/grading.md` (the accuracy loop and the eval set's `truth.json` format). the eval command is `apps/bot/src/cli/grading-eval.ts` (`grading-eval --folder <path>`, run on the PC only: it calls the real vision tier and the eval set never enters the repository); the accuracy maths and eval results are in `packs/linglot/src/domain/accuracy.ts`.
- **cô Hà's operating requirements** (15/12/2026) and the plan that built them are private and stay with Tri outside this public repository, like the class sheets: never copy either into code, tests or docs. They override the older designs, plans and defaults. Every fixed time of her week is checked by `simulate --pilot` (`apps/bot/src/simulation/pilot/t10.ts`); each feature's part is in `pilot/t1.ts` … `t9.ts`.
- Open questions and what the build needs: [docs/plans/needs-from-tri.md](docs/plans/needs-from-tri.md).
- History (original designs, Phase 0 and Phase 1 plans and close-outs; may not match the code): [docs/archive/](docs/archive/README.md).
- Feature docs: `docs/features/`. Rules of the centre: `docs/reference/`.
- Guides for cô Hà (Vietnamese, primary): [cài đặt](docs/huong-dan/cai-dat.md), [dùng hằng ngày](docs/huong-dan/su-dung.md)
  (what Vinh does in each group, by place), [chạy thật](docs/huong-dan/bat-dau-chay-that.md) (going live: roles, Google, who teaches, "Vinh bắt đầu đi"),
  [cập nhật](docs/huong-dan/cap-nhat.md), [sự cố](docs/huong-dan/su-co.md),
  [nhờ sửa bot](docs/huong-dan/yeu-cau-tinh-nang.md), [chuyển máy](docs/huong-dan/chuyen-may.md).
- Their English twins for English-speaking staff: [installation](docs/guides/installation.md),
  [daily use](docs/guides/daily-use.md), [going live](docs/guides/going-live.md), [updates](docs/guides/updates.md), [troubleshooting](docs/guides/troubleshooting.md),
  [feature requests](docs/guides/feature-requests.md), [moving computers](docs/guides/moving-computers.md).
