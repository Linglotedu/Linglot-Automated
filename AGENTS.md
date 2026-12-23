# AGENTS.md: how any agent works in this repo

The single entry point for agents. Read it before you change anything; for how the system is built, read
[docs/architecture.md](docs/architecture.md).

## Who asks

- **Tri** (builder, technical). Anything in the core (`packages/`) goes to him first.
- **cô Thu Hà** (owner, not technical). She asks in Vietnamese and cannot review code: plain Vietnamese, one question
  at a time, no jargon. Her guide: [docs/huong-dan/yeu-cau-tinh-nang.md](docs/huong-dan/yeu-cau-tinh-nang.md).
- **Staff who read English** ask with [docs/guides/feature-requests.md](docs/guides/feature-requests.md); work with them
  in English. A request that changes what families receive, or that the rules reserve for cô Hà, waits for her own "đồng ý".

## Two rules above all

- **The repository is public.** No secrets, tokens, Zalo or Telegram ids, phone numbers, links to class files, real
  names of students, parents or staff, or real class lists, in code, tests or docs. Use invented examples ("B1.7",
  "Cô Lan"). Keys live in the machine's encrypted store, ids in `machine.yaml` on the machine. cô Hà's operating
  requirements and the plan built from them are private and stay with Tri.
- **No AI attribution.** Never name or credit an AI or model in a commit, branch, tag, file or doc (the one-line
  `CLAUDE.md` is the only exception).

## Process for a request

1. **Understand.** Restate it in the requester's language and get their "đúng rồi" / "yes" before touching anything.
   Never guess business rules.
2. **Setting, content or code?** A runtime value (a mode, a time, who is BQL, a key) is a setting: tell them where on
   the admin page, no commit. See the table below.
3. **Trace to the rules.** Find the article in [docs/reference/](docs/reference/quy-che-chuyen-mon-linglot.md). A new
   rule goes under `## QUY ĐỊNH BỔ SUNG` at the end as `**BS-<n>. <title>** (thêm ngày dd/mm/yyyy, theo yêu cầu của <ai>)`
   in the requester's words; never reword the centre's own text.
4. **Document.** Create or update `docs/features/<id>.md` from [the template](docs/features/_template.md), and the
   matching guide in `docs/huong-dan/` and its twin in `docs/guides/` when behaviour people rely on changes.
5. **Stay in the lane.** Content = defaults and templates. Code = inside `packs/linglot/` unless the core truly lacks
   something; then stop and tell Tri.
6. **Test.** Tests for the new behaviour (shadow mode, a restart, a simulated week for anything scheduled);
   `npm run check` must pass.
7. **Ship.** A change note, a clear English commit, push, then check CI and the release (below). Never change a running
   feature's mode in a commit: modes are runtime settings.
8. **Explain.** Tell the requester what changed, that the machine installs it the next night at 03:00 (or at once with
   "Cập nhật bây giờ" under Bảo trì → Cập nhật), and what they will see.

| | Who changes it, where | Examples |
|---|---|---|
| **Setting** (no commit) | the person, on the admin page | a feature's mode; a new BQL member; the morning message at 07:00 on this machine |
| **Content** (`kind: content`) | an agent: `packs/linglot/config/defaults.yaml`, templates; feature doc and tests | a default time for every machine; a message's wording |
| **Code** (`kind: feature`/`fix`; `core` to Tri first) | an agent | a new command; a new style of group name; anything under `packages/` |

## Commands

Node 24.24.0 (`.nvmrc`); install with `npm ci`.

