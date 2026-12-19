# Linglot Assistant: feature architecture (Phases 1–5)

| | |
|---|---|
| Status | Draft v0.1, 18/12/2026 |
| Builds on | [Base platform design](2026-12-18-base-platform-design.md) (contracts: §4), [Project description](2026-12-18-linglot-assistant-design.md) (process map: §5), [Phase 0 plan](2026-12-18-phase-0-base-platform.md) |
| Source rules | [`docs/reference/quy-che-chuyen-mon-linglot.md`](../reference/quy-che-chuyen-mon-linglot.md) |
| Purpose | Every feature after Phase 0, designed top-down against the base, so each phase only needs its detailed task plan written when it starts |

---

## 1. Ground rules for all features

1. **The bot is the TA.** Tri decided the bot replaces as much of the TA's work as possible
   and grades. Where the regulation says "TA does X, GV checks", the bot does X and the class's
   GV checks. Where it says "TA reports to GV and BQL", the bot reports.
2. **A class can still have a human TA.** Per-class setting `ta: "bot" | <Zalo ID>`. With a
   human TA, each TA step becomes **Watch** (the bot checks and nudges the TA) instead of
   **Do**, and the "no double posts" rule (base §6.12 / parent §6.12) applies.
3. **The 10 % rule (Điều 15.4) is respected structurally.** Anything that teaches content in a
   main group (supplementary homework, answer keys, corrections) is posted only after the GV's
   explicit approval, in every mode. This is enforced by the core, not by habit: such actions
   carry `requiresApproval` (applies even in `auto`) and their features a `maxMode` (Phase 0
   plan, amendment M22).
4. **A private group is used for family messages only after a person confirmed its mapping**
   (class + student). Automatic matching may drive internal tracking, never a send (M23). One
   wrong match would send a child's grades to another family.
5. **Shadow covers every outside effect**, not only Zalo: Sheets writes, e-mails and file uploads
   are drafted (visible on the admin page) while a feature is in shadow.
6. **Family text is archived only after consent** (M4, F-6).
7. **Lapse facts cite the article that actually applies to that person.** Điều 22's fixed amounts
   for late plans, late supplementary homework and late stats name the **TA**; when the bot is
   the TA and a step is late because a GV did not approve, the fact is recorded under Điều 19
   (b or j) for the GV with no amount, and BQL decides.
8. **Every feature starts in `shadow`** and moves to `confirm`, then `auto`, on cô Hà's or Tri's
   decision after its shadow week matches reality. Exception (as built, 2026-12-19): a feature that
   writes only to the management (`managementOnly`: control group, test group, DMs to the management,
   alerts) starts in `auto`, as control room, group registry and core maintenance do.
9. **Times are settings with a `source:`** and per-class overrides; the defaults below come from
   the regulation and the class's own KẾ HOẠCH tab.
10. **No feature talks to another directly.** They share the pack's domain layer (§2) and core
    or pack events.
11. **The bot's voice:** grading comments use "Cô/em" (the grading criteria require it). Every
    other message speaks as "Linglot" in a neutral, warm register until BQL answers F-5.

My calls are marked **(call)**; each can be changed in settings or by correcting this document.

---

## 2. The Linglot domain layer (pack services)

Shared state lives in the pack (`packs/linglot/domain/`, tables `p_linglot_*`), written only
through these services (base Phase 0 plan, Task 14 `definePack`). Features read and write
through `ctx.pack`.

### 2.1 Entities

| Entity | Key fields | Written by |
|---|---|---|
| `Class` | `id` ("B2.2"), `level` (B1/B2/C1/IELTS), `kind` (group / one_to_one), `gvId`, `ta` ("bot" or Zalo ID), `chuyenMonId?`, `mainGroupId`, `sheetId`, `startDate`, `status`, `zoomLink?` | classes-timetable, admin |
| `SessionSlot` | `classId`, `weekday` (1–7), `start` ("20:00"), `durationMin` (105) | classes-timetable |
| `Session` | `classId`, `n` (1…26 within the cycle), `cycle`, `date`, `startAt`, `endAt`, `zoomLinkAt?`, `reportAt?`, `recordingUrl?`, `attendance[]`, `status` (planned / held / cancelled) | classes-timetable, teacher-watch |
| `Student` | `id`, `classId`, `name`, `joinedAt`, `leftAt?`, `privateGroupId?`, `parentIds[]`, `isNew` (first 14 days) | group-registry, onboarding |
| `Week` | `classId`, `isoWeek`, `startDate` (Mon), `planText`, `planApprovedBy`, `planPostedAt`, `supplementary[]`, `supplementaryApprovedBy`, `status` (drafting / approved / posted / closed) | weekly-plan, weekly-stats |
| `Assignment` | `id`, `weekId`, `kind` (workbook / k12 / shadowing / summary / notebook / supplementary / test), `title`, `dueAt`, `maxScore?`, `answerKeyId?`, `items?` | weekly-plan, teacher-watch (workbook from report) |
| `Submission` | `id`, `assignmentId?`, `studentId`, `mediaIds[]`, `receivedAt`, `sourceMsgId`, `classifiedBy` (rule / ai / person), `confidence`, `late` | submissions |
| `Score` | `assignmentId`, `studentId`, `value?` (number), `level?` (Điều 16 level), `remark?`, `source` (bot / gv / ta / import / screenshot), `reviewedBy?`, `returnedAt?` | grading, scores-capture, weekly-stats |
| `Flag` | `studentId`, `type`, `evidence`, `raisedAt`, `state` (open / reminded / escalated / closed) | risk-flags |
| `LapseCandidate` | `personId`, `rule` (Điều …), `evidence`, `observedAt`, `coveredByBot`, `decision?` | lapses-ledger |
| `KnowledgeNote` | `question`, `answer`, `scope` (class / all), `approvedBy`, `at` | knowledge-notes |

