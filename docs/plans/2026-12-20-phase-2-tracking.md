# Phase 2: Tracking and conversations, implementation plan

> **For agentic workers:** use superpowers:subagent-driven-development (or superpowers:executing-plans) task by task.
> **Lean testing:** each task runs the tests of the files it touches plus `npm run check` before its commit; CI is
> the full gate. **One review per task**: fix Critical and Important findings, park Minors in "Parked" at the end
> of this file. No step-by-step code bodies here: interfaces, files and the tests that matter.

**Goal:** Vinh notices homework as it arrives, nudges and reports on the weekly rhythm (Friday table, Monday
stats, praise, pre-class brief), and answers parents', students' and staff's questions in natural language from
facts, handing anything else to the right person.

**Spec:** [Vinh scenarios](../design/2026-12-20-vinh-scenarios.md) (the top-down spec: who says what, which tool
answers) and [feature architecture](../design/2026-12-18-feature-architecture.md) §2 and §4 (data, times, rules).
Also [How Vinh behaves](../design/2026-12-19-vinh-conduct.md) and `AGENTS.md` ("Adding a feature").

**Architecture:** Every capability is a tool: an `ActionDef` with `description` and `examples` in both languages,
a `reach`, and `readOnly` / `verbatim` / `grounded` set honestly, so the natural-language step picks it from
conversation and the guide lists it. What Vinh notices by himself (media arriving, a deadline passing, a parent
left waiting) is an observer or a `tick` job over a `StepLedger`. Family-facing tools are a new kind (`family:
"read" | "notice"`), allowed by a family layer in the access table (Task 1). Replies to families are written from
the tool's facts by a grounded composer (Task 6). Data lives in pack tables through pack services (Task 3).

## Global Constraints

- Code under `packs/linglot/` and `apps/bot/src/simulation/`, except Tasks 1 and 2, which are the only core
  changes (`kind: core`, Tri reviews them before merge; everything after them degrades if they are not merged).
- Every new feature `defaultMode: "shadow"`. `friday-progress` and `weekly-stats` also `maxMode: "confirm"` until
  F-13 is answered. No commit changes a running feature's mode, `pipeline.replyKinds` or
  `control-room.broadcastTargets`.
- Shadow covers every outside effect: Zalo sends, reactions (Task 2), approvals and Sheets writes are drafts.
- **Drafts first, approvals for families:** anything posted to a main group needs the class GV's approval in
  `confirm`; anything that teaches content needs it in every mode (§1.3). Family sends only to PGs whose mapping
  a person confirmed (M23).
- **Idempotent sends:** every send has a key `<feature>:<step>:<classId>:<sessionId|isoWeek>[:<studentId>]`; a
  step past its closing time is skipped and named in the morning message, never run late. Prefer loss over a
  duplicate.
- **Quiet hours** 21:30–07:00 for everything Vinh starts (nudges, tables, relays, praise). A reply to a message a
  family member just sent may go at once.
- **Vietnam time** through `ctx.clock`, `vnParts`, `vnDate`, `isoWeekVn`; weekdays `VnWeekday`.
- **Bilingual:** templates in `templates/<id>/vi/` and `en/` with one `vi/<name>.sample.json`; alerts with
  `titleEn`/`detailEn`; `describeVi` + `describeEn`; labelled settings with `labelVi`/`labelEn`. Family messages
  follow `language.family`. Vietnamese texts write `{{me}}`/`{{Me}}`/`{{you}}`/`{{myName}}`, never "bot",
  "Linglot" or "mình".
- **Never invent:** a family reply states only facts a tool returned; the composer's check (Task 6) falls back to
  the template. No fees, no promises, no ability judgements, no other family's data (`toneFor` and the tools'
  scoping, not habit).
- **Public repo:** invented names, made-up ids (`g-pg-b2-2-minh`, `sheet-b2-2`); no real names, links or ids.
- Migrations additive, embedded: pack `005_tracking` in `packs/linglot/src/migrations.ts`; feature tables
  `f_<id>_*`, ids `001_init`; `lintAdditive` + `lintFeatureTables` in each feature test.