| Command | What it does |
|---|---|
| `npm run check` | Type-check (builds every `dist/`), lint with the boundary rules, all tests and repo checks. What CI runs; run it before every push. |
| `npm run typecheck` | Only `tsc -b`; needed before the bot commands below, which use `apps/bot/dist/`. |
| `npm test` | All tests. One file: `npx vitest run <path>`. On Windows their temporary folders go to `test-tmp` beside the repository (`test/temp.ts`), and each run removes what stopped runs left there. |
| `node apps/bot/dist/main.js --help` | The bot's command line. |
| `node apps/bot/dist/main.js simulate` | One day of the whole bot on the fake channel in a temporary folder. Never touches real data or Zalo. Exit 0 = every check held. |
| `node apps/bot/dist/main.js simulate --pilot` | The pilot week of one class against cô Hà's requirements (`apps/bot/src/simulation/pilot/`). |
| `node apps/bot/dist/main.js talk --file <script.json> [--live \| --print-prompt]` | A scripted conversation with Vinh through the real pipeline, fake channel, sends nothing. `--live` uses this machine's AI key (at most 20 calls). Format: `apps/bot/src/cli/talk.ts`. |
| `node apps/bot/dist/main.js self-test --data <folder>` | Loads every feature, renders every template sample, validates `machine.yaml`, tries the migrations on a copy. |
| `node apps/bot/dist/main.js features` | Every feature with its version and mode. Read-only. |
| `node apps/bot/dist/main.js start --fake-channel` | The bot and its admin page without Zalo, for development. |
| `node apps/bot/dist/main.js grading-eval --folder <path>` | Grades the eval set with the real vision tier ([grading](docs/features/grading.md)). Costs money; on the PC only, never with data in the repo. |

Agents do not run the commands that work on a real machine's data and Zalo (`start` without `--fake-channel`,
`check`, `doctor`, `backup`, `restore`, `settings reset`).

After every push: `gh run list --branch main --limit 5`, and `gh run view <id> --log-failed` for a red run. A red CI
means no release: fix it before anything else. A release appears under `gh release list` a few minutes after a green
run on `main`; the machine installs it at night (see [architecture](docs/architecture.md)).

## Change notes

Any change under `packages/`, `apps/`, `packs/` or `installer/` adds `changes/YYYY-MM-DD-<slug>.md`, format and kinds
in [changes/README.md](changes/README.md). CI fails without it. One note per change; a change spanning kinds takes the
highest of `core` > `feature` > `fix` > `content` > `internal`.

## Adding a feature

Copy `packs/linglot/features/reminders/` (the smallest feature on a timetable) or `control-room/`. A feature is a
folder with `index.ts` (`defineFeature`), `settings.ts`, `actions.ts`, `intents.ts`, `jobs.ts`, `observers.ts`,
`migrations.ts`, its logic and tests, plus `packs/linglot/templates/<id>/vi|en/`, a scope in `defaults.yaml`,
`docs/features/<id>.md` and a change note. Register it in `packs/linglot/src/index.ts`. The architecture page lists
what each `ActionDef` field means; what the code enforces:

- **Mode.** `defaultMode: "shadow"`. Only a feature that writes to the management alone sets `managementOnly: true` and
  `defaultMode: "auto"`; the host refuses `auto` on any other.
- **Reach.** `secrets: [...]` and `hosts: [...]` list what its services may read and fetch; its database handle writes
  only its own `f_<id>_*` tables.
- **Sends** go through `ctx.send` only (a lint rule refuses any other). Audience is derived by the outbox, never passed.
  Main groups through `ctx.pack.classes.mainGroupOf`, teachers through `tellTeachers`, the management through
  `ctx.pack.askOperations`, a family only while `ctx.pack.families.isOn(studentId)`.
- **Both languages.** Every template in `vi/` and `en/`, reading the same variables, with one `<name>.sample.json` in
  `vi/` (invented values; self-test renders it). Render with `ctx.templates.both`; alerts carry `titleEn`/`detailEn`;
  approvals `describeVi` + `describeEn`. A person's own words are passed once and never translated. Write `{{Me}}`,
  `{{me}}`, `{{myName}}` for the persona, never "mình", "bot" or "Linglot".
- **Conversation.** Every declared action is one of Vinh's tools. Give it `description: { vi, en }`; `readOnly: true`
  only when it changes and sends nothing; `bookkeeping: true` for what stays inside and is undone by saying so;
  `verbatim` for words that will be sent; a nonce with a schema default. The model judges what people mean: do not add
  phrase lists or keyword rules for understanding; keep rules for what must never happen. What he can know is reached by a
  few connectors, one per source (`class.open`, `student.open`, `sheet.open`, `zalo.open`, `child.open` for families; facts
  in `packs/linglot/src/records.ts`): put a new fact in the record, do not add a tool per question. `opens` on an action has
  its record read before the first model call. Staff tools are wrapped in
  `staffTool` (`packs/linglot/src/coping.ts`) and get a line in `packs/linglot/test/tools-cope.test.ts`.