### 2.2 The week, as data
From the class's KẾ HOẠCH tab (example B2.2, one session on Monday 20:00):

| Day | Default task (students) | Bot's work |
|---|---|---|
| Session day | Học buổi n; nhận Workbook n | GV-1 link watch, GV-3/4 report watch; Workbook assignment created from the report |
| Session + 1…2 | Làm bài, ôn bài | Tue/Thu nudges (TA-3) |
| Thursday | Nạp bài K12 | K12 due |
| Friday | Nạp bài Workbook | Workbook due; 19:00 progress table (TA-4) |
| Saturday | Bổ sung bài còn thiếu (hạn tối thứ 7) | 17:00 deadline reminder (TA-5); deadline 23:59 **(call)** |
| Sunday | GV tổng kết; nhận bài bổ trợ tuần mới | ≤ 10:00 plan + supplementary (TA-2); grading and returns (TA-6) |
| Monday | – | ≤ 12:00 weekly stats + praise (TA-7); sheets (TA-8) |

**Due dates are relative to the class's sessions (call):** K12 due the Thursday and Workbook due
the Friday after a Monday–Wednesday session; for Thursday–Sunday sessions both are due on the
Saturday deadline of the **following** week. The regulation's old rule ("lớp Chủ nhật giao vào
thứ Bảy") is superseded; per-class overrides exist for anything else (open question F-1).

### 2.3 Stats columns (THỐNG KÊ BÀI TẬP)
Per student per week: **Workbook** (score /10 from grading), **K12** (Điều 16 level from
% correct), **Shadowing** (app score), **Tóm tắt** (score), **Vở ghi** (Đầy đủ / Thiếu /
special remark). The bot writes scores as numbers with a fixed number format so Sheets cannot
turn "9.5" into a date; when reading old cells that are dates, `scoreFromSheetCell()` converts
them back (`2026-05-09` → 9.5, `2026-08-07` → 7.8: day.month → score).

### 2.4 Domain events
`class.changed`, `session.planned`, `session.started`, `session.ended`, `zoom.link.seen`,
`report.received`, `week.plan.approved`, `week.posted`, `assignment.created`,
`submission.recorded`, `score.recorded`, `week.closed`, `stats.posted`, `flag.raised`,
`flag.closed`, `lapse.observed`, `student.joined`, `student.left`.

### 2.5 Pack services
`classes` (CRUD, timetable, session calendar, cycle counter), `weeks` (current week, plan,
assignments, due dates), `students`, `submissions`, `scores` (+ Điều 16 level function),
`sheets` (per-class spreadsheet read/write, §3.7), `people` (staff roles per class, routing
table), `media` (store, hash, PDF → PNG pages from Phase 3).

```ts
k12Level(correct: number, assigned: number): "Rất tốt" | "Hoàn thành" | "Đạt" | "Chưa đạt"
// ≥ 0.90 Rất tốt · ≥ 0.70 Hoàn thành · ≥ 0.50 Đạt · else Chưa đạt   (Điều 16.1)
// extra questions done: ratio uses correct / assigned, capped at 1.0 for the level, actual numbers kept
```
The handling of extra questions is **an interpretation** of "vẫn ghi nhận kết quả thực tế" and
decides who gets "Rất tốt" praise; to be confirmed with BQL (F-12).

---

## 3. Phase 1: the weekly rhythm

Goal: every **scheduled** step of the week happens on time without any homework data yet.

