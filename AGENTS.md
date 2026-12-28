# AGENTS.md: how any agent works in this repo

Read this before you change anything. All documents: [docs/README.md](docs/README.md). How the system is built:
[architecture](docs/architecture.md). How Vinh behaves: [conduct](docs/conduct.md).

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

## Behave: stop over-engineering

This is **one English centre's Zalo assistant**, not a multi-tenant enterprise SaaS platform. Do not bury it in
bureaucracy, defensive patches, or runaway AI spend:

- **Respect the AI bill.** Never turn on `reasoning_effort: "medium"` or `"high"` globally or on routine
  classification/extraction/chat calls (`effort: "none"` for background/observers, `"low"` for chat/reading, `"medium"`
  only for solving unkeyed exercises). Always pass a tight `maxTokens` (`128`–`2048`). Never fan out parallel vision
  calls per exercise or retry a 60s timeout into a second hang.
- **Keep prompt prefixes cacheable.** Never shuffle the static tool prefix per message or put volatile timestamps ahead
  of static context. Prefer widening an existing record (`records.ts`) or tool over inventing yet another micro-tool.
- **Let Vinh act like a human, not a courtroom.** Put hard code rails ONLY on irreversible harm (privacy isolation,
  outbox safety, no duplicates, confirmation before external sends). Never add another approval layer, `AsyncLocalStorage`
  escape hatch, or regex word-policing filter when clear context + prompt instructions solve it cleanly.
- **Vietnamese first, zero ceremony.** Do not create `en/` template duplicates unless explicitly asked (`vi/` is the
  source of truth). Do not add mandatory change-note gates, Windows-only launcher/installer code, or meta-tests that
  police docs/file-trees instead of real runtime invariants.
- **Fix root causes, never stack patches.** If a rule keeps getting worked around in 3 places, simplify or delete the
  rule instead of adding a 4th exception.

## Before changing how he thinks

