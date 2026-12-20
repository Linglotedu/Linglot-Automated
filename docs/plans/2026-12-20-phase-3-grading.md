# Phase 3: Grading, implementation plan

> **For agentic workers:** use superpowers:subagent-driven-development (or superpowers:executing-plans) task by task.
> **Lean testing:** each task runs the tests of the files it touches plus `npm run check` before its commit; CI is
> the full gate. **One review per task**: fix Critical and Important findings, park Minors in "Parked" at the end
> of this file. No step-by-step code bodies here: interfaces, files and the tests that matter.

**Goal:** Vinh grades workbook homework the way a careful TA would: he keeps each book's answer key once (from the
teacher), reads the student's photos or PDF, scores in code, writes a short comment, marks the pages in red, and
gives the batch to the class's GV. Nothing returns to a student until the GV approved it (always, in this phase).
Every GV correction is measured, and a level's grading stays in drafts until it is accurate enough.

**Spec:** [Vinh scenarios](../design/2026-12-20-vinh-scenarios.md) §2, §3, §10 (the grading tools), and
[feature architecture](../archive/2026-12-18-feature-architecture.md) §5.1 (keys, steps, review, gate, cost), §9
(AI use), §11 (F-2, F-9, F-11). Also [How Vinh behaves](../design/2026-12-19-vinh-conduct.md), `AGENTS.md`
("Adding a feature") and the [Phase 2 plan](2026-12-20-phase-2-tracking.md), whose tools this phase builds on.

**Architecture:** Two features over one pack domain. `answer-keys` turns a GV's photo or typed key into an approved
key stored by **book + page + exercise**, reused by every class on that book. `grading` notices a recorded workbook
submission (`submission.recorded`), extracts answers with the vision tier, scores in code against the approved key,
asks the writer tier for one comment, draws the annotation, and puts the result in a per-class review batch for the
GV. The GV talks to Vinh to approve or correct ("ok", "Minh câu 3 đúng", "cho An 8,5"); each correction is stored as
a disagreement and the batch is redrawn. Approval returns the pages to the student's PG and writes the score through
`scores.record`, so Phase 2's weekly stats and `scores.mine` pick it up. Families ask about their own returned work
in natural language (`grading.mine`); a disputed item goes to the GV through Phase 2's `family.notice`.

**Tech:** TypeScript on the existing pack; one image library for rotate/resize/overlay and one PDF-to-page renderer,
chosen in Task 2 so the single-file bundle and the Docker image both carry them (why, in the change note); an open
font with Vietnamese glyphs for the overlay; the AI gateway's `vision` and `writer` tiers through `ctx.ai`.

**Lean testing:** scoring, rounding and key matching are pure functions with unit tests; features are tested on
`createTestBot` with a fake AI returning fixed extractions; annotation has two golden images; the real eval set (D-5)
never enters the repository and runs only on the PC through the eval command (Task 9).

## Conversations this phase serves