### 3.1 `classes-timetable`
- **Replaces/serves:** Điều 10.1 (timetable per cô Hà), GV.5 base data, Điều 8 cycle count.
- **Settings:** per class `slots[]`, `startDate`, `cycleLength: 26`, `zoomLink?`, `ta`, `gvId`.
- **Actions:** `class.setSlots`, `class.cancelSession(date, reason)`, `class.addBreak(from, to)`,
  `class.setGv`, `class.setTa`, `class.setZoomLink` (BQL/admin; GV for own class's link).
- **Intents (examples):** "B1.7 nghỉ thứ 5 tuần này", "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần
  sau", "lớp B2.2 GV là cô Ngọc Ánh" → always replies with a **confirmation preview** (#A) before
  applying; applying regenerates the scheduler's per-class jobs.
- **Jobs:** daily 00:05 generate the next 14 days of `Session` rows.
- **AI:** fast tier only to parse free-form timetable changes into the action's args (schema),
  rules first.
- **Tests:** cancelled session produces no link watch, no report watch, no reminder; a break
  shifts nothing else; cycle counter skips cancelled sessions.

### 3.2 `staff`
- **Serves:** routing for every other feature; "chuyên môn" per class/level (open, F-3).
- **Data:** roles `gv`, `ta`, `bql`, `chuyen_mon` scoped per class or level; working hours per
  person (default 08:00–21:30); DM reachability (friend status, checked daily).
- **Actions:** `staff.assign`, `staff.setHours`; **job** daily 08:00: list staff who are not
  friends with the account → one line in the digest ("3 GV chưa kết bạn với Linglot").
- **Routing table** (pack service `people.route(topic, classId)`): `homework|grades → ta (or bot)
  → gv`; `teaching|progress → gv → chuyen_mon`; `fees|complaints|policy|other → bql`.

### 3.3 `weekly-plan` (TA-2, Điều 13.1, 15)
- **Mode path:** shadow → confirm (GV approves each week) → stays confirm (Điều 15 requires it).
- **Flow (call):**
  1. **Thursday 20:00**: DM to the GV: "Tuần sau lớp B2.2 có bài bổ trợ không? Gửi file/ảnh/nội
     dung cho Linglot, hoặc trả lời 'không có'." Reminder Friday 20:00.
  2. **Saturday 18:00**: the bot drafts the week's plan from the class's plan template (KẾ HOẠCH
     format: header line with the session time, then Thứ 2…CN tasks with due dates from §2.2) and
     attaches the GV's supplementary material; sends one approval (#A) to the GV.
  3. GV replies "ok", or corrections in free text (fast tier applies them to the draft; shown
     again).
  4. Approved → posted to the main group at **Sunday 08:00** (call; deadline 10:00).
     Not approved by **Sunday 09:00** → reminder to GV; **09:30** → BQL asked "đăng bản kế hoạch
     (không kèm bài bổ trợ) hay chờ?"; **10:00** with nothing approved → nothing posted, lapse
     fact recorded for the GV under Điều 19 b (rule 7, no amount), alert.
  5. A plan without supplementary may be posted on BQL's approval; supplementary content is
     never posted without the GV's.
- **Writes:** `Week`, `Assignment` rows (k12, workbook, shadowing, summary, notebook, supplementary
  with due dates); KẾ HOẠCH sheet block (§3.7).
- **Templates:** `plan.post`, `plan.ask-supplementary`, `plan.approval`, `plan.reminder`,
  `plan.bql-decision`.
- **Tests:** simulated week where the GV answers at 09:40 → BQL path; GV sends 3 photos as
  supplementary → posted in order with the plan text; no approval → nothing posted.

### 3.4 `reminders` (TA-5 MG part, GV-5)
- **Saturday 17:00** (call): one main-group message per class with the deadline tonight and
  what the week required (from `Week`); PG nudges join in Phase 2 when submission data exists.
- **New-class schedule reminders (GV-5):** for classes younger than 4 weeks: day before 20:00 and
  1 h before each session, post the time in the main group; stops after week 4 automatically.
- **Templates:** `reminder.deadline`, `reminder.session-tomorrow`, `reminder.session-soon`.

### 3.5 `teacher-watch` (GV-1, GV-3, GV-4, GV-7 parsing)
- **Zoom link (GV-1):** observer on main groups: a message from **any staff member** of the class
  containing a Zoom URL on a session day → `zoom.link.seen` with the time. Job at **T−15**: no
  link yet → DM to the GV. At **T−5**: still none → alert BQL; posting a fixed link instead is a
  per-class setting `postFixedLinkAtT5`, **off** until F-8 is answered; when on, the bot posts it
  and records the fact with `coveredByBot`.
- **Report (GV-3):** observer recognises a lesson report (rules: "BÁO CÁO BUỔI HỌC" heading or the
  five numbered sections of the GV CHÍNH format; fast-tier classification when unsure). At
  **end + 2 h** without a report: DM to the GV with the report template pre-filled (class,
  session number, date, attendance from Zoom if known later). At **end + 3 h**: lapse observed.
- **Report parsing (GV-7):** extract `sĩ số`, absentees, content, homework, recording URL,
  passcode, next lesson, ⭐ ratings → `Session` + `Score` remarks. Lines it cannot parse → one
  question to the GV.
- **Sheets for GV-7 are Watch, not Do:** Quy trình GV step 7 has the GV write the GV CHÍNH block
  and the attendance. The bot checks by the next morning that the block exists and the session's
  attendance **column** (one column per session date in DANH SÁCH) is filled; if not, it offers the
  GV "Linglot điền giúp từ báo cáo trên Zalo?" and writes only on "ok", into the existing column.
  It never appends a duplicate block or column.
- **Workbook (GV-4):** report without workbook pages attached or named → one DM to the GV.
  The workbook becomes an `Assignment` (due per §2.2).
- **Tests:** report arriving at +2 h 59 min → no lapse; report without recording link → GV asked;
  NFD text in the report heading still recognised.

### 3.6 `meetings` (Điều 5, MT-1…3)
- BQL in the control room: "triệu tập họp thứ 3" → notice in "GV LINGLOT ONLINE"; reminders
  20:30 and 21:20; excuse DMs ("xin phép vắng/muộn") acknowledged and listed to BQL at 21:25;
  after the meeting BQL posts or answers who attended → lapse facts (Điều 22: vắng 50k / muộn
  20k / vắng không lý do 200k are BQL's decision, §6.2).
- **Templates:** `meeting.notice`, `meeting.reminder`, `meeting.excuse-ack`, `meeting.excuses`.

### 3.7 Sheets service (pack, used from Phase 1)
- Google service account (key `GOOGLE_SA_JSON` in secrets); each class sheet shared with it
  (Editor). One spreadsheet per class, stored once as `Class.sheetId`. (Phase 0's
  `group-registry.sheets` setting is migrated into `Class.sheetId` when `classes-timetable`
  ships, and the registry then reads it from the classes service.)
- **Write discipline:** the bot writes only blocks it created or recognises (by the block header,
  e.g. "KẾ HOẠCH TUẦN 12 LỚP B2.2 (…)"), never reorders, never deletes; appends below the last
  block. Before writing, it reads the block; if a person changed a cell the bot wrote before, it
  keeps the person's value and lists the difference in the digest.
- Numbers written with `userEnteredFormat.numberFormat = NUMBER "0.0#"` so no score becomes a date.
- Rate: Sheets API quotas are far above need; writes are batched per class per run; failures
  queue and retry (base §6.8).

### 3.8 Phase 1 digest additions
Morning digest gains: today's sessions per class with GV; plans awaiting approval; yesterday's
late links/reports (facts only).

---

## 4. Phase 2: homework tracking, stats and conversations

The bot joins every student private group before this phase (Tri: "the account will be added to
every student's private group").

### 4.1 `submissions` (TA-6a)
- **Observer** on private groups (and main groups if students post there): any photo, PDF or file
  from a member with role `hs`/`ph` (or unknown, treated as the student's side) during an open
  week → `Submission`.
- **Classification (cheap first):** (1) screenshot layout fingerprints: TAK12 result screen and
  the shadowing app's score screen (perceptual hash + text rules after OCR); (2) the nearest open
  assignment by due date and kind order (workbook photos on/after the session, notebook photos
  when "vở" is mentioned); (3) vision tier with the open assignments as options only when (1)–(2)
  disagree or confidence < 0.7.
- **Acknowledgement:** 👍 reaction on the student's message (no text) **(call)**; one short text
  only when something is missing a page or unreadable ("Cô chưa đọc được ảnh số 2, em chụp lại
  giúp cô nhé").
- **Late:** after the Saturday deadline → `late: true`; still graded (call; F-2).
- **Tests:** 5 photos in 2 minutes → one submission with 5 pages; a TAK12 screenshot → K12 score
  captured (§4.2) not a workbook submission; parent sends on behalf of the child → attributed to
  the student.

> **As built (Phase 2, 20/12/2026):** rules first: a caption names the kind ("K12 ạ", "workbook", "vở ghi"), a
> file name marks a phone screenshot; the vision tier sees a burst only when the rules leave more than one open
> assignment. Photos sent within `burstMinutes` (2) are one submission, 👍 on its first message. A private group nobody
> confirmed is tracked silently (no reaction, no text, M23); work posted in the main group counts for the sender's child
> when the sender is in exactly one confirmed private group of the class. Late after the Saturday deadline; from Sunday
> 21:00 it counts in the next week. GV/TA tools: `submission.mark` (received by hand, or on time), `submission.extend`,
> `homework.missing`; the bot never marks work on time itself. See `docs/features/submissions.md`.

### 4.2 `scores-capture`
- **K12:** from TAK12 result screenshots (vision tier → `{correct, assigned}` with schema) or a
  TAK12 export if one exists (open, parent Q7). Level by `k12Level`.
- **Shadowing / Tóm tắt:** the app's score from screenshots; else the GV/TA types "B2.2 shadowing:
  Minh 95, An 80" in the control room or DM → parsed (fast tier, schema) with a confirmation.
- **Vở ghi:** the bot proposes "Đầy đủ" when pages cover the week's content (vision); special
  remarks (Rất tốt / Cẩu thả / Ghi chép sơ sài / Thiếu nội dung) only as **proposals** to the GV
  in the Monday approval (Điều 16.3 asks remarks only for special cases).

> **As built (Phase 2):** the vision tier reads at most `visionPages` (2) screenshots per submission, once each (a
> restart does not read again); an unreadable one goes to the GV in the Monday draft. The notebook "Đầy đủ" proposal comes
> from a received notebook submission, not from vision; other remarks are never proposed. Typed scores (`scores.enter`,
> "Shadowing B2.2: Minh 95, An 80") are matched to the roster and read back; an unknown name is asked, never guessed.
> Families see a score only once that week's stats were posted. See `docs/features/scores-capture.md`.

### 4.3 `nudges` (TA-3)
- Tuesday and Thursday 19:00 **(call)**: per student with open assignments due within 3 days and
  nothing received → one PG message naming exactly what is missing. Never twice in 48 h per topic;
  none in quiet hours; none to students marked `paused` (sick, travelling — a control-room
  command).
- Saturday 17:00 adds the PG nudge for those still missing work (with §3.4).

> **As built (Phase 2):** rounds Tuesday and Thursday 19:00–21:00 and Saturday 17:00–20:00 (setting `rounds`), each a
> ledger step per class and week; `withinDays` 3, `repeatHours` 48. A family's absence or excuse (`family.notice`) pauses
> the child's nudges for 48 hours; staff pause with `student.pause`. A student with photos not yet placed is not nudged.
> `homework.remindClass` (GV/TA own class, CM, BQL) is read back, posts once per class per day without names in the main
> group and nudges each missing student privately. `homework.remindStudent` runs only typed (the core cannot yet take the
> class from the thread for the AI). See `docs/features/nudges.md`.

### 4.4 `friday-progress` (TA-4)
- Friday 19:00: main-group table per class: name + ✅ / ❌ per assignment, **no scores**
  (call: scores are only in the Monday stats). Only assignments **due by this Saturday** and only
  kinds the bot can actually see (submissions it received; K12/shadowing only once their data
  source exists, F-7) appear; everything else is left out rather than marked ❌. Students with
  everything done are listed first. The same filter applies to nudges (§4.3) and the Saturday
  reminder, which cites only the posted, approved plan.
- Mode path shadow → confirm (GV) → auto.

> **As built (Phase 2):** `maxMode: "confirm"` until F-13 and four clean weeks; the GV approves by direct message (#A,
> "ok"). Columns are only kinds Vinh sees; "–" for a paused or extended student, "?" for photos not yet placed. A table a
> class staff member posted in the main group from 12:00 Friday is the step done by person. A class without exactly one
> main group gets one alert and no post. See `docs/features/friday-progress.md`.

### 4.5 `weekly-stats` (TA-7, TA-8, Điều 14.4, 16)
- **Sunday 21:00** close the week (`week.closed`): any submission after this is next week's late work.
- **Monday 08:00** draft: the THỐNG KÊ table (§2.3), Điều 16 levels, praise lines for "Rất tốt",
  reminders for "Chưa đạt"/missing, proposed notebook remarks. Sent to the GV (#A). Approved →
  posted to the main group; **11:00** reminder; **11:45** BQL decides; **12:00** never posted
  without approval (lapse fact for the GV under Điều 19 b, rule 7; see also F-13).
- **Praise (Điều 16.1):** for each "Rất tốt": PG message to student and parent, e.g. "Em đã hoàn
  thành rất tốt, đúng đủ 20/20 câu." (template `stats.praise`, numbers from data).
- **Sheets:** THỐNG KÊ block for the week; DANH SÁCH unchanged.
- **Feeds** GV's pre-class brief (GV-2, §4.8).

> **As built (Phase 2):** `maxMode: "confirm"`. A correction ("sửa K12 của An thành Hoàn thành", `stats.correct`)
> makes a new round (three corrections at most) and the old round's approval counts for nothing. From 12:00 nothing is
> posted, an approval arriving later included; a GV who was asked gets the Điều 19 b fact. Praise goes to each K12 "Rất
> tốt" student's confirmed private group with numbers from data; the THỐNG KÊ block is written with scores as numbers.
> A staff member's own stats table in the main group stops the bot's and alerts BQL. `stats.status` tells who approved
> and what waits. See `docs/features/weekly-stats.md`. The Phase 2 month simulation (`simulate --phase 2`) has a GV who
> never approves: no post, BQL asked each Monday at 11:45, one fact a week.

### 4.6 `escalation-routing` and `qa` (TA-x3, Điều 12.4)
- **Relevance:** in PG/MG, the bot answers when addressed (base §6.3). An unaddressed parent
  question is left to staff and handled by `parent-response-watch` after 2 h (§4.7); one rule,
  one time limit.
- **Answerable from data:** schedule, this week's plan, what is missing, how to submit, where the
  book files are, deadlines, the center's contact. Everything else → holding reply + `ctx.ask` to
  the routed person (§3.2) with the full context; relay; "ghi nhớ" → knowledge note (Phase 4).
- **AI:** fast tier to classify intent among allowed actions + "other"; writer tier for the reply
  in the right register (Cô/em to students, anh/chị … ạ to parents).
- **Hard limits:** never states fees, never comments on a child's ability, never discusses another
  student, never promises an outcome.

> **As built (Phase 2):** two features, `handoff` (family notices, routed questions, relays, the watch of §4.7) and
> `family-qa` (the family read tools), on a family layer in the core (vinh-scenarios §11). Changed from above: in a
> confirmed private group an untagged question is answered after `qa.pgAnswerAfterMinutes` (10) unless staff answered
> first; main groups keep "only when addressed", and a question about one child asked there is answered in the family's
> private group. Nothing reaches families while `pipeline.familyReplies` is off. Replies are composed by the writer tier
> from the tool's facts and checked: any number, date, name or link not in the facts drops the reply to the template.
> Fees, policy, complaints and heated words never reach the AI: an alert, and one holding line in a private or 1-1 group
> (for a complaint only when the account spoke there in the last 30 minutes); silence in the main group. `family.notice`
> records an absence, excuse, extension request, dispute or question, tells the TA and GV, and hands the last three to a
> person with an `#H` code; the person's answer is relayed word for word (`family.relay` for a staff member's own words).
> See `docs/features/handoff.md` and `docs/features/family-qa.md`.

### 4.7 `parent-response-watch` (GV-x4, Điều 3.3, 9.3)
- A parent message in a PG/MG unanswered by staff for 2 h within working hours → if `qa` can
  answer, it does; else holding reply + ping to GV (and TA if human). Daily count per GV in the
  digest (facts, not judgements).

> **As built (Phase 2):** part of `handoff`: a family question nobody answered for `watchAfterMinutes` (120) of working
> time goes to the TA and GV with a code and a holding line in the private group (none in the main group); another 120
> working minutes without an answer and the management is asked once. Vinh's own reply counts as an answer, a reply to a
> family notice included, so a message is never handed off twice (found by the Phase 2 month simulation). The morning
> message counts unanswered questions per GV.

### 4.8 `pre-class-brief` (GV-2)
- T−30 before each session, DM to the GV: last week's stats summary, who to praise, who is missing
  work, students whose homework results are far above their test/in-class level (question, not
  accusation), new students in their first 2 weeks.

> **As built (Phase 2):** part of `class-insight`, with the staff read tools `progress.overview` ("behind" below
> `progress.behindBelow` 70 % handed in, or no weekly plan, with the reasons from other features' facts), `class.week`,
> `week.summary`, `brief.show` and `staff.remind` (BQL, read back). The brief goes `brief.minutesBefore` (30) before each
> planned session, never for a cancelled one, and is skipped (named in the morning message) if the machine was off. The
> morning message lists yesterday's late work with the reason the family gave, only a notice said before the work came.
> See `docs/features/class-insight.md`.

---

## 5. Phase 3: grading

### 5.1 `grading` (TA-6b, grading criteria)
- **Answer keys:** per workbook page/exercise, extracted once from a photo of the teacher's book
  page (or typed by the GV), shown to the GV as a structured list for approval (#A), then reused
  for every student in every class on that book. Keys are stored by **book + page + exercise**, so
  a key approved once serves all classes on that book.
- **Per submission (Sunday from 08:00 (call), or as they arrive after the deadline):**
  1. Page images normalised (sharp: rotate, deskew, resize ≤ 2000 px). PDFs rendered to pages.
  2. Vision tier extracts `[{exercise, item, answer, confidence, box}]`.
  3. **Scoring in code**: 10 ÷ number of items in the graded exercises, exact or allowed-variant
     match, case/space-insensitive, strict spelling unless the key allows variants; unreadable =
     "unsure", never "wrong"; total rounded to 0.25 (sample "8,5").
  4. Comment by the writer tier, "Cô/em", specific and short, one next step; for a student whose
     submission was perfect: praise only.
  5. Annotation (sharp + SVG overlay, red `#E00000`): ✓ beside correct, the correct answer beside
     wrong, score top-right, comment at the bottom (or overlaid in free space).
- **Review (call, since the bot replaces the TA):** **until the quality gate below passes, the GV
  reviews every graded submission** (parent design decision 4, §6.9), presented as one batch per
  class with unsure items first. "ok" approves the batch; "bài 5 câu 3 đúng" fixes and redraws.
  After the gate: unsure items plus one random fully-graded submission per class per week. Returns go out as each
  batch is approved, 13:00–21:30, the rest Monday 07:00 (base §6.4 Sunday budget).
- **Accuracy loop:** the GV's rotation student (Điều 7.4, §6.4) is graded by the GV; the bot grades
  the same submission silently; disagreements feed the eval set. Gate to reduce review to
  "unsure only": item agreement ≥ 97 % and score within ±0.25 on ≥ 95 % over 4 weeks.
- **Cost (estimate):** ~300–600 pages/week × one vision call each + one writer call per
  submission; measured by the ledger; daily cap applies but grading is `essential` on Sundays.
- **Tests:** eval set from real graded photos (kept outside the repo, names blurred); scoring unit
  tests; annotation golden images; a PDF with 3 pages.

---

## 6. Phase 4: oversight

### 6.1 `risk-flags` (Điều 3.2, 7.1, 11.5, 12.2)
- **Weak, absent, not submitting, slow progress (Điều 12.2):** reported **immediately** (as soon
  as the condition is met: second missed session of the last four, second week without work, a
  falling 3-week trend) to the GV **and** BQL, as the article requires.
- **Not doing homework or using AI (Điều 11.5):** first the student is reminded (the bot sends a
  neutral reminder in the PG, or the GV does and tells the bot "đã nhắc"); if nothing changes the
  next week, reported to the GV and BQL. "Possible AI use" signals (homework ≥ 2 levels above
  in-class ⭐ and test results; answers identical to another student's or to a generated answer)
  are raised to the GV as a question first; the reminder to the student never mentions AI.
- Flags are never visible to students or parents.

### 6.2 `lapses-ledger` (Chương VI)
Facts observed by other features (`lapse.observed`), each with its article and evidence, listed
weekly to BQL for confirm/dismiss. Rules engine reads `lapses.yaml` (fixed amounts and
escalating counts both modelled; BQL picks per rule, parent Q11). A bot reminder is **not** a
disciplinary "nhắc nhở" unless BQL says so (pending answer). Delays caused by the bot never count.

### 6.3 `test-cycles` (GV-6, Điều 8)
Session counter per cycle (26): at session 11 and 24 the GV is told the midterm/final is due in
two sessions; after the test session, tracks scores and per-student comments; one line per
completed **cycle** for BQL for the 150k support (Điều 8.3, 18: per cycle of 26 sessions).

### 6.4 `gv-rotation` (Điều 7.4)
Each Monday picks the next student in rotation per class (never the same twice before all have
had a turn, new students first in their first 2 weeks); tells the GV; that student's work is
routed to the GV for grading; records completion by Sunday (lapse fact if not).

### 6.5 `new-student-watch` (Điều 7.5, 12.3)
For 14 days after a student joins: a short daily line to the GV (submitted? replied? attended?).

### 6.6 `knowledge-notes`
Answers saved with "ghi nhớ" after BQL confirmation; used by `qa` before escalating; listed and
editable on the admin page.

### 6.7 `monthly-report` (Điều 17, 18)
For BQL: per GV: sessions held, late links/reports (confirmed lapses), test cycles completed,
students meeting the output standard (definition pending, F-4), rotation completion.

---

## 7. Phase 5: extras

| Feature | What | Notes |
|---|---|---|
| `onboarding` (TA-1, Điều 10.2) | new class / student: welcome PH + HS, book files, homework and submission guides; TAK12 account checklist item for staff | material packs per level stored in Drive; first run per class approved by BQL |
| `homework-drafting` (TA-x1) | drafts supplementary exercises + answer key from the week's unit for the GV to edit | always through `weekly-plan` approval |
| `voice-notes` | GV voice messages → text (report drafts, instructions) | speech-to-text provider via the gateway |
| `zoom-check` | recording length ≥ 1h45 via Zoom API | needs the center's Zoom account access |
| `zoom-attendance` | sĩ số in GV LINGLOT ONLINE: absent students a few minutes after start, then "<tên> vào rồi ạ" | reads the output of the separate `zoom-class-auto` bot, no shared code; design and handoff contract in [2026-12-18-zoom-attendance-integration.md](../design/2026-12-18-zoom-attendance-integration.md); can come before Phase 5, since it needs no Phase 1–4 feature |

---

## 8. Build order and phase plans

Each phase gets its own detailed plan (like the Phase 0 plan) when it starts; the order inside a
phase follows dependencies.

| Phase | Order | Depends on | Exit criteria |
|---|---|---|---|
| 1 Rhythm | sheets service → classes-timetable → staff → teacher-watch → weekly-plan → reminders → meetings → digest additions | Phase 0; class sheet links; GV per class | one shadow week matching what staff actually did; weekly-plan in `confirm` |
| 2 Tracking | submissions → scores-capture → nudges → friday-progress → weekly-stats → escalation-routing + qa → parent-response-watch → pre-class-brief | bot in all private groups; K12 data source (Q7) | submission list matches staff's for two weeks ≥ 98 %; stats posted in `confirm` |
| 3 Grading | media + PDF → answer keys → extraction → scoring → comments → annotation → review → returns → accuracy loop | eval set of graded photos | §5.1 gate reached on two levels of classes |
| 4 Oversight | risk-flags → gv-rotation → new-student-watch → test-cycles → lapses-ledger → knowledge-notes → monthly-report | Phases 1–3 data | BQL uses the weekly lapse list for a month |
| 5 Extras | per feature | – | per feature |

**Rough size (call):** Phase 0 ≈ the largest; Phase 1 ≈ 60 % of Phase 0; Phase 2 ≈ Phase 1;
Phase 3 ≈ 70 % of Phase 1 plus eval work; Phase 4 ≈ 50 % of Phase 1.

---

## 9. AI use and cost by feature

| Feature | Tier | When | Volume (all classes, per week, estimate) |
|---|---|---|---|
| control-room, classes-timetable, staff | fast | free-form commands only (rules first) | < 50 calls |
| teacher-watch | fast | report classification when rules unsure; report parsing | ~40 |
| weekly-plan | fast + writer | applying GV corrections; plan text | ~30 |
| submissions | vision | only ambiguous media | ~100–200 |
| scores-capture | vision | screenshots | ~200–400 |
| weekly-stats | writer | comments, praise lines | ~15 drafts + ~100 praise |
| qa / escalation | fast + writer | addressed questions | ~100–300 |
| grading | vision + writer | every page; every submission | ~300–600 + ~200 |
| risk-flags | – (rules) | – | 0 |

All through the gateway's ledger and caps (base §6.6); grading and Sunday/Monday deadline
work are `essential`, everything else pauses at the cap.

---

## 10. Testing beyond Phase 0

- **Every feature:** unit tests for its rules, feature tests with the test bot, a simulated week
  with the feature in each mode (shadow / confirm / auto).
- **Phase simulation:** a 4-week simulation with 3 classes (Mon, Thu, Sun sessions) including a GV
  who is late, a GV who never approves, a cancelled session, a student who joins mid-cycle, a bot
  restart Saturday 16:59, a power cut Sunday 09:58.
- **AI evals:** intent sets per feature; screenshot OCR set; grading eval set (§5.1); thresholds
  block moving a feature to `auto`.
- **Sheets:** a sandbox copy of a class spreadsheet; tests assert no cell outside the bot's blocks
  changes and no score is stored as a date.

---

## 11. Open business questions (features)

| ID | Question | Needed for | Default until answered |
|---|---|---|---|
| F-1 | Due dates for classes whose session is Thursday–Sunday | Phase 1 weekly-plan | §2.2 rule |
| F-2 | Is work submitted after the Saturday deadline still graded and counted? | Phase 2 | graded, marked late, counted |
| F-3 | Who is "chuyên môn" for each level | Phase 1 routing | BQL |
| F-4 | Definition of "đạt đầu ra" for KPI (Điều 17) | Phase 4 | not computed |
| F-5 | Does the bot sign messages as "Trợ lý Linglot" or write as "cô"? (parent Q9) | Phase 1 templates | "cô" in grading comments; neutral "Linglot" elsewhere |
| F-6 | Parents' consent notice (parent Q10) | before Phase 2 (private groups) | a short notice sent in each PG when the bot joins, approved by BQL |
| F-7 | TAK12 data: screenshots only, or an export from the teacher account? (parent Q7) | Phase 2 | screenshots |
| F-8 | Fixed Zoom link per class? (parent Q13) | Phase 1 teacher-watch | alert BQL instead of posting |
| F-9 | AI monthly budget ceiling (parent Q14) | Phase 2–3 | US$30/month cap, alert at 80 % |
| F-10 | 1-1 classes: same process or lighter? (parent Q15) | Phase 1 | same rhythm, no main-group stats |
| F-11 | With the bot as TA, who drafts supplementary homework (Điều 11.1, 15.1 make it the TA's job), and is the GV's extra approval load (weekly plan, grading batches, Monday stats) acceptable? | Phase 1 | GV supplies or writes it; bot handles the workflow |
| F-12 | K12: when a student does extra questions, is the level from correct ÷ assigned (capped) as in §2.5? | Phase 2 | as in §2.5 |
| F-13 | Monday stats need no GV approval in Điều 14.4; keep GV approval while the bot learns, or post directly? | Phase 2 | GV approval until 4 clean weeks, then `auto` |