- Each feature: `docs/features/<id>.md`, a `defaults.yaml` scope with `_source:`, a change note. Guides in
  `docs/huong-dan/` and `docs/guides/` updated in Task 12.
- Commits on `build/phase-2`, plain English, no attribution trailers, no AI or model names.

## Load order and files

```
packs/linglot/src/
  migrations.ts           + 005_tracking
  services.ts             + families, submissions, scores, notices, conversation
  domain/families.ts      childOf(threadId) (confirmed PGs only), familyOf(studentId), pause state
  domain/submissions.ts   SubmissionStore, burst grouping, late flag
  domain/scores.ts        ScoreStore, k12Level()
  domain/notices.ts       NoticeStore (absence, excuse, extension, dispute, question, lead)
  conversation/compose.ts grounded composer (facts → reply, checked)
  conversation/handoff.ts holding line, routed ask, relay
packs/linglot/features/
  submissions/ scores-capture/ family-qa/ handoff/ nudges/ friday-progress/ weekly-stats/ class-insight/
packs/linglot/prompts/    submission-classify.v1.md score-extract.v1.md compose.v1.md scores-parse.v1.md
apps/bot/src/simulation/phase2-month.ts
```

Load order: `groupRegistry, controlRoom, staff, teacherWatch, weeklyPlan, reminders, meetings, submissions,
scoresCapture, nudges, fridayProgress, weeklyStats, handoff, familyQa, classInsight, classesTimetable`
(`classes-timetable` stays last: its free-form catch-all is the pack's last rule).

---

## Task 1: Core: the family layer, untagged PG questions, the holding line

Scenarios §0, §1, §11.1–11.4. `kind: core`.

**Files:** `packages/core/src/commands/{action.ts,access.ts,guide.ts}`, `packages/core/src/pipeline/{pipeline.ts,conduct.ts,settings.ts}`,
`packages/core/src/commands/natural.ts`, `packages/ai/prompts/intent.v2.md`, tests beside each,
`docs/design/2026-12-19-vinh-conduct.md` (table and scenarios).

**Interfaces:**
```ts
// ActionDef
family?: "read" | "notice";  // usable by parents, students and unknown members of a family thread
classWide?: boolean;         // a family "read" that may also answer in a main group (class facts only)
quietInThread?: boolean;     // staff, own class's family thread, reach "thread": runs with no read-back
// access.ts
placeVerdict(...) // parent/student/unknown + family action: PG, 1-1 → run; MG → run only if classWide; DM, internal → as today
// AddressMode gains "family": untagged message in a PG or 1-1 from a non-staff member
// pipeline settings: qa: { pgAnswerAfterMinutes: 10, holdingLine: true, chatPerDay: 3 }
```
- A family-thread reply to an untagged question is queued with `notBefore = now + pgAnswerAfterMinutes` and cancelled
  when any staff member writes in that thread first. Tagged questions are answered at once.
- `family: "notice"` actions may run on a natural-language guess (they only record and tell staff); `"read"` as
  read-only. No read-back, suggestion or approval text ever appears in a family place.
- Holding line (`qa.holdingLine`): in a PG or 1-1, `needsHuman` text gets one fixed line when the account replied in
  that thread in the last 30 minutes, or when the topic is fees or policy; MGs stay silent. The alert is unchanged.
- Replies in family places go out only where `pipeline.replyKinds` allows and under the action's feature mode.
- Casual chat is capped at `qa.chatPerDay` replies per person per day in family places.

**Key tests:** a parent's family read in their PG runs and the same action from a parent in the control group is
refused; a non-family action from a parent is silent; MG: `classWide` runs, other family reads silent; a staff
reply within 10 minutes cancels the queued answer; heat after a reply in the last 30 minutes gets one line, without
it silence; GV `quietInThread` in own class PG runs, in another class's PG redirects.

## Task 2: Core: media download and shadow-aware reactions

Phase 1 core gaps (no `downloadMedia`, reactions bypass shadow). `kind: core`.

**Files:** `packages/core/src/channel/channel.ts`, the Zalo and fake channel adapters, `packages/core/src/features/feature.ts`,
`packages/core/src/outbox/` (reaction rows), tests.

**Interfaces:**
```ts
channel.downloadMedia(ref: AttachmentRef): Promise<{ bytes: Uint8Array; mime: string }>; // size cap 15 MB
FeatureCtx.react(ref: MessageRef, emoji: string, o: { idempotencyKey: string }): EnqueueResult; // drafted in shadow
FeatureCtx.media.get(ref): Promise<{ path: string; sha256: string; mime: string }>; // cached under data/media, 30 days
```
**Key tests:** a reaction in shadow is a draft and never reaches the channel; the same key reacts once; download
failure returns a typed error the caller turns into "ask the person", never a crash.

## Task 3: Pack domain: families, submissions, scores, notices

Feature design §2.1, §2.3, §2.5. Migration `005_tracking`.

**Files:** `packs/linglot/src/domain/{families,submissions,scores,notices}.ts` (+ tests), `migrations.ts`, `services.ts`, `domain/events.ts`.

**Interfaces:**
```ts
families.childOf(threadId): { studentId: string; classId: string } | undefined  // confirmed mapping only (M23)
families.pause(studentId, until: Date, by: string, reason: string): void; families.pausedUntil(studentId): Date | undefined
submissions.record(s: { studentId; classId; isoWeek; assignmentId?; mediaIds: string[]; receivedAt; sourceMsgId;
  classifiedBy: "rule" | "ai" | "person"; confidence: number }): Submission   // late from the week's deadline
submissions.forWeek(classId, isoWeek): Submission[]; submissions.mark(...); submissions.extend(studentId, assignmentId, dueAt, by)
scores.record(s: Score): void; scores.forWeek(classId, isoWeek): Score[]; k12Level(correct, assigned)
notices.add(n: { kind: "absence"|"excuse"|"extension"|"dispute"|"question"|"lead"; threadId; studentId?; text; at }): Notice
// events: submission.recorded, score.recorded, notice.added, week.closed, stats.posted
```
**Key tests:** `childOf` is undefined for an unconfirmed (`auto`) mapping; a submission after Saturday 23:59 is
`late`, after Sunday 21:00 belongs to next week; `k12Level` boundaries (0.9, 0.7, 0.5, extra questions capped).

## Task 4: `submissions` (TA-6a)

Feature design §4.1; scenarios §2 rows 1–6, §8.B.

**Observer:** media from a non-staff member of a confirmed PG, 1-1, or an MG (attributed through the sender's PG)
during an open week. Photos within `burstMinutes` (2) form one submission. Classification: TAK12 and shadowing
screenshot fingerprints first (hand off to Task 5), then the nearest open assignment by due date and kind, then the
vision tier (`submission-classify.v1.md`, open assignments as the only options) when unsure (< 0.7). 👍 via
`ctx.react`; one line only when a page is unreadable.

**Tools:** `submission.mark` (GV/TA own, BQL; reach class; read-back), `submission.extend` (same; the PG line after
"đúng"), `homework.missing` (staff read: class, week, kind).

**Key tests:** five photos in two minutes → one submission, one 👍; a parent's phone → the PG's student; an
unconfirmed PG → recorded for internal tracking, no reaction; shadow → reaction drafted; restart mid-burst → still
one submission.

## Task 5: `scores-capture`

Feature design §4.2; scenarios §2 row 2, §3 "Shadowing B2.2: …".

**Observer:** screenshots classified in Task 4 → `score-extract.v1.md` (vision, zod schema `{correct, assigned}` or
`{score}`) → `scores.record` with `source: "screenshot"`; unreadable → a line in the Monday draft for the GV.
Notebook pages → a proposed "Đầy đủ" only.

**Tools:** `scores.enter` (GV/TA own, BQL; `grounded: ["classId"]`; names matched to the roster, unknown names asked,
read-back lists matched names).

**Key tests:** a TAK12 screenshot with 18/20 → K12 "Rất tốt"; "Minh 95, An 80" with two Minh in the class → asks
which; the vision call fails → no score, a note for the GV, never a guess.

## Task 6: Grounded composer and the family read tools (`family-qa`)

Scenarios §1, §2, §7, §11.5–11.6.

**Composer** (`conversation/compose.ts`): `compose({ facts, audience, question, template }): Promise<Bi>`: writer tier
with `toneFor(audience)` and the facts as JSON; then a check: every number, date, time, class and person name in
the reply appears in the facts (folded); otherwise the template rendered from the same facts. AI off or over budget
→ template.

**Tools** (feature `family-qa`, `family: "read"`, child from `families.childOf`, never from words):
`homework.status`, `schedule.next` (`classWide`), `week.plan` (`classWide`, posted plan only), `howto` (`classWide`,
content from settings `family-qa.howto` per level), `scores.mine` (posted stats only). Each also has a staff form
with `classId`/student args (`grounded`).

**Key tests:** the composer's output with an invented date falls back to the template; `homework.status` in PG A
never reads PG B's child; an MG question about one child answers in that child's PG; a student asking for answers
gets no tool (eval line in Task 12).

## Task 7: Handoff, relay and parent-response watch (`handoff`)

Feature design §4.6–§4.7; scenarios §1 rows 4–5, 10–11, 16; §7; §8.A, §8.E.

**Library** (`conversation/handoff.ts`): `handOff({ threadId, topic: RouteTopic, classId, text, lastMessages })`:
the holding line (where the place allows), `ctx.ask` to `People.route(topic, classId)` with the context; no answer
in 2 working hours → BQL. The person's answer is relayed in the thread with a fixed frame and their words
unchanged.

**Tools:** `family.notice` (`family: "notice"`: absence, excuse, extension, dispute, question; records, tells the
GV/TA by DM, pauses nudges for `pauseHours` 48 on absence or excuse), `lead.notice` (unknown DM: one line in working
hours, once per person, alert to BQL; off until Q-12), `family.relay` (GV/TA own, BQL; `verbatim: ["text"]`; to one
confirmed PG), `watch.unanswered` (staff read).

**Job:** parent-response watch, every minute: a parent message in a PG or MG with no staff or Vinh reply for 2 hours
inside working hours → `family-qa` answers if a tool can, else `handOff`. Daily count per GV for the morning
message.

**Key tests:** a relayed answer contains the GV's words exactly; a question answered by a teacher at 1h50 gets no
ping; an ask unanswered past 2 working hours goes to BQL once; a relay after 21:30 waits for 07:00.

## Task 8: `nudges` (TA-3) and class reminders

Feature design §4.3; scenarios §3 rows 2–4, §8.C.

**Job (tick + ledger):** Tuesday and Thursday 19:00, Saturday 17:00: per student with open assignments due within
3 days and nothing received → one PG message naming exactly what is missing (template `nudge`). Never twice in 48 h
per assignment; never to a paused student; only kinds the bot can see (§4.4 filter).

**Tools:** `homework.remindClass` (GV/TA own, CM, BQL; reach class; read-back names the count and the students;
MG post without names + PG nudges; one per class per day), `homework.remindStudent` (`quietInThread`, in that PG),
`student.pause` / `student.resume` (GV/TA own, BQL).

**Key tests:** a nudge Tuesday and a remindClass Wednesday skip the student nudged Tuesday; paused student skipped;
restart at 18:59 Thursday → one round; a reminder asked at 22:00 queues for 07:00 and says so.

## Task 9: `friday-progress` (TA-4)

Feature design §4.4.

**Job:** Friday 19:00 per class: the MG table (✅ / ❌ / – for paused), only assignments due by this Saturday and
only kinds the bot sees, students with everything done first; GV approval in `confirm`; skip when a human TA posted
one (observer, by-person). `maxMode: "confirm"`.

**Key tests:** shadow → draft only; a class with no main group → one alert, no post; a TA's own table at 18:50 → the
step is done by person.

## Task 10: `weekly-stats` (TA-7, TA-8, Điều 14.4, 16)

Feature design §4.5; scenarios §3 "ok / sửa …", §6 "duyệt thống kê".

**Steps:** Sunday 21:00 close (`week.closed`); Monday 08:00 draft (THỐNG KÊ table, Điều 16 levels, praise lines,
missing lines, proposed notebook remarks) to the GV (#A); 11:00 reminder; 11:45 BQL decides; 12:00 nothing posted
without approval (lapse fact, Điều 19 b, rule 7). Approved → MG post, praise in each "Rất tốt" student's PG, the
THỐNG KÊ block written through the sheets service.

**Tools:** `stats.correct` (GV own, BQL; corrections as weekly-plan does, three rounds), `stats.status` (staff
read). `maxMode: "confirm"` (F-13).

**Key tests:** "ok" at 12:00:30 posts nothing; a correction makes a new round and the old approval is ignored;
scores written as numbers (no dates); praise numbers come from data.

## Task 11: Staff and management insight, pre-class brief (`class-insight`)

Scenarios §3, §5, §6, §8.D; feature design §4.8.

**Tools (read):** `progress.overview` (all, a level or a class; "behind" below `progress.behindBelow` 0.7 submitted,
with the reasons from other features' facts), `class.week`, `week.summary`, `brief.show`. **Tool:** `staff.remind`
(BQL; a DM to the GV about a waiting step; read-back). **Job:** T−30 brief by DM to the GV (last week's stats, praise,
missing work, homework far above class level as a question, new students). Morning message: unanswered parents per
GV, late submissions with reasons.

**Key tests:** "lớp nào đang chậm?" from BQL in a PG → one line there, the answer by DM; a GV asking
`progress.overview` for all classes is refused (reach above GV's ceiling); the brief skips a cancelled session.

## Task 12: Guides, eval set, phase simulation, release

**Files:** `docs/features/*.md` for each new feature, `docs/huong-dan/su-dung.md` + `docs/guides/daily-use.md`
(section "Giai đoạn 2" / "Phase 2": switch-on order and what parents see), `packs/linglot/test/conversation-evals.json`
(every example line of the scenario doc with the expected tool or none; run against the fake AI in CI and against
the real fast tier by hand), `apps/bot/src/simulation/phase2-month.ts` + `simulate --phase 2` (3 classes, 4 weeks:
late work with excuses, a dispute, an angry parent, a GV who never approves stats, a restart Saturday 16:59).
Update `docs/archive/2026-12-18-feature-architecture.md` §4 with "As built" notes and `AGENTS.md` "Where things are".

**Exit:** simulation green; eval set ≥ 95 % right tool (none counts) on the fake AI; reviewed; merged to `main`;
release seen.

---

## Decisions made in this plan

1. Family tools are a kind of action, not a separate pipeline: the guide, the access table and the natural step
   treat them like any other tool (Task 1).
2. A PG's untagged question is answered after 10 minutes unless staff answered (scenarios §11.2; Q-9).
3. One holding line in a PG or 1-1 for fees, policy and heat-after-a-reply; silence in the MG (Q-10).
4. Excuses and absences pause nudges for 48 hours on their own; the GV decides anything else (Q-14).
5. The bot never grants extensions or marks work on time; GV/TA tools do, after read-back.
6. Relays keep the person's words; Vinh adds only the frame.
7. `friday-progress` and `weekly-stats` stop at `confirm` until F-13 and four clean weeks.
8. The composer's fact check is the guarantee against invented facts, not the prompt.

## Parked

(Minor review findings go here, one line each.)