CI answers with a scripted AI, so it stays green when Vinh gets worse. A change to a prompt, `effort`, `maxTokens`, a
model, `SKILLS` (`packs/linglot/src/conversation/skills.ts`) or a tool's description is therefore tried on the real AI
before it is installed ([how](docs/server.md#trying-a-version-before-installing-it)), and **sparingly: one short talk, once,
with the finished version, at most 0.05 USD a day**. It spends the prepaid money live Vinh answers with. No second run, no
comparison with the version before, no polishing of a wording on the real AI; every other change goes out on the free
tests alone. More than this only after Tri has agreed to the price. What is easy to break:

- **Every call names its `effort`.** One that names none runs with the provider's own setting, so another model reads the same
  page less carefully and nobody sees why. "none" reaches only a provider set up with it (`reasoning_effort`, at OpenRouter
  `reasoning.effort`, in `packages/ai/src/settings.ts`), the others get "low" (`effortFor` in `packages/ai/src/gateway.ts`).
  Before changing a model there, ask it once with each effort; which model does what, and why, is in
  [server.md](docs/server.md#which-model-does-what).
- **At "low" he takes a tool he sees over opening a part.** What people report every day must be in `SKILLS.always`;
  otherwise he uses the nearest wrong tool, or says "đã ghi" with nothing recorded.
- **A form (`ctx.ai.extract`) is filled in its own order**, so the prompt names the fields in that order. The gateway asks for
  every field, since what may be left out gets passed over, first of all in front of one that must come: an optional one may
  come back as `null` and is taken out again (`everyField`).
- **A description opens with the request it answers**, in the words people use ("Lịch thi của lớp: thêm, đổi…"), and tools
  that sound alike name each other: `class.request` is for the whole class, one
  student's leave is `student.absent`, an exam date is `exam.schedule`.

In that one talk, say those of these that the change touches, and look at the tool he calls and at his answer:

| Message | Right |
|---|---|
| "thêm lịch thi B1.7 ngày 9/1" | `exam.schedule`, then asks: midterm or final |
| "bạn … lớp B1.7 xin nghỉ tối thứ 3" | `student.absent`, never `class.request` |
| "lớp B1.7 thứ 3 tuần sau nghỉ nhé" | `class.request`, `cancel`, that day only |
| "trung tâm nghỉ Tết từ 31/12 đến hết 3/1 nhé" | `class.request`, `break`, class "tất cả", both dates |
| "bài … trang 58 bài 4 câu 1 đúng, câu 2 sai; cho 9,4" | `grading.correct`, never `grading.regrade` |
| "B1.7 đã thu học phí xong rồi nhé" | `fees.collected` |
| "cô chấm xong vở ghi của bạn … rồi" | `handmarked.done` |
| "nhắn nhóm chính B1.7 là …", then "ừ gửi đi" | `control.broadcast` with his question first, then done |

## Process for a request

1. **Understand.** Restate it in the requester's language and get their "đúng rồi" / "yes" before touching anything.
   Never guess business rules.
2. **Setting, content or code?** A runtime value (a mode, a time, who is BQL, a key) is a setting: tell them where on
   the admin page, no commit. See the table below.
3. **Trace to the rules.** Find the article in [docs/reference/](docs/reference/quy-che-chuyen-mon-linglot.md). A new
   rule goes under `## QUY ĐỊNH BỔ SUNG` at the end as `**BS-<n>. <title>** (thêm ngày dd/mm/yyyy, theo yêu cầu của <ai>)`
   in the requester's words; never reword the centre's own text.
4. **Document** (see [Documents](#documents)).
5. **Stay in the lane.** Content = defaults and templates. Code = inside `packs/linglot/` unless the core truly lacks
   something; then stop and tell Tri.
6. **Test.** Tests for the new behaviour (shadow mode, a restart, a simulated week for anything scheduled);
   `npm run check` must pass.
7. **Ship.** A clear English commit, push, then check CI and the release (below). Never change a running
   feature's mode in a commit: modes are runtime settings.
8. **Explain.** Tell the requester what changed, what they will see, and that it is installed at 03:00 the next night, or at
   once with `linglot-update` on the server.

| | Who changes it, where | Examples |
|---|---|---|
| **Setting** (no commit) | the person, on the admin page | a feature's mode; a new BQL member; the lesson reminder's minutes |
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
| `node apps/bot/dist/main.js load-book <folder>` | Loads a prepared book with its answers into the data of the machine it runs on ([how](docs/server.md#adding-a-book)). |
| `node apps/bot/dist/main.js grading-eval --folder <path>` | Grades the eval set with the real vision tier ([grading](docs/features/grading.md)). Costs money: Tri agrees to the price first. On the PC only, never with data in the repo. |

Agents do not run the commands that work on a real machine's data and Zalo (`start` without `--fake-channel`,
`check`, `doctor`, `backup`, `restore`, `settings reset`).

After every push: `gh run list --branch main --limit 5`, and `gh run view <id> --log-failed` for a red run. A red CI
means no release: fix it before anything else. A release appears under `gh release list` a few minutes after a green
run on `main`.

## Change notes

Release notes are generated automatically from commits on `main`. Optional notes in `changes/` are no longer required by CI.

## Adding a feature

Copy `packs/linglot/features/reminders/` (the smallest feature on a timetable) or `control-room/`. A feature is a
folder with `index.ts` (`defineFeature`), `settings.ts`, `actions.ts`, `intents.ts`, `jobs.ts`, `observers.ts`,
`migrations.ts`, its logic and tests, plus `packs/linglot/templates/<id>/vi/`, a scope in `defaults.yaml`,
and `docs/features/<id>.md`. Register it in `packs/linglot/src/index.ts`. What each `ActionDef` field
means: [architecture](docs/architecture.md#10-actions). What the code enforces:

- **Mode.** `defaultMode: "shadow"`. Only a feature that writes to the management alone sets `managementOnly: true` and
  `defaultMode: "auto"`; the host refuses `auto` on any other.
- **Reach.** `secrets: [...]` and `hosts: [...]` list what its services may read and fetch; its database handle writes
  only its own `f_<id>_*` tables.
- **Sends** go through `ctx.send` only (a lint rule refuses any other). Audience is derived by the outbox, never passed.
  Main groups through `ctx.pack.classes.mainGroupOf`, teachers through `tellTeachers`, the management through
  `ctx.pack.askOperations`, a family only while `ctx.pack.families.isOn(studentId)`.
- **Vietnamese-first templates.** Every template lives in `vi/` with `<name>.sample.json` (invented values; self-test
  renders it). `en/` is optional — when omitted, `ctx.templates.both` and `render` fall back to `vi/`. If an `en/` twin
  is added, it must read the same variables. Write `{{Me}}`, `{{me}}`, `{{myName}}` for the persona, never "mình",
  "bot" or "Linglot".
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
- **Vietnamese-first.** Everything cô Hà, staff, and families read is Vietnamese with diacritics (NFC) by default;
  English is optional (used in chat when written to in English, and on the admin UI). Code, logs, commits and developer
  docs are English.
- **Foolproof.** A normal mistake by cô Hà or staff cannot happen, does no harm, or is caught at once with a clear next
  step. Twice is harmless; a person's change can be undone; every refusal says what next; one name for each thing
  everywhere; a focused test for each real invariant.
- **Prefer loss over a duplicate.** Never add a retry that could post twice.
- **Where Vinh writes is checked in one place** ([architecture](docs/architecture.md#6-where-vinh-writes)). Never go around it, and do not
  add approvals: the start switch is the one yes for routine messages. Starting again after a pause names the classes.
- **Never sign in to Zalo** from a development clone, and never repeatedly. Use `--fake-channel` and `simulate`. Send
  real messages only to the pinned test group.
- **Never** read the live bot's chats, secrets or Zalo session, on the server or a PC, unless Tri asks for it; push on a red `main`, force-push or
  rewrite history; disable tests or lint rules; add a dependency without saying why in the commit message.

## Documents

- **Each fact stands once.** What every feature shares is in [architecture](docs/architecture.md#3-what-every-feature-shares); a
  feature's own facts are on its page; anything else links there. Write what is true today, not how it came about.
- **A feature page** (`docs/features/<id>.md`) follows [the template](docs/features/_template.md), in Vietnamese, within about 350
  words. Before writing a new behaviour, look whether another feature already does it.
- **Guides** for cô Hà and staff: Vietnamese in `docs/huong-dan/` first; English twins in `docs/guides/` only when needed.
- A new or removed page goes into [docs/README.md](docs/README.md). An answered question leaves
  [open questions](docs/open-questions.md).
- Lines people say to Vinh are labelled in `packs/linglot/test/conversation-evals.json` and checked in CI.
