# Phase 4: Oversight, implementation plan

> **For agentic workers:** use superpowers:subagent-driven-development (or superpowers:executing-plans) task by task.
> **Lean testing:** each task runs the tests of the files it touches plus `npm run check` before its commit; CI is
> the full gate. **One review per task**: fix Critical and Important findings, park Minors in "Parked" at the end
> of this file. No step-by-step code bodies here: interfaces, files and the tests that matter.

**Goal:** Vinh watches the centre the way a good head teacher would and tells the right person early: students
slipping (missing work, falling scores, absences), the teacher's turn to grade one student a week, new students in
their first two weeks, midterm and final tests, and the lapses the regulation lists, gathered from what Phases 1–3
already record and put to BQL to confirm or dismiss. Management asks in plain words ("lớp nào đang chậm?", "tháng
này GV nào trễ báo cáo nhiều?") and teaches him answers to reuse ("ghi nhớ: …"). Once a month BQL gets a report.

**Spec:** [Vinh scenarios](../design/2026-12-20-vinh-scenarios.md) §5, §6, §10 (the Phase 4 tools), and
[feature architecture](../archive/2026-12-18-feature-architecture.md) §6 (risk flags, lapses ledger, test cycles,
rotation, new students, knowledge notes, monthly report), §1.7 (lapse facts), §11 (F-4). Also
[How Vinh behaves](../design/2026-12-19-vinh-conduct.md), `AGENTS.md` ("Adding a feature"), the
[Phase 2 plan](2026-12-20-phase-2-tracking.md) and the [Phase 3 plan](2026-12-20-phase-3-grading.md).

**Architecture:** Oversight adds no new source of truth about lessons or homework: it reads the pack's stores
(sessions and report absentees, submissions, scores, gradings, notices, pauses, lapses) and writes only its own
judgements (flags, lapse decisions, notes, rotation turns, test cycles) through new pack services, so features
stay independent. Rules are code over those facts, with every threshold a setting citing its article; no model
decides a flag. The model is used only to pick a stored note that answers a question and to phrase replies from
facts (Phase 2's composer). Everything Vinh starts here goes to staff or management; the one family-facing step is
the neutral homework reminder of Điều 11.5, which never mentions a flag.

**Tech:** TypeScript on the existing pack; `tick` jobs over a `StepLedger`; no new dependency.

**Lean testing:** each rule is a pure function over a small fact list with unit tests at its boundaries; features
are tested on `createTestBot` with a seeded month of facts; one phase simulation covers the whole.

## Conversations this phase serves

| Who, where | They say | Tool | Vinh does |
|---|---|---|---|
| BQL, anywhere | "Lớp nào đang chậm?" | `progress.overview` (Phase 2) + open flags | Classes behind, with why and the number of students flagged |
| CM, CG | "Bạn nào đuối nhất khối B2?" / GV: "Lớp chị có bạn nào đáng lo không?" | `flags.list` | Students with open flags and the facts ("vắng 2/4 buổi, 2 tuần thiếu workbook"); never "kém" |
| GV, DM | "Minh dạo này thế nào?" | `student.overview` | Last 4 weeks: submissions, scores, absences, notices, flags |
| GV, DM | "Chị nhắc Minh rồi" / "Minh ổn rồi, bỏ theo dõi" | `flag.reminded` / `flag.close` | Read-back; the flag moves on |
| GV, DM | "Tuần này chị chấm bài bạn nào?" | `rotation.who` | The rotation student and whether it is done |
| GV, DM | "Lớp chị có bạn mới nào không?" | `newstudents.list` | New students and their first days |
| GV, CM | "B2.2 khi nào thi giữa kỳ?" / BQL: "Lớp nào chưa nhập điểm thi?" | `tests.status` | Session numbers, dates, scores entered |
| BQL, CG | "Tháng này GV nào trễ báo cáo nhiều?" | `lapses.list` | Per person, counted by kind, confirmed and pending, with dates |
| BQL, CG (reply to the weekly list) | "Xác nhận 1, 3; bỏ 2 vì mất điện" | `lapse.confirm` / `lapse.dismiss` | Read-back; recorded with the reason |
| BQL, anywhere | "Ghi nhớ: lớp B2 nghỉ Tết từ 25/1 đến 5/2" | `knowledge.remember` | Read-back with scope and expiry; stored |
| Parent, PG | "Tết các con nghỉ đến bao giờ ạ?" | `family-qa` reads notes first | Answers from the note; no note → handoff as Phase 2 |
| BQL, CG | "Vinh đang ghi nhớ những gì?" / "bỏ ghi nhớ số 3" | `knowledge.list` / `knowledge.forget` | The list / read-back |
| GV, DM (answering a routed parent question) | "Có, thứ 6 học bù 20h" | relay (Phase 2) + offer | After the relay: "Em lưu câu này để lần sau tự trả lời nhé?" → "ừ" → note for that class |
| BQL, CG | "Báo cáo tháng 11" | `report.monthly` | The report, by DM in a family place |

Flags and lapses are staff and management matters: no family place ever shows them, and lapses are for BQL only.

## Global Constraints

- Code under `packs/linglot/` and `apps/bot/src/simulation/`; no core change is planned. If one turns out to be
  needed, it is a separate task marked `kind: core` for Tri.
- New features `defaultMode: "shadow"`, except those that write only to the management (`managementOnly: true`,
  `defaultMode: "auto"`): `lapses-ledger`, `knowledge-notes`, `monthly-report`. No commit changes a running
  feature's mode, `pipeline.replyKinds` or `control-room.broadcastTargets`.
- Shadow covers every outside effect: Zalo sends, reactions, approvals and Sheets writes are drafts. A flag raised
  in shadow is stored with `shadow: true` and kept out of counts and reports, as lapse facts already are.
- **Facts, not labels.** A flag or lapse says what happened, when, and which article applies; never "kém", "lười",
  never an amount of money (feature design §1.7). Delays caused by the bot never count against a person.
- **Who may see what:** flags to the class GV, CM and BQL; lapses to BQL only; nothing of either in a family place
  or the staff group. Management asking in a family place gets the answer by DM (access table, as built).
- **Idempotent sends:** every send has a key `<feature>:<step>:<classId>:<sessionId|isoWeek>[:<studentId>]`; a
  step past its closing time is skipped and named in the morning message, never run late. Prefer loss over a
  duplicate.
- **Quiet hours** from the outbox (`outbox.quietStart`/`quietEnd`, today 23:30–06:00) for everything sent to
  families; messages to staff and management may go at any hour, but daily digests use their set times.
- **Vietnam time** through `ctx.clock`, `vnParts`, `vnDate`, `isoWeekVn`; weekdays `VnWeekday`.
- **Bilingual:** templates in `templates/<id>/vi/` and `en/` with one `vi/<name>.sample.json`; alerts with
  `titleEn`/`detailEn`; `describeVi` + `describeEn`; labelled settings with `labelVi`/`labelEn`. Family messages
  follow `language.family`. Vietnamese texts write `{{me}}`/`{{Me}}`/`{{you}}`/`{{myName}}`, never "bot",
  "Linglot" or "mình".
- **Never invent:** replies are written from the tool's facts through Phase 2's composer; a note answers a family
  only inside its scope and audience; fees, complaints and policy stay with people.
- **Public repo:** invented names, made-up ids; no real names, links or ids.
- Migrations additive, embedded: pack `007_oversight` in `packs/linglot/src/migrations.ts`; feature tables
  `f_<id>_*`, ids `001_init`; `lintAdditive` + `lintFeatureTables` in each feature test.
- Each feature: `docs/features/<id>.md`, a `defaults.yaml` scope with `_source:`, a change note. Guides in
  `docs/huong-dan/` and `docs/guides/` updated in Task 8.
- Commits on `build/phase-4`, plain English, no attribution trailers, no AI or model names.

## Review Focus

1. No flag, lapse or note leaks to a family place or the staff group; lapse tools are BQL-only in every place.
2. Every flag and lapse cites dated evidence and an article; no label, no amount; bot-caused delays excluded.
3. Thresholds are settings with `_source:`; paused and excused weeks are handled as the setting says.
4. A note answers a family only in its scope and audience, through the composer check; expired notes are never used.
5. One flag per student, type and open period; one weekly list; one monthly report; all restart-safe.

## Expected from Phases 1–3

From Phase 1 (on `main`): `calendar` sessions with `n`, `cycle`, `status`; `session_reports.absentees` (names as the
GV wrote them); `lapses.observe` / `since`; `people.route`; `students` with `created_at` and `left_at`. From the
Phase 2 plan: `submissions.forWeek`, `scores.forWeek`, `families.pauseOf`, `notices.since` (absence, excuse,
dispute), `week.closed`, `progress.overview`, `compose`, `handOff` and the relay, `family-qa`'s answer path. From the
Phase 3 plan: `gradings` (review turnaround, GV corrections), the `p_linglot_rotation` table and
`rotation.studentOf` (read), the Điều 19 b fact for a batch left unapproved. Where one of them changes before
this phase starts, the consuming task adapts and the plan is updated in the same commit.

## Load order and files

```
packs/linglot/src/
  migrations.ts            + 007_oversight
  services.ts              + flags, lapseDecisions, notes, rotation (write), tests, attendance
  domain/flags.ts          FlagStore, the rule functions
  domain/attendance.ts     absences per student from report absentees (matched to the roster) and notices
  domain/lapse-decisions.ts decisions over LapseLog facts, kinds
  domain/notes.ts          NoteStore, scope and audience, expiry
  domain/rotation.ts       RotationStore (next student, done)
  domain/tests.ts          test sessions per cycle, scores entered
packs/linglot/features/
  risk-flags/ class-watch/ test-cycles/ lapses-ledger/ knowledge-notes/ monthly-report/
packs/linglot/prompts/     note-match.v1.md
apps/bot/src/simulation/phase4-month.ts
```

Load order: after Phase 3's features and before `handoff` and `family-qa`: `riskFlags, classWatch, testCycles,
lapsesLedger, knowledgeNotes, monthlyReport` (`classes-timetable` stays last).

---

## Task 1: Pack domain: flags, attendance, lapse decisions, notes, rotation, tests

Feature design §2.1 (`Flag`, `LapseCandidate`, `KnowledgeNote`), §6. Migration `007_oversight`.

**Files:** `packs/linglot/src/domain/{flags,attendance,lapse-decisions,notes,rotation,tests}.ts` (+ tests),
`migrations.ts`, `services.ts`, `domain/events.ts`, `students.ts` (emit `student.joined` / `student.left`).

**Interfaces:**
```ts
type FlagType = "absent" | "missing-work" | "falling" | "no-homework" | "check-own-work"
flags.raise({ studentId, classId, type, evidence: Evidence[], rule: string, shadow }): Flag | undefined  // undefined: already open
flags.open({ classId?, level?, studentId? }): Flag[]; flags.remind(id, by); flags.escalate(id); flags.close(id, by, reason)
attendance.absences(studentId, lastSessions: number): { sessionId: string; date: string; excused: boolean }[]
  // report absentees matched with matchStudent (unsure matches are not counted), plus absence notices for that date
lapseDecisions.decide(factId, d: "confirmed" | "dismissed", by, reason?): void
lapseDecisions.list({ since, until?, personId?, kind?, state?: "pending" | "confirmed" | "dismissed" }): LapseRow[]
lapseKindOf(rule: string): LapseKind   // "zoom-link-late" | "report-late" | "plan-late" | "stats-late" | "grading-late" | "rotation-missed" | "meeting" | "other"
notes.add({ text, scope: { classId? , level? }, audience: "family" | "staff", expiresAt?, by }): Note
notes.inScope({ classId, audience, at }): Note[]; notes.forget(id, by)
rotation.next(classId, isoWeek): string | undefined; rotation.set(...); rotation.done(classId, isoWeek, by)
tests.forCycle(classId, cycle): { midterm?: SessionRecord; final?: SessionRecord; scoresEntered: number }
// events: flag.raised, flag.closed, student.joined, student.left, lapse.decided, note.saved
```
- A student present at a class's first roster import is not "new": `student.joined` fires only for later additions.
- `LapseLog` stays as Phase 1 built it; kinds are derived from the rule text for older facts, and new
  `observe` calls may pass `kind`.

**Key tests:** a second `raise` of an open flag returns undefined; an unsure absentee match is not an absence; an
absence notice for that date makes it `excused`; `lapseKindOf("Điều 22: Gửi báo cáo muộn")` is `report-late`; an
expired note is not `inScope`; the first import emits no `student.joined`.

## Task 2: `risk-flags` (Điều 3.2, 7.1, 11.5, 12.2)

Feature design §6.1; conversations rows 2–4.

**Rules** (pure, over the facts of the last `riskFlags.window` 4 weeks; thresholds are settings with `_source:`):
- `absent`: the second missed session of the last four (excused absences count unless `countExcused` is false; the
  evidence says which were excused).
- `missing-work`: the second closed week with an assignment missing (paused weeks and extended items excluded).
- `falling`: three closed weeks with the workbook score or K12 level going down each week, at least
  `fallingMinDrop` (1.0 point or one level) in total.
- `no-homework` (Điều 11.5): a closed week with nothing submitted → step 1, a neutral reminder in the student's PG
  (template `homework-reminder`, never naming a flag or AI) unless the GV says "đã nhắc"; still nothing the next
  week → escalated to the GV and BQL.
- `check-own-work`: workbook results two or more levels above the student's in-class stars and test results, or
  answers identical to another student's on the same page (from Phase 3 gradings) → a question to the GV only,
  worded as a question ("Anh/chị xem giúp em bài của Minh tuần này có tự làm không ạ?"), never sent to a family.

**Steps:** on `week.closed`, `report.received` and `score.recorded`, the rules run for the students concerned;
a new flag is told at once (Điều 12.2 "ngay"): a DM to the class GV and one line in the control group for BQL, with
the evidence. A flag closes by `flag.close`, or by itself after `autoCloseWeeks` (3) clean weeks, noted to the GV.

**Tools:** `flags.list` (GV/TA own class, CM, BQL; read; a class, a level or all), `student.overview` (same; read;
a student's last 4 weeks), `flag.reminded`, `flag.close` (GV/TA own, CM, BQL; read-back).

**Key tests:** absent at sessions 2 and 4 of the last four → one flag, told once; a paused week is not missing work;
scores 9, 8, 6.5 → `falling`, 9, 8.5, 8.5 → none; the 11.5 reminder goes once and its text has no flag words; a
`check-own-work` question goes only to the GV; flags in a family place: the tools are not family tools (silent for
families; BQL by DM); shadow → flags stored as shadow and nothing sent.

## Task 3: `class-watch`: GV rotation and new students (Điều 7.4, 7.5, 12.3)

Feature design §6.4, §6.5; conversations rows 5–6. One feature, two steps.

**Rotation (tick + ledger):** Monday 08:00 per class, `rotation.next`: never the same student twice before all had
a turn, new students first in their first 14 days, paused students skipped; DM to the GV ("Tuần này chị chấm bài
của Minh nhé"). Phase 3 `grading` hides that student's grading from the batch and the GV grades by hand
(`scores.enter` or "chị chấm Minh 8 điểm" → `rotation.done`). Week close without it → `lapses.observe` (Điều 7.4,
kind `rotation-missed`) for the GV, unless the student submitted nothing.

**New students (tick + ledger):** for 14 days after `student.joined`, one daily line at 20:00 to the GV covering all
their new students (submitted? replied in their PG? attended the last session?); nothing on a day with nothing new.

**Tools:** `rotation.who` (GV/TA own, BQL; read), `rotation.done` (GV own; read-back), `newstudents.list` (GV/TA own,
CM, BQL; read).

**Key tests:** a class of 5 goes through all 5 before a repeat; a new student is picked first; the rotation lapse is
observed once and not when nothing was submitted; the new-student line stops after day 14 and skips empty days;
restart Monday 08:00:30 → one rotation message.

## Task 4: `test-cycles` (GV-6, Điều 8, 18)

Feature design §6.3; conversations row 7; Q-8 (course length per class).

**Steps (tick + ledger):** from each class's `cycleLength`, the midterm at session `testCycles.midtermAt` (default
half of the cycle, rounded up; 13 for 26, 10 for 20) and the final at the last session; the GV is told two sessions
before ("Buổi 11: còn 2 buổi nữa đến bài kiểm tra giữa kỳ"). After a test session, test scores are expected through
`scores.enter` (kind `test`) and a comment per student; a reminder after 3 days if fewer than all are entered. At
the end of a cycle, one line for BQL: tests held, scores and comments complete (the fact Điều 8.3 and 18 rely on;
no amount).

**Tools:** `tests.status` (GV/TA own, CM, BQL; read: "khi nào thi giữa kỳ?", "lớp nào chưa nhập điểm thi?").

**Key tests:** a 20-session class is told at sessions 8 and 18; a cancelled session shifts the count as the calendar
does; scores 14 of 15 entered → one reminder; the cycle line is written once.

## Task 5: `lapses-ledger` (Chương VI)

Feature design §6.2, §1.7; conversations rows 8–9.

**Steps:** Monday 09:00, one numbered list to BQL in the control group: last week's non-shadow facts still pending,
grouped by person, each with the article, the evidence and the date, and facts the bot covered marked as such.
Nothing on a week with no facts. A pending fact older than 4 weeks is listed once more, then left pending.

**Tools (BQL, admin only; reach `system`, so staff are refused and family places answer by DM):**
`lapses.list` (read; period "tuần này", "tháng này", "tháng 11"; a person; a kind in words: "trễ báo cáo",
"link Zoom", "kế hoạch", "thống kê", "chấm bài"; "nhiều nhất" ranks people by count), `lapse.confirm`,
`lapse.dismiss` (by number of the last list or by person and date; reason kept; read-back; several in one message).

**Rules:** whether a bot reminder counts as a disciplinary "nhắc nhở" is BQL's decision (Q-22, default no); amounts
are never computed. Confirmed facts feed the monthly report.

**Key tests:** "tháng này GV nào trễ báo cáo nhiều?" ranks by `report-late` facts of the month; a GV asking
`lapses.list` anywhere is refused or silent; "xác nhận 1, 3; bỏ 2" makes three decisions after one read-back; a
shadow fact is never listed; the Monday list is sent once after a restart.

## Task 6: `knowledge-notes`, and family answers from notes

Feature design §6.6; scenarios §6 "Ghi nhớ"; conversations rows 10–13.

**Tools:** `knowledge.remember` (BQL; CM for teaching notes; `verbatim: ["text"]`; scope from the words: a class, a
level or all; audience `family` unless the text is about fees, refunds, staff or complaints, which are always
`staff`; an end date in the text sets the expiry; read-back shows all three), `knowledge.list` (staff read),
`knowledge.forget` (BQL; read-back).

**Use:** a pack function `notes.answer(question, { classId, audience })`: the notes in scope (at most 30) go to the
fast tier with `note-match.v1.md` as options plus "none"; a pick above 0.8 returns the note's text as facts for
`compose`. Phase 2's `family-qa` and `handoff` call it before handing off; staff get it through a read tool
`knowledge.ask` ("lớp nghỉ Tết khi nào?"). After a relayed answer from a GV or BQL (Phase 2), Vinh offers to keep it
("Em lưu câu này để lần sau tự trả lời nhé?"); "ừ" stores it for that class, `family` audience, 90 days.

**Admin page:** a read-only list of notes on the dashboard is parked for a later core change; the chat tools are the
way to list and remove them in this phase.

**Key tests:** a family question matching a B2 note in a B1 PG gets no answer from it; a fee note is never used for a
family; an expired note is never used; the composer check drops an answer that adds a date not in the note; the
offer after a relay appears once and only to the person who answered.

## Task 7: `monthly-report` (Điều 17, 18)

Feature design §6.7; conversations row 14; F-4.

**Step:** the 1st of each month at 08:00, to the control group: per GV, sessions held and cancelled, links and
reports late (confirmed and pending), plans and stats on time, grading batches approved and how fast (Phase 3),
rotation turns done, test cycles completed, students flagged and closed, parent questions left waiting (Phase 2);
then the centre's totals and the month's AI spend against the cap. "Đạt đầu ra" (F-4) shows "chưa tính" until
defined. Written from facts by template, not by the model.

**Tools:** `report.monthly` (BQL, admin; read; "báo cáo tháng 11", "báo cáo tháng này đến hôm nay").

**Key tests:** a seeded month gives the expected numbers per GV; pending and confirmed lapses are counted apart;
the report is sent once after a restart on the 1st; asked from a PG by BQL → one line there, the report by DM.

## Task 8: Guides, evals, phase simulation, release

**Files:** `docs/features/*.md` for each new feature; `docs/huong-dan/su-dung.md` + `docs/guides/daily-use.md`
("Giai đoạn 4: theo dõi" / "Phase 4: oversight": what BQL receives and when, how to confirm lapses, how "ghi nhớ"
works, the switch-on order); `packs/linglot/test/conversation-evals.json` gains every line of the conversations
table; `apps/bot/src/simulation/phase4-month.ts` + `simulate --phase 4` (3 classes, 5 weeks: a student absent twice,
one with falling scores, a new student mid-month, a GV who skips the rotation, a midterm, a note used by a parent and
one expired, the 1st of the month, a restart Monday 08:59); `docs/architecture.md` (§2 feature table, roadmap) and
`AGENTS.md` "Where things are".

**Exit:** simulation green; eval set ≥ 95 % right tool on the fake AI; reviewed; merged to `main`; release seen.
The design's exit (BQL uses the weekly lapse list for a month) is checked on the PC, not in CI.

---

## Decisions made in this plan

1. Oversight reads the facts Phases 1–3 record and writes only its own judgements; no rule is decided by a model.
2. A flag is told at once to the GV and BQL (Điều 12.2 "ngay"); families never see a flag.
3. The Điều 11.5 reminder to a student is neutral and never mentions AI; "possible own-work" is a question to the GV.
4. Lapses are facts for BQL only, with no amounts; BQL confirms or dismisses each; a bot reminder is not "nhắc nhở".
5. Notes have a scope and an audience; fee, refund, staff and complaint notes are staff-only whatever is asked.
6. Vinh offers to remember an answer a person gave, so the same question is answered next time without a handoff.
7. The monthly report is a template over facts, sent to the control group; F-4 stays uncomputed until defined.
8. Rotation and new-student watch are one feature (`class-watch`); the rotation turn feeds Phase 3's accuracy loop.

## Parked

(Minor review findings go here, one line each.)