| Who, where | They say | Tool | Vinh does |
|---|---|---|---|
| GV, DM (photo of the teacher's book) | "Đáp án trang 24 sách B2 nhé" | `key.add` | Reads the page, replies with the key as a numbered list; "ok" stores it |
| GV, DM | "Bài 3 câu 2 chấp nhận cả 'has gone'" | `key.fix` | Read-back; open drafts on that page are re-scored |
| GV, DM | "B2.2 chấm xong chưa?" / BQL: "tuần này chấm bài đến đâu rồi?" | `grading.status` | Per class: graded, waiting for review, returned, waiting for a key |
| GV, DM (reply to the batch) | "ok" / "ok hết" | approval of the batch | Returns go out, scores recorded |
| GV, DM | "Minh bài 2 câu 3 đúng" / "An câu 5 sai, đáp án là went" / "cho An 8,5" | `grading.correct` | One read-back with the new scores; after "đúng" redraws; recorded as a disagreement |
| GV, DM | "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên" | `grading.comment` (`verbatim`) | Replaces the comment |
| GV, DM | "Cho chị xem bài của Hà" / "chấm lại bài của Hà" | `grading.show` / `grading.regrade` | Sends the annotated pages / grades again |
| GV, DM | "Bài Minh để chị chấm tay" | `grading.hold` | Takes it out of the batch; GV's score later through `scores.enter` |
| Student, PG | "Bài workbook tuần này em được mấy điểm?" | `grading.mine` | Score and comment if returned; else "cô đang chấm, xong anh gửi em" |
| Student, PG | "Sao câu 3 em sai ạ?" | `grading.mine` (item) | Own answer and the key for that returned item; "why" goes to the GV (Q-11) |
| Parent, PG | "Cô chấm nhầm câu 5 của cháu rồi ạ" | `family.notice` (dispute, with the grading) | "Dạ em nhờ cô xem lại câu 5 ạ"; the GV gets the page and the item |
| Student, PG | "Anh cho em đáp án bài 4 với" | none | As Phase 2: no key before return, ever |
| BQL, CG | "Chấm bài có chính xác không?" / "chi phí AI tháng này?" | `grading.accuracy` / `ai.spend` | Agreement per level, gate state; spending against the cap |

Management may ask any of these anywhere; in a family place the answer goes by DM (access table, as built).

## Global Constraints

- Code under `packs/linglot/` and `apps/bot/src/simulation/`, except Task 1, the only core change (`kind: core`,
  Tri reviews it before merge; grading still works without it, with the global cap only).
- Every new feature `defaultMode: "shadow"`. `grading` also `maxMode: "confirm"`: the GV approves every batch in
  this phase. No commit changes a running feature's mode, `pipeline.replyKinds` or `control-room.broadcastTargets`.
- Shadow covers every outside effect: Zalo sends, reactions, approvals and Sheets writes are drafts.
- **Nothing returns without the GV.** A return is sent only from an approved batch; the approval code never appears
  in a family place. Keys are never shown to a student before that student's work on that page was returned.
- **Idempotent sends:** every send has a key `<feature>:<step>:<classId>:<sessionId|isoWeek>[:<studentId>]`; a
  step past its closing time is skipped and named in the morning message, never run late. Prefer loss over a
  duplicate.
- **Quiet hours** from the outbox (`outbox.quietStart`/`quietEnd`, today 23:30–06:00) for everything Vinh starts;
  returns also keep to `grading.returnWindow` (default 07:00–21:30). A reply to a message a family member just sent
  may go at once.
- **Vietnam time** through `ctx.clock`, `vnParts`, `vnDate`, `isoWeekVn`; weekdays `VnWeekday`.
- **Bilingual:** templates in `templates/<id>/vi/` and `en/` with one `vi/<name>.sample.json`; alerts with
  `titleEn`/`detailEn`; `describeVi` + `describeEn`; labelled settings with `labelVi`/`labelEn`. Family messages
  follow `language.family`. Vietnamese texts write `{{me}}`/`{{Me}}`/`{{you}}`/`{{myName}}`, never "bot",
  "Linglot" or "mình". The grading comment itself is the teacher's voice (below), framed by Vinh's line.
- **Never invent:** a score comes from code, never from a model; an unreadable answer is "unsure", never "wrong";
  a comment names only items and facts from the grading; family answers go through Phase 2's composer check.
- **Public repo:** invented names, made-up ids (`g-pg-b2-2-minh`, `book-b2-sb`); no real names, photos or keys of a
  real book. Test pages are drawn by the tests.
- Migrations additive, embedded: pack `006_grading` in `packs/linglot/src/migrations.ts`; feature tables
  `f_<id>_*`, ids `001_init`; `lintAdditive` + `lintFeatureTables` in each feature test.
- Each feature: `docs/features/<id>.md`, a `defaults.yaml` scope with `_source:`, a change note. Guides in
  `docs/huong-dan/` and `docs/guides/` updated in Task 9.
- Commits on `build/phase-3`, plain English, no attribution trailers, no AI or model names.

## Review Focus

1. A return to a family only from a GV-approved batch, in every mode and after a restart.
2. Scores computed in code from an approved key; unsure never counted wrong; 0.25 rounding; numbers never dates.
3. No key or another student's work reaches a student; `grading.mine` binds the child from the PG only.
4. Every GV correction lands in the agreement data; the level gate reads only that data and the eval set.
5. AI spend stays inside the grading share; over it, grading pauses with a clear message, never a silent gap.

## Voice of the comment (Q-13)

Setting `grading.commentVoice`: `teacher` (default) or `persona`. With `teacher`, the comment is written as the class
GV to the student, "Cô/em" (or the GV's own title from `persona.titles`, e.g. "Thầy"), and Vinh frames it:
"Nhận xét của cô Lan: …". With `persona`, Vinh writes it in his own student tone. Either way the GV sees and approves
the exact words.

## Expected from Phase 2

Phase 2 is still being built; this plan relies on these names from its plan (Tasks 2–7, 10):
`ctx.media.get(ref)` and `ctx.react`; `submissions` store and event `submission.recorded { id, studentId, classId,
isoWeek, assignmentId?, late }`; `scores.record(Score)` with `source: "bot"` never replacing a person's score;
`families.childOf(threadId)` / `familyOf(studentId)`; `notices.add` and the tool `family.notice` (kind `dispute`);
`compose({ facts, audience, question, template })`; `handOff({ topic: "grades", … })` and `People.route("grades",
classId)`; `scores.enter` for hand scores; `weekly-stats` reading workbook values from `scores.forWeek`. Where one
of them changes before merge, the task that consumes it adapts, and the plan is updated in the same commit.

As merged (checked in Task 3): the composer is `ctx.pack.conversation.compose({ facts, audience, question, template, … })`;
`handOff(ctx, input)` is a function in `packs/linglot/src/conversation/handoff.ts`; `family.notice` is an action of the
`handoff` feature, `scores.enter` of `scores-capture`, `scores.mine` of `family-qa`; `submission.recorded` also carries
`classifiedBy`; `families.childOf(threadId)` and `familyOf(studentId)`, `people.route(topic, classId)`, `scores.record`
and `scores.forWeek` are as named.

## Load order and files

```
packages/ai/src/{settings.ts,gateway.ts,ledger.ts}     Task 1: feature shares, spend read
packages/core/src/ai/types.ts, features/feature.ts     Task 1: ctx.ai.spend
packs/linglot/src/
  migrations.ts           + 006_grading
  services.ts             + keys, gradings, rotation (read; filled in Phase 4), books
  media/pages.ts          normalise, PDF → pages, page hash
  domain/keys.ts          AnswerKeyStore
  domain/gradings.ts      GradingStore, batches, disagreements
  domain/scoring.ts       scoreItems(), roundQuarter(), formatScore()
  grading/annotate.ts     SVG overlay → PNG
packs/linglot/features/
  answer-keys/ grading/
packs/linglot/prompts/    key-extract.v1.md answers-extract.v1.md grading-comment.v1.md
packs/linglot/assets/fonts/   the overlay font and its licence
apps/bot/src/simulation/phase3-weeks.ts; apps/bot/src/cli/grading-eval.ts
```

Load order: Phase 2's list with `answerKeys, grading` after `weeklyStats` and before `handoff`
(`classes-timetable` stays last).

---

## Task 1: Core: per-feature AI budget share and a spend read

F-9 (US$30 a month, alert at 80 %; both already in `ai.monthlyUsd` and `warnAt80`). `kind: core`.

**Files:** `packages/ai/src/{settings.ts,gateway.ts,ledger.ts}` (+ tests), `packages/core/src/ai/types.ts`,
`packages/core/src/features/feature.ts`, the fake AI in `packages/testkit`.

**Interfaces:**
```ts
// settings scope "ai"
featureMonthlyUsd: Record<string, number>   // default { grading: 20 }; readonly on the page (Tri)
// gateway: before a call by feature F with a share, refuse when F's month spend ≥ share (AiBudgetError "feature")
//          one 80 % alert per feature and month (key "ai-budget-80:<feature>")
AiClient.spend(): { monthUsd: number; capUsd: number; byFeature: Record<string, number>; dayUsd: number }
FeatureCtx.ai.spend  // read-only, same value
```
- `essential` still bypasses only the day cap, never the month cap or a feature share (today it bypasses both;
  this is the one behaviour change, noted for Tri).
- A control-room read `ai.spend` ("chi phí AI tháng này?", BQL, read) is added to `control-room` (pack).

**Key tests:** grading at its share is refused while another feature still runs; the 80 % alert fires once per
feature per month; an `essential` call at the month cap is refused; `spend()` sums by feature from the ledger.

## Task 2: Pages: normalise photos, render PDFs, recognise repeats

Feature design §5.1 step 1.

**Files:** `packs/linglot/src/media/pages.ts` (+ test), `package.json` (the two libraries), change note.

**Interfaces:**
```ts
pagesOf(media: { path: string; mime: string }[]): Promise<Page[]>
type Page = { path: string; width: number; height: number; hash: string; from: { mediaPath: string; pdfPage?: number } }
// rotate by EXIF, deskew when cheap, long side ≤ 2000 px, JPEG; PDF: one PNG per page, at most `grading.maxPdfPages` (10)
samePage(a: Page, b: Page): boolean   // perceptual hash: a re-sent photo is graded once
```
- A page that cannot be read (corrupt, too small, PDF over the limit) is returned as `{ error }` with a reason the
  grading feature turns into one line to the student ("Ảnh 2 mờ quá, em chụp lại giúp anh nhé").
- The choice of libraries is made here: both must run in the single-file bundle on Windows and in `node:24-slim`;
  `self-test` renders a sample PDF and a sample photo so a broken native piece fails the release, not the PC.

**Key tests:** a sideways photo comes out upright; a 3-page PDF gives 3 pages; the same photo sent twice is
`samePage`; an 11-page PDF stops at 10 and says so.

## Task 3: Pack domain: keys, gradings, batches, disagreements

Feature design §2.1 (`Assignment.answerKeyId`, `Score`), §5.1. Migration `006_grading`.

**Files:** `packs/linglot/src/domain/{keys,gradings,scoring}.ts` (+ tests), `migrations.ts`, `services.ts`,
`domain/events.ts`.

**Interfaces:**
```ts
type KeyItem = { exercise: string; item: string; answers: string[]; points?: number; note?: string }
keys.draft({ bookId, page, items: KeyItem[], fromMediaHash?, by }): AnswerKey        // state "draft"
keys.approve(keyId, by): AnswerKey; keys.fix(keyId, change: KeyItemChange, by): AnswerKey   // new version, old kept
keys.forPage(bookId, page): AnswerKey | undefined    // latest approved
books.of(classId): string | undefined                // per-class book id, from setting answer-keys.books or asked once
type Graded = { exercise; item; answer: string; verdict: "right" | "wrong" | "unsure" | "excluded"; box?: Box; key?: string }
gradings.draft({ submissionId, studentId, classId, isoWeek, pages: GradedPage[], score: number, comment: Bi, keyVersions })
gradings.correct(gradingId, c: ItemCorrection | ScoreOverride | CommentChange, by): Grading   // writes a disagreement
gradings.batchOf(classId, isoWeek): Batch; gradings.approve(batchId, by); gradings.markReturned(gradingId, at)
gradings.disagreements({ level?, since }): Disagreement[]   // item-level: bot verdict, GV verdict, score delta
rotation.studentOf(classId, isoWeek): string | undefined     // table only; Phase 4 gv-rotation fills it
// scoring.ts (pure)
scoreItems(key: AnswerKey, answers: ExtractedAnswer[], o: { strictSpelling: boolean }): { items: Graded[]; score: number }
roundQuarter(x): number; formatScore(x, lang): string   // 8.5 → "8,5" (vi) / "8.5" (en)
// events: key.approved, grading.drafted, batch.approved, grading.returned, grading.corrected
```
- Score = 10 × right ÷ (items graded, excluding `excluded`); `unsure` items are left out of the score until the GV
  decides them, and a batch with an unsure item cannot be approved without "ok hết" (counts them as the bot's best
  reading) or a decision.
- Matching: case, spaces, curly quotes and final punctuation ignored; spelling strict unless the key lists a
  variant; several accepted answers per item.

**As built:** `keyVersions` are the ids of the `AnswerKey` rows used (each id is one version);
`KeyItemChange` is `answers` (set an item's answers, adding the item), `variant` (one more accepted answer) or `exclude`;
a fix of a draft edits it in place, a fix of an approved key is a new approved version. `gradings.approve(batchId, by,
{ acceptUnsure })`: "ok hết" turns each unsure item into the bot's reading (`guess`), and one never read is left out of
the score. A comment change is not a disagreement; a GV's own score is (kind `score`). `scoreItems` also takes
`unsureBelow` (default 0.8). Books: the class's entry in `answer-keys.books`, then the GV's answer (`books.set`), then
the level's entry. With no item graded (every item unsure or excluded) there is no score: `score` is
`undefined` (NULL in the table), never 0. `approve` refuses such a grading with `{ ok: false, reason: "ungraded",
gradingIds }` even under "ok hết", until the GV marks an item or gives a score; `markReturned` refuses a grading with no
score, so the return and comment steps hold it for the GV.

**Key tests:** 17 right of 20 → 8.5; 7 of 9 → 7.75; unsure items never lower the score; "Went." matches "went";
"wnet" is wrong; a key fix makes a new version and old gradings keep theirs; `formatScore(8.5, "vi")` is "8,5".

## Task 4: `answer-keys`

Feature design §5.1 "Answer keys"; conversations table rows 1–2.

**Tools:**
- `key.add` (GV, CM, BQL; reach `class`; photo in the message or the one just before it, or typed items): the vision
  tier reads the teacher's page with `key-extract.v1.md` (zod: page number, exercises, items, answers); the reply is
  the key as a numbered list with the page and book, and waits for "ok" (`requiresApproval`, approver the sender);
  "bài 2 câu 3 là …" before "ok" edits the draft. Typed form: "đáp án trang 24 bài 1: 1 went, 2 saw …".
- `key.fix` (same people; read-back): change one item, add a variant, exclude an item ("bỏ câu 4, không tính");
  drafts that used the old version are re-scored by `grading` (`key.approved` event).
- `key.show` (staff read): "đáp án trang 24 sách B2" → the stored key, by DM in a family place.
- Asking for a key: when `grading` meets a page with no approved key it emits `key.missing { bookId, page, classId }`;
  this feature asks the class GV once per book and page (one DM a day collecting all missing pages; ask `#E`).
- Which book: `books.of(classId)`; unknown → the GV is asked once ("Lớp B2.2 dùng sách nào ạ?"), the answer stored.

**As built:** `key.missing` is `{ classId, page?, bookId? }`: with no `bookId` it means the class's book is unknown, and
the GV is asked "Lớp B2.2 dùng sách nào ạ?" in the same daily DM. Features have no question port (`#E`), so the daily DM
is a plain message whose answers are the commands themselves: the key (`key.add`) and "lớp B2.2 dùng sách …" (`key.book`,
read back, "ok"). `key.add` also takes "đáp án trang 24 sách B2" with no photo as a request to see the stored key (TAs may
ask; only GV, chuyên môn, BQL add). One photo, one page per key. A named book must be one already in use (setting,
`key.book`, or a stored key) or a class or level code: an unknown name never creates a book. An edit before "ok" applies at
once only in the sender's DM (where the read-back is); elsewhere it is read back like a fix. "Bài 3 câu 2 …" with no page
means the key the sender added or fixed in the last 24 hours (`keys.recentBy`).

**Key tests:** a photo → draft list → "ok" → approved, reused by a second class on the same book; an edit before
"ok" changes only that item; a missing key is asked once a day, never twice for the same page; a student's photo in a
PG never creates a key; shadow → the read-back is a draft and nothing is stored as approved.

## Task 5: `grading`: extraction and scoring

Feature design §5.1 steps 2–3; F-2 (late work is graded and marked late).

**Observer:** `submission.recorded` for a `workbook` (or `supplementary` with a key) submission of a class whose TA
is the bot (`ta: "bot"`; classes with a human TA are not graded, Q-15) → `pagesOf` → per page, the vision tier with
`answers-extract.v1.md`, given the page numbers of the assignment and the exercises of their keys as the only
options: `{ page, exercises: [{ exercise, items: [{ item, answer, confidence, box }] }] }` → `scoreItems` → stored
as a draft grading. Confidence below `grading.unsureBelow` (0.8) → `unsure`. A page whose number cannot be matched
→ the whole page `unsure` with "trang?" for the GV. No approved key → waits for `key.approved`.

**Budget:** before each call, `ctx.ai.spend()`; when the grading share is used up, the submission waits, the GV's
next batch message says which students are waiting ("chưa chấm được vì hết ngân sách tháng: Minh, An"), and BQL gets
one alert a day. Never `essential`.

**Steps:** grading runs as work arrives; a `tick` re-tries waiting submissions after `key.approved` or a new month.
A restart in the middle grades each submission once (gradings keyed by `submissionId` + key versions).

**Key tests:** a fake extraction with 18 right, 1 wrong, 1 unsure → 9.47 → 9.5 shown, the unsure item flagged; a
resubmitted photo does not create a second grading; budget exhausted → no AI call, a waiting list and one alert;
a class with a human TA is not graded; a late submission is graded and marked late.

**As built:** `packs/linglot/features/grading/` (shadow, `maxMode: "confirm"`, `selfTest` = `pagesSelfTest()`). The
observer only queues (`f_grading_queue`); a once-a-minute tick grades a submission once its burst is over (the
submissions feature's `f_submissions_bursts`), so later photos of the burst and the vision placement count. The page
options: the pages the assignment's title names ("Workbook trang 24-25"; assignments carry no page field), all with an
approved key or the work waits (no AI call, `key.missing` per page, once per change); a title naming no page offers every
page of the class's book that has a key (new `AnswerKeyStore.approvedPages`). Supplementary work is graded only when its
title names keyed pages. Pages and their readings are stored per submission (`f_grading_pages`), so a restart, a budget
wait or a key fix never pays for a page twice; `key.approved` re-scores untouched drafts of that page from the stored
reading (drafts with any GV decision are left as they are). A page that is the same picture as one already made for the
student is a duplicate (no second grading). Budget: `ctx.ai.spend()` against `ai.featureMonthlyUsd.grading` and the month
cap before making pages and before each call; waiting work is looked at each tick at no cost; one BQL alert a day
(`f_grading_budget_alerts`); `budgetWaitingLine(ctx, classId)` and `waitingOf` are for Task 7's batch message. `Grading`
gains `late` (column in `006_grading`, not yet released). Page files go under `data/media/grading-pages`; the core media
sweep does not enter sub-folders, so the feature's daily `pages` job deletes them after `MEDIA_KEEP_DAYS`. The untrusted
file hardening (ledger) is in `pages.ts`: size checked before reading (15 MB), photo pixels from the header before
decoding (40 MP; unknown formats never decoded), PDFs drawn in a worker thread from a `data:` URL with
`isEvalSupported: false`, `disableFontFace: true`, a heap limit (512 MB) and a time limit (60 s). Grading runs in shadow
too (the drafts are internal; the student's "send it again" line is a draft there). The comment is empty until Task 6.

## Task 6: Comments and annotation

Feature design §5.1 steps 4–5; Q-13.

**Comment:** the writer tier with `grading-comment.v1.md`, given only the grading facts (score, wrong items with the
student's answer and the key, exercise names) and `grading.commentVoice`; one or two sentences, specific, one next
step; a perfect page gets praise only. Code checks the result like Phase 2's composer: any item, number or word in
quotes that is not in the facts → the template comment (`comment-plain`: score plus "Em xem lại các câu cô đánh dấu
nhé"). Never about the student's ability, never compared with others.

**Annotation** (`grading/annotate.ts`): SVG overlay on the normalised page, red `#E00000`: ✓ beside right items, the
key beside wrong ones, "?" beside unsure (review copy only), the score top-right, the comment at the bottom or in
free space; rendered to PNG. The review copy and the return copy differ only in the "?" marks.

**Key tests:** a reply naming an item that is not wrong falls back to the template; golden images for one page with
right, wrong and unsure marks and for a perfect page; Vietnamese diacritics render (the font is embedded).

**As built:** `features/grading/comment.ts` writes the comment when a grading is drafted (and when a key change re-grades a
draft; a grading already made is never commented again). Facts: `{ score, perfect, wrong: [{ exercise, item, answer, key }],
exercises, voice, title }`; `title` is the GV's from `persona.titles`, else "cô". `commentProblem` checks both languages:
at most two sentences and 300 characters; an exercise named must be the work's, an item named ("câu 9", "bài 2 câu 9",
"items 3 and 5") a wrong one; every number in the facts (or 10); a quoted word a wrong item's answer or key; capitalised
words in the facts or a short list of plain words (so no name); no ability or comparison words; on a perfect page short
praise only (160 characters, no exercise or item, no number but the score, no advice such as "xem lại", "check", "next
time"). Templates `comment-plain`
("Điểm: 8,5. Em xem lại các câu cô đánh dấu nhé.") and `comment-perfect` (praise). No call when nothing is graded or the
budget is used up. Setting `grading.commentVoice` (`teacher` | `persona`, page-editable). `src/grading/annotate.ts`:
`overlaySvg` (pure) and `annotate` (page + overlay → PNG via `@napi-rs/canvas`, which renders the SVG text with the
registered font); marks sized from the answer's box; a wrong item with no box is listed under the comment ("Bài 2, câu 4:
has gone"); the comment always comes first and the strip grows to hold every such item (past 30, a last line "… và N câu
sai nữa"); characters XML cannot carry are dropped before drawing; an unsure one with no box is not drawn, so the two copies differ only in "?"; every answer's box counts as
taken for the comment's place. Font: DejaVu Sans Bold cut to Latin, Vietnamese, ✓ and ✗ (78 KB, Bitstream Vera/DejaVu
licence beside it) in `packs/linglot/assets/fonts`, copied by the release to `assets/fonts`. `drawGrading(ctx, g, copy,
lang)` (for Task 7) writes `annotated/<gradingId>-<n>-<copy>.png` beside the pages, score and comment on the first page,
and throws when a stored page could not be drawn (never a partial set); the `pages` job deletes annotated files after `MEDIA_KEEP_DAYS`. Self-test also draws a mark with the font. Golden images
in `packs/linglot/test/fixtures/annotate/` are compared with a 1% pixel tolerance (Windows and Linux antialiasing), plus
checks for red at each mark's place; `UPDATE_GOLDEN=1` rewrites them.

## Task 7: Review by the GV, by conversation

Feature design §5.1 "Review"; conversations rows 3–9.

**Steps (tick + ledger):** per class, a batch is sent to the GV by DM at `grading.batchAt` (Sunday 08:00 for the
week's work) and at `grading.lateBatchAt` (18:00 daily for late work, when any): one text summary (each student,
score, unsure count, late, waiting for a key or budget) then the annotated pages, unsure first, one student per
message with at most `grading.imagesPerMessage` (8) images, so a reply to a page always names one student (decision 9). The batch is an approval `#A` with the GV as approver; Sunday 20:00 a
reminder; Monday 11:00 still open → BQL is told and may approve (`grading.approve` is open to BQL); the fact goes to
`lapses.observe` under Điều 19 b for the GV, no amount (feature design §1.7).

**Tools (GV/TA own class, BQL; reach `class`):** `grading.correct` (item right or wrong, with an optional key
answer; a score override; names matched to the roster as `scores.enter` does, a reply to a page binds its student),
`grading.comment` (`verbatim: ["text"]`), `grading.show`, `grading.regrade`, `grading.hold`, `grading.status` (also
CM, BQL; read). Corrections change something, so they follow the platform rule (read back, then "đúng"); to keep
the GV's load low, one message may carry several ("Minh câu 3 đúng, câu 5 sai; An 8,5") and gets one read-back with
the new scores. After "đúng" the pages are redrawn and the batch stays open.
An item marked with a new accepted answer offers "thêm vào đáp án?" (→ `key.fix`), so the next student gets it right.

**Key tests:** "ok" approves only the batch it answers; a correction after approval of that student's page needs a
read-back and re-return (Task 8); two students named Minh → asks which; Monday 11:00 open batch → one BQL message and
one lapse fact; restart after the batch was sent → not sent again; shadow → the batch is a draft.

**As built:** `features/grading/{review,corrections,parse,actions,intents}.ts`, migration `002_review` (steps ledger
`f_grading_steps`, `f_grading_rounds`: each send of a batch with the gradings it showed, its approval and the notes read,
`f_grading_page_msgs`, `f_grading_quotes`). The review job runs every minute; steps `grading:{batch,reminder,bql}:<class>:<week>`
and `grading:late:<class>:<day>`. The summary is the approval itself (`grading.batch`, approver the GV, BQL when the class has
none; template `batch`); the pages follow, one student per message (at most `imagesPerMessage`), captioned, unsure first.
A late round re-sends the summary of every draft and only the new pages; an approval of an older round, or one whose batch
gained unseen work, approves nothing (the batch is sent again). Plain "ok" needs every unsure answer decided; an "ok"
refused (unsure answers left, or work with no graded item) closed its approval, so the batch is opened again at once
with a new code (no pages re-sent) and the refusal names it and "duyệt bài chấm lớp X"; "ok hết"
(`grading.approve`, also BQL: "duyệt bài chấm lớp B2.2 [hết]") takes the bot's readings. Text written to the batch's
approval with its code or as a reply ("#A4 Minh câu 3 đúng", "#A4 ok hết") is read from the ask's notes each minute. An
approval that expires (24 h) while the batch waits is asked again at once with a new code (pages not re-sent), up to a week
after the Monday report. Corrections, comment, hold and regrade are two steps: a `noConfirm` command reads the change back as
`grading.apply` (approver the person who asked; answer "ok", with the code when a batch is also open), applied after it;
the changed pages are redrawn and sent to them. Names are matched with `resolveName` (moved to `src/matching.ts`, shared
with `scores.enter`); a reply to a page image binds its student (an observer records the quote; 5 minutes). The commands
have `reach: "thread"` + `quietInThread` and do nothing in a family group, so a GV's "câu 3 đúng" to a class is never a
command. Domain: `GradingState` gains `held` (never approved or returned), `hold`, `discard` (regrade), `ofStudent`,
`openBatches`, `batchesOf`. A correction of approved work is applied (state stays approved) and read back as "will be sent
again"; the re-return is Task 8. `grading.show` sends the GV copy by DM, searching only classes the person may see (a class they may not see is refused
before any name is looked up, so no reply names or confirms another class's student); `grading.status` (also chuyên môn, read).
The Zalo channel cannot send images yet (`NotSupportedError`), so page messages fail on Zalo until the channel supports them;
Task 9 adds image sending, and grading stays in shadow until it does.

## Task 8: Returns, scores and family questions

Feature design §5.1 "Returns"; scenarios §1 row 9, §2; conversations rows 10–12.

**Returns:** on `batch.approved`, each student's pages go to their confirmed PG (`families.familyOf`) inside
`grading.returnWindow`, with the line "{{Me}} gửi bài Workbook tuần này cô Lan đã chấm nhé: 8,5/10." and the framed
comment; `scores.record({ kind: "workbook", value, source: "bot", reviewedBy: gvId, returnedAt })`; `grading.returned`.
A student without a confirmed PG: score recorded, no send, the GV's batch summary says so. A held student: nothing.

**Tools:** `grading.mine` (`family: "read"`, child from `families.childOf`; the latest returned grading, or a named
week; an item question gives the student's answer and the key for that returned item; not yet returned → "cô đang
chấm, xong {{me}} gửi em nhé"); replies through `compose` with the grading as facts. Disputes ("cô chấm sai câu 5")
are Phase 2's `family.notice` (kind `dispute`) with `gradingId` and item when the text names one; the GV's DM shows
that page; a GV correction of a returned page is read back ("Em sửa câu 5 thành đúng, 8,5 → 9, và gửi lại bài cho
Minh, đúng không chị?") and re-returns with "Cô đã chấm lại câu 5 nhé".

**Key tests:** nothing is sent before approval, after a restart either; a return at 22:00 waits for 07:00; the score
lands in `scores.forWeek` as a number and the Monday stats draft shows it; `grading.mine` in PG A never reads PG B; a
key item for an unreturned page is never shown; a re-return after a correction goes once.

**As built:** `features/grading/{returns,family}.ts`, migration `003_returns` (`f_grading_returns`: one row per approved
grading, `sent` / `no-family` / `failed` / `pending` while pages could not be drawn; `f_grading_disputes`). A `returns` job
each minute sends every approved grading not yet returned; by the ledger ruling there is no `grading.returnWindow`: returns
follow the outbox quiet hours (`familySendAt`), and the job itself waits until they end, so `returnedAt` is when the work went
(the key test runs with quiet hours 21:30–07:00, so "22:00 waits for 07:00" holds there). The send key is
`grading:return:<class>:<week>:<student>:<gradingId>` (a student may have two gradings in a week). The line names the GV by
title only ("cô đã chấm"): there is no store of staff names. The score is recorded for the submission's `forWeek` and its
assignment's kind (`workbook` unless supplementary), `reviewedBy` the approver; with no family group it is recorded with no
`returnedAt`. The batch summary and the approval's reply name students with no confirmed family group. `grading.mine` is a
family read without `classWide`, so the access table keeps it silent in a main group; it never shows a key for work not
returned and only for a wrong item of returned work (decision 8); work queued or not yet returned is "being graded".
Disputes: the grading feature observes `notice.added` (kind dispute; `NoticeStore.get` added), takes the student's work
returned in the last 21 days and the item the text names, records it in `f_grading_disputes` and sends the GV the text and
that page (`sendPages` takes the page indexes); `handoff` still hands the notice off, its wording widened to grading
disputes. A correction of returned work is read back with ", và gửi lại bài cho <name>"; after "ok" the corrected pages go to
the family once (key with the apply nonce) with `rereturn` ("Cô đã chấm lại bài 1 câu 5 nhé: 9/10.") and the score is
recorded again; approved work not yet returned needs nothing (its return sends the corrected work).

## Task 9: Accuracy loop, the level gate, eval, guides and release

Feature design §5.1 "Accuracy loop", §8 exit criteria, §10 (AI evals).

**Agreement** (`grading.accuracy`, CM and BQL read; also a Monday line in the morning message): per level over
the last 4 weeks, item agreement (items the GV left as graded ÷ items graded) and score agreement (share of gradings
whose approved score is within ±0.25 of the bot's first score), from `gradings.disagreements`. When
`rotation.studentOf` names a student (Phase 4), that student's grading is hidden from the GV's batch and compared with
the GV's own `scores.enter` score instead.

**Level gate (drafts until accurate):** a level is `drafting` until the eval set (D-5) for that level gives item
agreement ≥ `grading.gate.evalItems` (0.95) on ≥ `grading.gate.evalPages` (30) pages; until then its classes are
graded silently (nothing to the GV, nothing to families) even in `confirm`, and `grading.status` says why. In this
phase review stays on every batch; the §5.1 gate (items ≥ 97 %, score within ±0.25 on ≥ 95 %, over 4 weeks) is only
reported to BQL when reached; reducing review is a later decision (T-7).

**Eval command:** `node apps/bot/dist/main.js grading-eval --folder <path>` on the PC: reads photos and a
`truth.json` per page (the GV's marks: page, items, verdicts, score; format in the feature doc), grades with the real
tiers under the grading share, prints agreement per level and writes the per-level result the gate reads. No photo,
name or answer is logged or committed.

**Channel images (before grading leaves shadow):** `ZaloChannel.send` sends `images` (several in one message where Zalo
allows it, else one per message in order, the caption on the first), with a channel-contract test and a fake-channel
check that a page message reaches the GV. Until this lands the feature must not be switched to `confirm` on Zalo: the
batch summary says the pages follow, and without them the GV would approve work they never saw. The release notes and
`grading.md` say so.

**Also:** `docs/features/answer-keys.md` and `grading.md`; guides `docs/huong-dan/su-dung.md` +
`docs/guides/daily-use.md` ("Giai đoạn 3: chấm bài" / "Phase 3: grading": how a GV adds a key, reviews, corrects;
what families see); `packs/linglot/test/conversation-evals.json` gains every line of the conversations table;
`apps/bot/src/simulation/phase3-weeks.ts` + `simulate --phase 3` (2 classes on one book, 2 weeks: a key added by photo,
an unsure page, a GV correction, a dispute, a late batch, the budget running out, a restart Sunday 08:01); the
architecture's roadmap and §2 feature table; `AGENTS.md` "Where things are".

**Key tests:** agreement maths on a fixed disagreement list; a level without an eval result stays drafting in
`confirm`; the eval command on two drawn test pages prints the expected numbers with the fake AI.

**Exit:** simulation green; eval set ≥ 95 % right tool on the fake AI; reviewed; merged to `main`; release seen.
The level gate on real data is reached on the PC after D-5, not in CI.

---

## Decisions made in this plan

1. Keys are per book + page + exercise and approved once by a GV; every class on that book reuses them.
2. Scores come from code; the model only reads answers and writes the comment; unsure is never wrong.
3. The GV reviews every batch in this phase (`maxMode: "confirm"`); the §5.1 gate is reported, not acted on.
4. A level is graded silently until its eval set passes, so a weak level never costs GV time or reaches a family.
5. Grading has its own share of the monthly AI budget (US$20 of US$30) and is never `essential`.
6. The comment speaks as the teacher ("Cô/em"), framed by Vinh, until Q-13 says otherwise.
7. Classes with a human TA are not graded by the bot (the TA grades; Q-15).
8. A correct answer is shown to a student only for their own returned, wrong item.
9. Graded pages go to the GV one student per message (at most `imagesPerMessage` images), not several students packed
   into one message: a reply to a page then binds exactly one student, which the corrections rely on. Developer's
   ruling in Task 7's fix round (dev decisions are delegated); the owner may reverse it.

## Parked

(Minor review findings go here, one line each.)