- **Commands.** An intent gives the exact phrasing in both languages, `label` and `example`. A command with side effects
  never runs on a guess.
- **Timed steps** (T−30 minutes, Friday 20:30) run from a once-a-minute `tick` and a `StepLedger`
  (`packs/linglot/src/domain/steps.ts`): at most once per key, skipped (never late) when the window closed while the bot
  was down. Read the timetable on every tick.
- **Migrations** are SQL strings in `migrations.ts`, ids `001_init`, `002_…`, additive only, never edited after release;
  lint them with `lintAdditive` and `lintFeatureTables`.
- **Settings people may change** get `labelVi` and `labelEn` in `settings.fields`; anything with ids, roles or URLs is
  `readonly`.
- **Admin page text** lives only in `packages/admin/src/strings.ts` (`{ vi, en }`).
- **Rules.** `source: [...]` names the article as written in the rules file ("Điều 14.4", "BS-1").
- **Tests** use `createTestBot` from `@linglot/testkit/test-bot` (`say`, `run`, `restart`; the fake AI with `hears`,
  `calls`, `says`).

## Essential rules

- **The one live Vinh runs on the server.** Before saying anything about the live bot (is it up, which version, what
  went wrong) and before any fix, look there first: `docker ps`, `/srv/linglot/data/health.json` and
  `/srv/linglot/data/logs` (`docs/server.md`). A copy, log or dashboard on a PC is old and proves nothing.
- **Never start Vinh anywhere else.** The copy under `C:\Linglot\` is retired and locked (`data\MOVED.txt`, service off):
  never remove that file, start the service, restore a backup or install there. Two bots on one Zalo account can get it
  locked. A move goes only by `docs/server.md`, with the old bot confirmed stopped before the new one starts.
- **Bilingual.** Everything cô Hà, staff and the control room read is Vietnamese with diacritics (NFC) first, English
  second; families get `language.family` (Vietnamese by default). Code, logs, commits and developer docs are English.
- **Foolproof.** A normal mistake by cô Hà or staff cannot happen, does no harm, or is caught at once with a clear next
  step. Twice is harmless; a person's change can be undone; every refusal says what next, in both languages; one name
  for each thing everywhere; a test for each guarantee.
- **Prefer loss over a duplicate.** Never add a retry that could post twice.
- **Where Vinh writes is checked in one place** (`packages/core/src/outbox/gate.ts`). Never go around it, and do not
  add approvals: the start switch is the one yes for routine messages.
- **Never sign in to Zalo** from a development clone, and never repeatedly. Use `--fake-channel` and `simulate`. Send
  real messages only to the pinned test group.
- **Never** read the live bot's chats, secrets or Zalo session, on the server or a PC, unless Tri asks for it; push on a red `main`, force-push or
  rewrite history; disable tests or lint rules; add a dependency without saying why in the change note.

## Where things are

- [docs/architecture.md](docs/architecture.md): the parts, how a message and a timed step flow, safety rails, data,
  releases.
- [docs/design/](docs/design/2026-12-19-vinh-conduct.md): how Vinh behaves ([conduct](docs/design/2026-12-19-vinh-conduct.md),
  [scenarios](docs/design/2026-12-20-vinh-scenarios.md)); the planned
  [Zoom attendance contract](docs/design/2026-12-18-zoom-attendance-integration.md). Each line people say in the
  scenarios is labelled in `packs/linglot/test/conversation-evals.json` and checked in CI.
- [docs/features/](docs/features/_template.md): one page per feature. Rules of the centre: `docs/reference/`.
- [docs/needs-from-tri.md](docs/needs-from-tri.md): open questions and what the live pilot still needs.
- Guides for cô Hà (Vietnamese, primary) in `docs/huong-dan/`, English twins in `docs/guides/`: same sections, each
  links to the other (`test/repo/docs-links.test.ts`). [Cài đặt](docs/huong-dan/cai-dat.md),
  [dùng hằng ngày](docs/huong-dan/su-dung.md), [chạy thật](docs/huong-dan/bat-dau-chay-that.md),
  [cập nhật](docs/huong-dan/cap-nhat.md), [sự cố](docs/huong-dan/su-co.md), [nhờ sửa bot](docs/huong-dan/yeu-cau-tinh-nang.md),
  [chuyển máy](docs/huong-dan/chuyen-may.md).
