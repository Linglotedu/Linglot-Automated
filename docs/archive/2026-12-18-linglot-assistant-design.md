# Linglot Assistant: project description and architecture

| | |
|---|---|
| Status | Draft v0.2 (after an independent builder check), for review by Tri (builder) and cô Thu Hà (BQL) |
| Date | 18/12/2026 |
| Source rules | [`docs/reference/quy-che-chuyen-mon-linglot.md`](../reference/quy-che-chuyen-mon-linglot.md) |
| Prototype | `zalo-bot/` (zca-js sign-in, AI gateway with fallback, reply pacing, 13 offline checks) |
| Platform | [Base platform design](2026-12-18-base-platform-design.md). Where the two differ on platform matters (settings and where they live, shadow drafts, code layout, install, update, deployment), the base design wins. |

---

## 1. What this is

Linglot is an online English center. Every class has a main teacher (GV) and a teaching
assistant (TA), runs on Zoom, and lives on Zalo: one main group per class, and one private
group per student. The center's work is written down in detail (Quy trình TA, Quy trình GV,
Quy chế chuyên môn): who posts what, in which group, by which deadline, how homework is
graded and reported, and what counts as a lapse.

**Linglot Assistant** is a bot that operates the dedicated "Linglot" Zalo account. It does
the routine work in those processes itself, reminds and checks on the people who do the
rest, and asks a person in charge whenever a decision needs judgement. Cô Thu Hà runs the
center through it; Tri builds and maintains it.

In one line: **the bot keeps the weekly rhythm of every class running, on time, without
cô Hà having to chase anyone, and every action it takes can be traced and undone.**

### 1.1 Who uses it

| Role | Who | What they get from the bot | How they talk to it |
|---|---|---|---|
| BQL | cô Thu Hà | A daily digest; approvals; answers ("lớp nào chưa nộp thống kê?"); instructions ("tuần này B1.7 nghỉ thứ 5") | Control room group or DM, plain Vietnamese |
| Admin | Tri | Health, logs, config, rollouts, everything BQL has | Control room, logs, config files |
| GV | Main teachers | Pre-class brief, reminders before deadlines, report template, approval requests, test-cycle tracking | DM and the teacher group |
| TA | Assistants | Submission tracker, draft statistics, grading drafts to review, reminders | DM and the teacher group |
| HS | Students | Reminders, what is still missing, graded work back, answers to routine questions | Class main group, their private group |
| PH | Parents | Praise messages, answers to routine questions, a quick acknowledgement when staff are slow | Class main group, their child's private group |

### 1.2 What the account looks like today (checked 18/12/2026, read-only)

- Signs in with the saved session in under a second as **"Linglot"**. 2 friends, 21 groups.
- **15 class main groups**: B1.1, B1.5, B1.6, B1.7, B1.8, B1.9, B1.10, B2.2, B2.7, B2.9,
  B2.10, B2.11, C1.2, IE8, IE9 (20 to 44 members each; names mostly `<Lớp> NHÓM CHÍNH`).
- **Staff groups**: "GV LINGLOT ONLINE" (24 members, teachers), "XÂY ZALO LÀM VIỆC" (4 members).
- **1-1 groups**: "GV Ngọc Ánh 1-1", "IELTS- NGỌC ÁNH 1-1", "GV- MẠNH CƯỜNG 1-1",
  "IELTS- MANH CƯỜNG 1-1". These are one-to-one classes, possibly without a TA.
- **No per-student private groups.** Quy chế Điều 2 puts grading returns, praise and
  shadowing comments in those groups, so the bot must be added to them (see Q4).
- The account is a plain member in every group, not an admin.

Group names are not fully consistent ("IE9- NHÓM CHÍNH- Linglot", "IE8- NHÓM CHÍNH"), so the
bot matches group names against the student sheet with fuzzy matching and a confidence, and
asks staff to confirm unsure matches (see the base design §6.3).

---

## 2. Goals, non-goals, anti-goals

### Goals
1. Every scheduled step in the TA and GV processes happens on time, or a named person is
   told before the deadline passes, never after.
2. Repetitive work moves to the bot: reminders, statistics, praise messages, sheet updates,
   onboarding packs, pre-class briefs, deadline tracking.
3. Grading takes a fraction of the TA's time. The bot drafts the grade on the photo, a
   person confirms, and the bot returns it.
4. Cô Hà has one place to see what happened and what needs her, in Vietnamese, without
   opening a spreadsheet.
5. Anything that needs judgement goes to a person, with enough context to answer in one reply.
6. Every message the bot sends and every decision it makes is logged with why it was made.

### Non-goals (for v1)
- Teaching, or replacing the GV's judgement on a student.
- Creating TAK12 accounts (Điều 10.3) or other work inside third-party apps the bot cannot reach.
- Checking Zoom recordings through the Zoom API (possible later; see §11).
- Deciding penalties. The bot records what it observed; BQL decides (§5.7).
- Writing supplementary homework on its own. v1 handles the approval workflow; AI drafting
  comes later and always goes through Điều 15's two-step check.

### Anti-goals (failures even if everything "works")
- **Spam.** Fifty reminders on a Saturday evening, or the bot replying to every chatty
  message in a 44-member group.
- **A wrong post in a main group.** A wrong answer key in the main group costs the GV and TA
  10% of their salary (Điều 15.4). Nothing goes to a main group without the right approval.
- **Made-up facts.** A schedule, score, deadline or name the bot did not get from data.
- **Silent failure.** A deadline missed because the bot was down and nobody knew.
- **Flooding cô Hà.** If she gets 40 pings a day, the bot has failed her even if each is correct.
- **Children's data used to train someone's model** (§9.4).
- **Sounding like a machine** to parents. Messages read like a careful, warm TA wrote them.

---

## 3. How it is built (approach)

| | Approach | Verdict |
|---|---|---|
| A | Extend the prototype: the AI answers everything, plus a few scheduled jobs | Rejected. The logic depends on the AI behaving, and tests can only check the plumbing. |
| **B + bounded C** | **Task core in code; AI interprets and writes; a bounded "free" mode for questions; escalation to people** | **Chosen (Tri, 18/12).** |
| C | Autonomous agent with tools that decides everything | Rejected as the core. Too hard to test, too easy to act wrongly in a customer group. |

**What "B with some flexibility from C" means here:**

- Anything that **changes something** (sends to a group, writes to a sheet, records a grade,
  marks a submission) runs through a typed, tested **action** with a permission check. The AI
  can propose an action. It never improvises one.
- The AI is free to **understand** (any phrasing, Vietnamese or English, images, PDFs),
  **answer** questions from the knowledge it is given, **combine** several actions for one
  request, and **write** messages.
- When the request is unclear, absurd, out of scope or not allowed for that person, the bot
  **asks a person in charge** by DM and relays the answer (§6.6).

---

## 4. Principles

1. **Deterministic core, AI at the edges.** Deadlines, thresholds (Điều 16), scores,
   schedules and permissions are code and config. The AI turns messy input into structured
   data and structured data into friendly text. Its output is validated before use.
2. **Every action is a command.** `{action, args, requestedBy, reason, idempotencyKey}` →
   permission check → autonomy check → execute → audit log. No other path sends anything.
3. **Autonomy is per feature and changeable at runtime**: `off` → `shadow` (draft goes to
   the control room only) → `confirm` (a person approves each run) → `auto`. Every feature
   starts in `shadow` in production, except a feature that writes only to the management
   (`managementOnly`, as built 2026-12-19), which starts in `auto`.
4. **Persist everything that must survive a restart**: schedules, workflows, pending
   escalations, the outbox, counters. A restart never loses or repeats a message.
5. **Quiet by default.** In groups the bot speaks only when addressed or when a process step
   calls for it. It batches what it tells staff into digests.
6. **One source of truth per fact** (§7.1). The bot never keeps two copies that can disagree
   without saying which wins.
7. **Rules trace back to the source.** Each rule in config cites its article
   (`source: "Điều 14.4"`). If the rule text changes, the bot's behaviour is easy to find.
8. **Cheap first.** Rules and pattern matching before AI; a small model before a large one;
   each answer key extracted once and reused for every student (§6.9).

---

## 5. Every process step, mapped to the bot

Legend for **Mode**: **Auto** the bot does it alone · **Approve** the bot prepares, a named
person approves, the bot executes · **Watch** a person does it, the bot checks and nudges
before the deadline · **Assist** the bot helps a person do it faster · **Human** out of scope.

Times are Asia/Ho_Chi_Minh. "MG" = class main group, "PG" = student's private group.

### 5.1 Quy trình Trợ giảng

| ID | Step (source) | Mode | What the bot does | Needs |
|---|---|---|---|---|
| TA-1 | Onboard new class / student (TA.1, Điều 10.2) | Approve → Auto | On "lớp mới …" / "thêm HS …" from BQL, or the bot being added to a new group: sends the welcome to PH and HS, then the book files, homework guide and submission guide from the class's material pack. First time per class: cô Hà approves the pack; after that it runs alone. Logs that "new student" started, which triggers GV-x3 and TA-x6. | Material packs per level (files in Drive), welcome templates, roster entry |
| TA-2 | Sunday ≤10:00: supplementary homework + weekly plan to MG (TA.2, Điều 13.1, 15) | Approve | Runs the Điều 15 workflow (§6.5). From Thursday it asks the TA for the draft; sends it to the GV for approval; posts to MG at the class's Sunday slot once approved. Not approved by 09:30 → pings GV and TA; by 10:00 → tells BQL and posts nothing. Never posts an unapproved exercise. | Weekly plan template; TA and GV for the class |
| TA-3 | Nudge students during the week (TA.3, Điều 11.2) | Auto | Tue and Thu evenings: one message per student who is behind, in their PG ("Em còn thiếu bài Unit 5 Workbook nhé"). Nobody is nudged twice in 48 h. Quiet hours respected. | Submission tracking (TA-6a), plan items |
| TA-4 | Friday: interim progress to MG (TA.4, Điều 14.1) | Approve → Auto | Builds the table from the submission tracker and posts it Friday 19:00 (configurable). One table per class, names + done/missing, no scores. | Submission tracking |
| TA-5 | Saturday: final-deadline reminder (TA.5, Điều 14.2) | Auto | One MG message Saturday 17:00 naming the deadline (tonight), plus a PG nudge only for those still missing work. | Submission tracking |
| TA-6a | Track submissions (Điều 11.2) | Auto | Watches PGs (and MG if students post there) for photos, PDFs, TAK12 screenshots, shadowing screenshots. Classifies each as an assignment item for the week, stores the media, marks it received. Ambiguous → asks the student a short question or queues it for the TA. Reacts 👍 so the student knows it was received (no text reply needed). | Bot in PGs (Q4); weekly plan items |
| TA-6b | Sunday: grade and return (TA.6, Điều 14.3, grading criteria) | Assist → Approve | Grading pipeline (§6.9): extracts the answers, scores against the answer key on a 10-point scale split evenly by question, writes the comment in "Cô/em", draws it in red on the photo. The TA reviews in a batch and fixes anything with one reply. The bot returns the graded image to the PG. PDFs are rendered to images automatically. | Answer keys; vision model; TA review |
| TA-7 | Monday ≤12:00: official weekly stats + comments to MG; praise in PG for "Rất tốt" (TA.7, Điều 14.4, 16) | Approve → Auto | Computes Điều 16 levels from TAK12 %, shadowing scores, notebook remarks; posts the table with praise and reminders; sends each "Rất tốt" student a PG message ("Em đã hoàn thành rất tốt, đúng đủ 20/20 câu."). Draft to TA at 08:00; posts as soon as the TA approves. No approval by 11:00 → reminder to TA and GV; by 11:45 → BQL chooses "post as is" or "hold". Silence never counts as approval (§6.5). |  TAK12 + shadowing data (Q7) |
| TA-8 | Update "Theo dõi học tập": sheets Kế hoạch, Thống kê bài tập (TA.8, Điều 11.4) | Auto | Writes the weekly plan and the stats rows after each post. | Google Sheets access (Q8) |
| TA-x1 | Draft supplementary homework with GV (Điều 11.1) | Assist (later) | Phase 5: drafts exercises from the week's unit, with the answer key, for the TA to edit. Always goes through TA-2 approval. | Curriculum, book pages |
| TA-x2 | Report problem students to GV and BQL (Điều 11.5, 12.2) | Auto (report) | Risk flags (§5.5) reported in the GV's and BQL's digests with evidence. | Tracking history |
| TA-x3 | Answer PH/HS within scope; pass on what is not (Điều 12.4) | Auto + escalate | Answers routine questions from data (schedule, homework, deadlines, how to submit). Anything else → holding reply + escalate to TA/GV/BQL by topic. | Knowledge base (§6.8) |
| TA-x4 | Create TAK12 accounts (Điều 10.3) | Human | A checklist item in onboarding: the bot reminds the TA and records when done. | – |
| TA-x5 | Timetable and weekly plan per cô Hà's request (Điều 10.1) | Assist | Keeps each class's timetable in the roster; cô Hà can change it in plain words ("B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau"). The bot confirms the change back before applying it. | Roster |
| TA-x6 | Follow new students closely for the first 2 weeks (Điều 12.3) | Watch | For 14 days after onboarding: the TA gets a short daily line about that student (submitted? read messages?). | Onboarding date |

### 5.2 Quy trình Giáo viên

| ID | Step (source) | Mode | What the bot does | Needs |
|---|---|---|---|---|
| GV-1 | Zoom link at least 5 min before class (GV.1) | Watch (or Auto) | At T−15 checks whether the GV posted a link in the MG today. If not, DMs the GV. At T−5 with still no link: posts the class's fixed link itself if one is on file (Q13), otherwise alerts BQL. Records the time the link appeared. | Timetable; recurring Zoom links |
| GV-2 | Record 1h45; first 5 min review homework stats (GV.2) | Assist | Sends the GV a **pre-class brief** at T−30: last week's stats, who to praise, who is behind, students whose homework score is far from their level (possible AI use). Recording: checked through the report (GV-3). | Stats history |
| GV-3 | Lesson report within 3 h (GV.3, Điều 6.2) | Watch | After class end + 2 h with no report in the MG: DMs the GV a reminder with the report template. At +3 h: records it as late. Recognises a report by template keywords or AI classification. Checks it has a recording link. | Timetable; report template |
| GV-4 | Workbook with the report (GV.4, Điều 13.2) | Watch | When the report arrives, checks that workbook pages are attached or named. Missing → one DM to the GV. | – |
| GV-5 | Schedule reminders for new classes, first ~4 weeks (GV.5) | Auto | For classes younger than 4 weeks: the day before and 1 h before each session, posts the time in the MG. Stops automatically after week 4. | Class start date, timetable |
| GV-6 | Midterm and final every 26 sessions, comments per student (GV.6, Điều 8) | Watch | Counts sessions from reports. At session 11 and 24 tells the GV the test is due in 2 sessions; after the test session, tracks whether scores and per-student comments were sent. Feeds Điều 18 (150k support) into BQL's monthly summary. | Session count |
| GV-7 | Sheets: report → "Giáo viên chính"; attendance → "Danh sách" (GV.7) | Auto | Parses the report post (date, content, recording link, absentees) and writes the rows. Lines it cannot parse → asks the GV once. | Sheets access; report template |
| GV-x1 | Follow progress, flag slow students (Điều 7.1) | Assist | Risk flags (§5.5) in the GV's weekly digest. | – |
| GV-x2 | Weekly: do the TA's work for ≥1 student, rotating (Điều 7.4) | Assist + Watch | Each Monday picks the next student in rotation and tells the GV; tracks that the GV graded them by Sunday (that grading is recorded under the GV). | Rotation state |
| GV-x3 | Follow new students closely, first 2 weeks (Điều 7.5) | Watch | Same as TA-x6, sent to the GV. | – |
| GV-x4 | Reply to parents promptly (Điều 9.3, 3.3) | Watch + Auto | If a PH message in a PG/MG gets no staff reply in 2 h during working hours: the bot answers if it is routine; if not, sends a holding reply ("Cô đã nhận được tin nhắn, cô sẽ phản hồi sớm ạ") and pings the GV/TA. | Response-time tracking |

### 5.3 Meetings (Điều 5)
| ID | Step | Mode | What the bot does |
|---|---|---|---|
| MT-1 | Tuesday 21:30 meeting when called | Auto | When BQL says "triệu tập họp thứ 3", posts the notice in the teacher group, reminds at 20:30 and 21:20. |
| MT-2 | Excuses sent in advance (Điều 5.2) | Auto | Collects "xin phép vắng/muộn" DMs before the meeting, acknowledges them, and lists them for BQL at 21:25. |
| MT-3 | Attendance | Human → Assist | BQL or the host posts who attended, or the bot asks once afterwards. The bot records it for §5.7. |

### 5.4 Grading criteria (bổ sung)
Scale of 10, split evenly by question; comment and score in red, overlaid on the photo
when there is no room; "Cô" and "em"; PDFs opened automatically. Implemented by §6.9.

### 5.5 Student risk flags (Điều 3.2, 7.1, 11.5, 12.2)
Computed weekly per student, each with its evidence:
- **Missing work**: 2 weeks in a row below "Đạt", or no submission.
- **Absent**: 2 or more sessions missed in the last 4 (from attendance).
- **Possible AI use**: homework far above the student's test or in-class level, or answers
  identical to another student's or to a generated answer. Raised as a *question* to the TA
  and GV, never as an accusation, and never shown to the student or parent by the bot. Then
  Điều 11.5 applies: the TA reminds the student (and tells the bot "đã nhắc", which is
  recorded); if the pattern continues the next week, the flag goes to GV and BQL.
- **Slipping**: a falling trend over 3 weeks.
- **New-student watch**: anything above in the first 2 weeks counts double.

Flags go to the GV and TA digest; if a flag stays open after a reminder, to BQL, as
Điều 11.5 and 12.2 require.

### 5.6 Parent and student Q&A
Answered from data only: class schedule, this week's plan, what is missing, how to submit,
where the book files are, deadlines, center contact. Questions about fees, complaints,
changing class, a child's ability, or anything emotional are passed on with a holding reply.

### 5.7 Lapses ledger (Chương VI)
The bot only records **facts it observed**: link posted at 19:27 for a 19:30 class; report
at +3 h 40 min; weekly plan posted at 10:25. Each becomes a *candidate lapse* with the
article it relates to. BQL sees them in a weekly list and confirms or dismisses each one.
The bot **never** tells anyone they are fined. The penalty rules are config, because the
regulation itself leaves points 6–8 of the appendix open (Q11).

Two guards (my call): a delay caused by the bot itself (its queue, an outage, a send limit)
is never recorded against a person; and when the bot steps in for someone (posting the
fixed Zoom link at T−5), the fact that the person was late is still recorded, marked
"covered by bot", for BQL to weigh.

---

## 6. Architecture

### 6.1 Overview

```
                ┌──────────────────────── Zalo (zca-js, one session) ───────────────────────┐
                │  15 main groups · student private groups · teacher group · DMs · control room │
                └───────────────▲──────────────────────────────────────────┬───────────────┘
                                │ outbox (rate-limited)                    │ events
                         ┌──────┴───────┐                          ┌───────▼────────┐
                         │  Zalo adapter │◄────────────────────────┤ normalise, media│
                         └──────▲───────┘                          └───────┬────────┘
                                │                                          │ IncomingEvent
 ┌──────────────┐   commands    │                                  ┌───────▼────────┐
 │  Scheduler    ├──────────────┼──────────────────────────────────►  Pipeline       │
 │ (persistent)  │              │                                  │ archive → who → │
 └──────┬───────┘               │                                  │ relevance →     │
        │                ┌──────┴─────────┐   proposals            │ observers →     │
        │                │ Command bus     ◄─────────────────────── │ intent (AI)     │
        └───────────────►│ permission ·    │                        └───────┬────────┘
                         │ autonomy · audit│                                │
                         └──────┬─────────┘                         ┌───────▼────────┐
                                │ execute                           │ AI gateway      │
            ┌───────────────────┼─────────────────────┐             │ fast · vision · │
            ▼                   ▼                     ▼             │ writer tiers    │
   ┌────────────────┐  ┌────────────────┐   ┌──────────────────┐    └────────────────┘
   │ Feature modules │  │ Workflows       │   │ Integrations      │
   │ (§5 handlers)   │  │ approval ·      │   │ Sheets · Drive ·  │
   │                 │  │ escalation ·    │   │ PDF · image draw  │
   │                 │  │ grading review  │   │                   │
   └────────┬───────┘  └───────┬────────┘   └─────────┬────────┘
            └──────────────────┴──────────┬────────────┘
                                   ┌──────▼──────┐     ┌──────────────┐
                                   │ SQLite (WAL) │     │ Logs (JSONL)  │
                                   │ state, audit │     │ + daily files │
                                   └─────────────┘     └──────────────┘
```

One Node.js process. One Zalo session. One SQLite file. No server or cloud service is
needed to start; the only outbound calls are Zalo, the AI providers and Google APIs.

### 6.2 Code layout

```
src/
  main.ts                 wiring; start-up checks; graceful shutdown
  zalo/                   the ONLY code that imports zca-js
    client.ts             sign-in, session refresh, reconnect, listener
    normalize.ts          zca-js message → IncomingEvent (text, images, files, mentions, quote, reactions)
    outbox.ts             persistent send queue, priorities, idempotency, retries
    rate-limit.ts         global + per-thread limits, quiet hours, jitter
    media.ts              download attachments, store, hash
    fake.ts               in-memory Zalo used by every test and by dry runs
  core/
    pipeline.ts           event → archive → identify → relevance → observers → intent → commands
    directory.ts          people, roles, classes, groups, Zalo IDs (from roster)
    relevance.ts          addressed? observe-only? ignore?
    intent.ts             AI → { action, args, confidence } validated by schema
    commands.ts           command bus: permission → autonomy → execute → audit
    permissions.ts        role × action × scope table
    autonomy.ts           per-feature mode: off | shadow | confirm | auto
    clock.ts              injectable clock (fake clock in tests)
  scheduler/              persistent jobs, per-class cron, catch-up policy
  workflows/              persisted state machines
    approval.ts           generic "X proposes, Y approves before T" (Điều 15 and others)
    escalation.ts         ask-a-human (§6.6)
    grading-review.ts     batch review of drafted grades
  features/               one folder per §5 group; each exports actions, observers, jobs, templates
    onboarding/  weekly-plan/  reminders/  submissions/  grading/  stats/
    teacher-watch/  meetings/  qa/  risk/  lapses/  digest/  admin/
  ai/
    gateway.ts            from the prototype: providers, fallback, plus tiers, schemas, cost ledger
    prompts/              versioned prompt files (vi + en)
    schemas/              zod schemas for every structured AI output
  integrations/
    sheets.ts  drive.ts  pdf.ts  annotate.ts
  storage/
    db.ts  migrations/  repositories/
  ops/
    logger.ts  health.ts  backup.ts  metrics.ts
config/
  classes.yaml            class → groups, GV, TA, timetable, start date, level, zoom link
  people.yaml             (or Sheet) people and roles
  rules.yaml              deadlines, Điều 16 thresholds, reminder times, quiet hours, each with `source:`
  autonomy.yaml           feature → mode
  lapses.yaml             candidate-lapse rules and amounts (BQL decides; Q11)
  templates/vi/*.md       every message the bot sends, with {{variables}}
  templates/en/*.md
test/
  unit/  features/  workflows/  simulation/  evals/  fixtures/
scripts/
  check-connection.ts     read-only live check (sign-in, groups, roles)
  import-roster.ts        roster from Sheet → DB, with a diff preview
docs/
```

> **As built:** the code is an npm-workspace monorepo (`packages/`, `apps/`, `packs/linglot/`,
> base platform design §3). Templates are `packs/linglot/templates/<feature>/vi/<name>.md`, one
> folder per feature; defaults with `_source:` are `packs/linglot/config/defaults.yaml`.

**Language and tools (Tri's call by default, can change):** TypeScript in strict mode, for
type-checked commands and schemas. zca-js (already in use), better-sqlite3, zod, pino,
vitest, googleapis, sharp (already in use), a PDF renderer (pdf.js-based), croner for
schedules. The prototype's gateway and its tests are ported, not rewritten.

### 6.3 The message pipeline

1. **Normalise** the zca-js event into `IncomingEvent { id, threadId, threadType, sender,
   text, mentions, quote, attachments[], reaction?, at }`. Download attachments in the
   background, hash them (duplicates are detected by hash).
2. **Archive** the event (needed for audit, response-time tracking and context).
3. **Identify**: sender → person and role; thread → class and group kind (MG, PG, staff,
   control, 1-1, unknown). Unknown sender in a known group → treated as HS/PH of that class,
   flagged for the roster.
4. **Relevance**:
   - *Addressed*: @mention of the bot, a reply to the bot's message, a message starting with
     "Linglot"/"bot", any DM, anything in the control room. *(As built: "Vinh" or "Linglot" anywhere in the message,
     judged by the AI step; "bot" is no longer an address word. See step 6.)*
   - *Observed silently*: submissions (media in PG), Zoom links, lesson reports, PH questions
     (for response time), meeting excuses.
   - *Ignored*: everything else, which is most group chat.
5. **Observers** run on observed events. They are deterministic first (media type, URL
   pattern, template keywords) and call the AI only when the cheap check is unsure.
6. **Intent** (addressed events only). The fast AI tier gets the message, sender role, thread
   kind, a little recent context and the list of actions this sender may use. It returns
   `{ kind: action | answer | clarify | escalate, action?, args?, confidence, reason }`,
   validated by schema. Low confidence (< 0.7) → clarify once, then escalate.

   > **As built (19/12/2026, `packages/core/src/commands/natural.ts`):** rules first (exact patterns, then the
   > typo-tolerant guess), the fast AI tier only when no rule matched. The account answers for a staff member (setting
   > scope `persona`, default Vinh, self-pronoun "em"); nobody calls it "bot". The AI step gets a message that is
   > *direct* (an @mention or quote of the account, a staff DM), *named* ("Vinh"/"Linglot" anywhere in it, in a
   > management or staff thread; `strict` in a class or family group) or *quiet* (untagged control/test talk); ordinary
   > class-group chat never goes to it, and `pipeline.replyKinds` still keeps class and family groups out in Phase 0.
   > It sees only the message, the role names, the thread kind, the time, the persona's name and the allowed actions
   > (id, description, args JSON schema without the nonce, examples). It answers
   > `{ kind: action | clarify | none | human, addressed, action?, args?, confidence, reason }`; the code decides:
   > a read-only `noConfirm` action runs from 0.85 (`commands.naturalRun`) and is asked about from 0.6
   > (`commands.naturalAsk`); any other action is read back in its exact command form and runs only on the same
   > person's 'đúng', through the bus (approvals, trial mode, permissions unchanged); `verbatim` args must be cut out
   > of the message exactly or the command to type is shown. Named and quiet messages need `addressed: true` (Vinh is
   > also the city); quiet ones only a sure command. `human` (a sincere "is this automated?") gets silence and an
   > alert for the person. For 10 minutes after the person typed on the account in a thread (archive direction
   > `self`), the automated side stays out of it except read-only commands in the control group. No key, budget,
   > breaker, a 10 s timeout (`commands.naturalTimeoutMs`) or an error fall back to the rules. Each resolution is a row
   > of `intent_log` (action, confidence, outcome, correlation id; never text). A new feature's actions are callable by
   > declaring them: set `description`, `readOnly` (read-only only) and `verbatim`, give the nonce a schema default,
   > and optionally an intent `command` for the read-back. Eval set: `apps/bot/test/eval/intent-cases.json`, run by hand.
7. **Command bus** executes proposals (§6.4). Answers go through the writer tier and the
   outbox like any other send.

### 6.4 Commands, permissions and autonomy

Every effect is a command:
```
{ action: "stats.postWeekly", args: { classId: "B1.7", week: "2026-W51" },
  requestedBy: "scheduler" | personId, reason: "Điều 14.4",
  idempotencyKey: "stats.postWeekly:B1.7:2026-W51" }
```
1. **Permission**: may this requester do this action in this scope? (Table in
   `permissions.ts`; e.g. a PH may ask "what is missing" only for their own child; only BQL
   may change a timetable; only the class's GV may approve its homework.) Denied → polite
   refusal or escalation.
   *As built (19/12/2026):* each action's `permission` rules, plus the access table (who × where ×
   reach: read, thread, class, multi, system) in `commands/access.ts`, which decides where a permitted
   action is handled: run, carried out with the details by DM (management in family groups), sent to
   the shared group (staff), refused, or silence. See [Vinh's conduct](../design/2026-12-19-vinh-conduct.md).
2. **Autonomy**: `off` → drop + log. `shadow` → render the result and post it to the
   control room as "would have sent". `confirm` → open an approval (§6.5). `auto` → run.
3. **Idempotency**: the key is stored; a second run with the same key does nothing. This is
   what makes restarts and catch-up runs safe.
4. **Audit**: who, what, why, inputs, result, message IDs sent, AI calls used (§8).

### 6.5 Approval workflow (Điều 15 and anything in `confirm` mode)

A persisted state machine: `drafting → awaiting_approval → approved | changes_requested →
posted | expired`.
- The bot sends the approver one message: the content, the deadline, and how to answer:
  "Trả lời **OK** để duyệt, hoặc gõ nội dung cần sửa." Zalo has no buttons for personal
  accounts, so approval is by reply (quote-reply to the bot's message, or the short code in it).
  A 👍 reaction on that message also counts as OK.
- Edits from the approver are applied (by the AI for free text, validated) and shown again.
- Reminder ladder before the deadline (e.g. T−60, T−30), then escalate to BQL; at the
  deadline: never post without approval; record the fact for §5.7.

### 6.6 Asking a person (escalation)

**When**: low confidence after one clarification; out of scope (fees, complaints, class
changes); not permitted for that sender; an absurd or risky request ("xoá hết bài của lớp",
"gửi điểm của bạn X cho em"); conflicting data; a failed action that matters.

**Who**: a routing table by topic and class: homework/grades → TA then GV; teaching/progress
→ GV; fees, complaints, policy, anything else → BQL (cô Hà). Each person has an order and
"working hours".

**How**:
1. Holding reply to the asker, in their language and register, without promising an outcome
   ("Để cô hỏi lại và trả lời em sớm nhé").
2. DM to the person in charge: who asked, where, the exact message, what the bot thinks it
   means, and the options it sees, with a short code (#E12) so the answer is matched even if
   several are open.
3. The person's reply is relayed (rewritten in the right register if needed, with the gist
   kept) to the original thread, quoting the original question.
4. No answer: reminder after 30 min (working hours), next person after 2 h, BQL at the end
   of the day. The asker is never left without a reply for more than a working day.
5. "**ghi nhớ**" in the reply saves the answer as a knowledge note (§6.8) after BQL confirms,
   so the next similar question is answered directly.

**Prerequisite**: staff must be Zalo friends of the Linglot account, or DMs may land in a
hidden "strangers" folder. Until then, escalation goes to the control room group (Q5).

### 6.7 The control room

A dedicated Zalo group "**Linglot – Điều hành**" with cô Hà, Tri and the bot (possibly the
existing "XÂY ZALO LÀM VIỆC"; Q5). Everything for management lands here, not in DMs:
- **07:30 digest**: today's classes, what the bot will post, approvals waiting, open
  escalations, risk flags, yesterday's lapses observed. One message, short, grouped by class.
- **21:00 summary**: what was posted, what is late, what needs her tomorrow.
- **Approvals and shadow drafts** with their codes.
- **Commands in plain Vietnamese**, for example:
  - "tuần này B1.7 nghỉ thứ 5" → updates the timetable for that week, confirms back.
  - "lớp nào chưa có báo cáo hôm qua?" → answers from data.
  - "tạm dừng nhắc nhở lớp IE8 đến thứ 2" → pauses one feature for one class.
  - "bot đã gửi gì cho lớp B2.9 hôm nay?" → reads the audit log.
  - "bật tự động thống kê thứ 6 cho tất cả lớp" → autonomy change (BQL/admin only).
- **Health alerts**: bot restarted, Zalo disconnected for more than 5 min, AI provider
  failing, a scheduled step skipped.

### 6.8 Knowledge the bot answers from
- **Data**: roster, timetable, weekly plan, submission status, stats (from DB).
- **Rules**: the regulation file (§ reference), summarised into a short FAQ approved by BQL.
- **Knowledge notes**: answers saved from escalations, each with who approved it and when.
- The bot answers only from these. If the answer is not there, it escalates. For general
  English questions from students ("what's the past of 'enjoy'?") it may answer freely in
  the MG/PG when addressed, since that is teaching support, not a fact about the center.

### 6.9 Multimodal pipeline and grading

**Inputs handled**: photos (JPEG/PNG/HEIC/WebP), PDFs (rendered page by page to PNG),
screenshots (TAK12, shadowing app), voice messages (later: speech-to-text for GV notes),
Word files (later). Each attachment is stored once (by hash) with its thread, sender and week.

**Classification** (cheap first): media in a PG during homework week → submission.
Screenshot with a TAK12/shadowing layout → score capture (OCR the score). Otherwise a vision
call with the week's plan items as the options.

**Grading** (TA-6b), per assignment:
1. **Answer key** once per exercise: from a photo of the teacher's book page or typed by the
   TA; the bot extracts it to structured form (`[{q: "3.1", answer: ["credit card"], points}]`),
   the TA/GV confirms it once, then it is reused for every student.
2. **Per submission**: the vision model reads the student's answers into the same structure,
   with a confidence per item and the region (bounding box) where each answer is written.
3. **Scoring is code**: 10 ÷ number of questions per item, exact or allowed-variant match,
   lenient on case and spacing, strict on spelling unless the key allows it. Items the model
   could not read are "unsure", not wrong. Score rounded to 0.25 (sample shows "8,5").
4. **Comment** by the writer tier in "Cô/em" Vietnamese: what was good, what to fix, one
   concrete next step ("<Tên> xem lại bài và note lại từ mới nhé").
5. **Annotation** (sharp/SVG overlay): red ✓ next to right answers, red correction next to
   wrong ones, score top-right, comment at the bottom or in free space, all in red.
6. **Review**: the TA gets a batch ("B1.7: 14 bài, 3 cần xem") with the annotated images.
   Items marked unsure come first. "OK" approves all; "bài 5 câu 3 đúng" fixes one; the score
   is recomputed and redrawn.
7. **Return**: graded image(s) to the student's PG; score recorded; sheet updated.

**Quality gate**: before grading leaves `assist` mode, the pipeline is evaluated on
real graded work (like the three sample photos): item-level agreement with the TA ≥ 97%,
score within ±0.25 on ≥ 95% of submissions, zero misreads of the student's name/class. The
eval set grows from every correction the TA makes.

### 6.10 AI layer

| Tier | Used for | Shape of the call | Candidate models (cheapest that passes evals) |
|---|---|---|---|
| fast | relevance fallback, intent, short replies, classification | short context, JSON schema output | small/cheap model (e.g. Gemini Flash-Lite class, Haiku class) |
| vision | answer extraction, answer keys, screenshot OCR | image + schema | multimodal flash-class model; stronger model only for retries |
| writer | parent-facing text, comments, digests | template + data → text | same as fast, stronger for long reports |

- Provider fallback from the prototype stays; each tier has its own ordered list.

> **As built (Phase 0):** paid Gemini is the main provider and Claude the backup (free tiers are
> not used for student data). One provider `gemini` (`gemini-3.5-flash-lite`, key
> `AI_GEMINI_KEY`) serves the fast and writer tiers; `gemini-vision` (`gemini-3.8-flash`, same
> key) serves the vision tier, with Claude after it.
> No Phase 0 feature calls the AI; the bot only probes it hourly when a key is set. Settings
> scope `ai`, `packages/ai/src/settings.ts`.
- **Every structured output is schema-validated**; one retry with the validation error, then
  escalate. Nothing unvalidated reaches the command bus.
- **Prompts are files** in `src/ai/prompts/`, versioned; each AI call logs the prompt version.
- **Cost ledger**: tokens and cost per call, per feature, per day; daily and monthly caps in
  config; at 80% of a cap the control room is told; at 100% non-essential AI features pause
  (reminders and scheduled posts keep working, since they do not need AI).
- **Privacy**: student data only to providers whose terms exclude training on API data
  (paid tiers). Free tiers allowed only for messages without student data, if at all (Q14).
  Phone numbers and other identifiers are stripped before AI calls where not needed.

### 6.11 Zalo adapter: limits and safety

The account is a personal account driven by an unofficial library, so the adapter is
deliberately conservative. All numbers are config and start low:

> **As built:** Tri set the values below as "careful, not conservative" (18/12); the table shows
> the defaults in the code. In Phase 0 nothing is sent to family threads: control-room
> broadcasts go to the test group only (`broadcastTargets: test-only`).


| Limit | Start value | Why |
|---|---|---|
| Global sends | ≤ 20 / minute, ≤ 1500 / day | careful, not conservative (Tri, 18/12) |
| Per thread | ≥ 5 s between bot messages; ≤ 10 per 10 min | groups never see a burst |
| Per person (nudges) | ≤ 1 per 48 h per topic | Anti-goal: spam |
| Quiet hours (HS/PH) | 21:30–07:00 no sends, except replies to someone who just wrote | families |
| Jitter | 1–4 s before each send, typing indicator if available | natural pace |
| Big jobs | Sunday posts and Monday stats spread over the window, by class priority | no spike at 10:00 |
| Sunday returns | one message per student (all graded pages as one album); own daily budget (start 600) on top of the global one; sent as each review batch is approved, 13:00–21:30, rest from 07:00 Monday, finished before Monday stats | ~200 students fit without a burst |

- **Outbox** is persistent with priorities: deadline-bound posts > replies > nudges >
  digests. If the queue cannot finish before a deadline, it tells the control room.
- **Message length**: long tables are split at line boundaries or sent as an image.
- **Session**: one process only (lock file); Zalo Web opened elsewhere kills the session (code
  3000/3003) → alert + retry back-off; a stale session → QR flow, with the QR sent to Tri.
- **Dry-run mode** (`--dry-run`): everything runs, sends go to the log and the control room.
- **Live checks** in development are read-only; a dedicated test group with Tri's accounts is
  used for any real send (staging).

### 6.12 Scheduler
- Jobs are rows in the DB (`job, classId, cron, nextRunAt, lastRunAt, lastResult`), created
  from `classes.yaml` + `rules.yaml`, so a timetable change regenerates them.
- **Catch-up**: on start, any job missed while the bot was down runs if it is still inside its
  allowed window (e.g. Saturday reminder until 20:00); otherwise it is reported as skipped.
- Holidays and class breaks: a calendar of exceptions per class ("nghỉ Tết từ … đến …").
- **No double posts with people**: before any scheduled post to a main group, the bot checks
  the archive for an equivalent post by staff since the step's window opened (the Friday
  table, the Saturday reminder, the weekly plan). If one exists, it skips, logs "done by
  person", and records who did it and when. This lets staff hand steps over gradually.
- All times Asia/Ho_Chi_Minh; tests run whole weeks on a fake clock in milliseconds.

---

## 7. Data

### 7.1 Where each fact lives

| Fact | Source of truth | Copies |
|---|---|---|
| People, roles, Zalo IDs, class membership | Roster Sheet (edited by BQL/TA) → imported into DB on change | DB |
| Class timetable, start date, GV, TA, Zoom link | `classes.yaml` or the same Sheet (Q8) | DB |
| Weekly plan, supplementary homework | DB (approved version) | Sheet "Kế hoạch" |
| Submissions, grades, stats | DB | Sheet "Thống kê bài tập" |
| Lesson reports, attendance | Zalo post → DB | Sheets "Giáo viên chính", "Danh sách" |
| Rules, thresholds, templates | `config/` in git | – |
| Audit, AI calls, sends | DB + log files | – |

Sheets are written by the bot after each change; if a person edits a bot-written row by
hand, the next sync reports the difference instead of overwriting it.

### 7.2 Main entities
`Person(id, name, zaloId, roles[], phone?, workingHours)` ·
`Class(id "B1.7", level, mainGroupId, gvId, taId, timetable, startDate, zoomLink, status)` ·
`Group(zaloId, kind MG|PG|staff|control|oneToOne, classId?, studentId?)` ·
`Enrollment(studentId, classId, parentIds[], startDate, status)` ·
`Week(classId, isoWeek, plan, supplementary, approvedBy, postedAt)` ·
`Assignment(id, weekId, kind workbook|supplementary|tak12|shadowing|notebook, items, answerKeyId)` ·
`Submission(id, assignmentId, studentId, mediaIds[], receivedAt, status)` ·
`Grade(submissionId, itemResults, score, comment, gradedBy bot|ta|gv, reviewedBy, returnedAt)` ·
`Session(classId, date, n, zoomLinkAt, reportAt, recordingUrl, attendance)` ·
`Workflow(id, type, state, data, deadlines)` · `Escalation(id, code, askerThread, question, assignee, state)` ·
`Job(...)` · `OutboxItem(id, threadId, payload, priority, idempotencyKey, state, sentAt, zaloMsgId)` ·
`AuditEntry(id, at, actor, action, args, result, reason, correlationId)` ·
`AiCall(id, at, tier, provider, model, promptVersion, tokens, costUsd, ok, correlationId)` ·
`LapseCandidate(id, personId, rule, source, evidence, observedAt, decision)` ·
`KnowledgeNote(id, question, answer, approvedBy, at)` · `Media(hash, path, mime, pages)`

### 7.3 Storage and retention
- SQLite in WAL mode; migrations in code; nightly backup to a second disk/Drive, 30 copies kept.
- Media under `data/media/<yyyy>/<ww>/<hash>`; kept 120 days (one course), then deleted
  except graded results. Message archive kept 1 year. Both configurable.
- `data/`, credentials and keys are never in git.

---

## 8. Logging and observability

- **Structured logs** (pino, JSON lines), one file per day, kept 90 days. Every line has
  `at, level, module, event, correlationId`, plus `classId, threadId, personId` when known.
  Message text is logged in the archive, not in the log file (logs stay shareable).
- **Correlation ID**: one per incoming event or scheduled run, carried through intent, AI
  calls, commands and sends, so "why did the bot send this?" is one query.
- **Audit log** in the DB for every command (§6.4), queryable from the control room.
- **Health**: heartbeat every minute to `data/health.json` (connected?, queue length, last
  event, last send, AI status). A Windows scheduled task (or a service wrapper) restarts the
  process if the heartbeat is older than 3 min. After any restart the bot posts the downtime
  and anything it skipped to the control room.
- **Weekly report to Tri**: sends, AI cost, errors, escalations, approval times,
  grading corrections (feeds the evals).

---

## 9. Constraints and how the design handles them

### 9.1 Zalo
- Unofficial library: any Zalo change can break it. Mitigation: everything zca-js-specific
  is inside `src/zalo/`; pin the version; a read-only `check-connection` script; alerts on
  failure. Tri accepts the account risk (dedicated housekeeping account).
- The bot sees only groups it is in, and only messages while connected (history after a
  disconnect may be partial). Mitigation: catch-up on reconnect where zca-js allows; a
  submission sent while the bot was down is found at the next Friday check or by the TA.
- No buttons, no forms: approvals by reply, codes and reactions.
- The account is a member, not an admin: it cannot pin messages or manage members.

### 9.2 Running it
- It must be online 24/7 for schedules: an always-on PC with auto-start and restart, or a
  small VPS in Vietnam (Q12). A Vietnamese IP is safer for Zalo.
- One instance only (lock file). Staging uses a different Zalo account.

### 9.3 Cost (order of magnitude, to be measured)
- About 15 classes × ~15–25 students. Grading ≈ 300–600 images a week; intent and short
  replies ≈ a few hundred calls a day. With flash-class models this is on the order of a few
  US dollars a month; the cost ledger will give the real figure after the first weeks.
- Cost control: answer keys reused; cheap checks before AI; daily caps; caching of repeated
  questions; batching on Sunday.
- *As built (natural-language commands):* one fast-tier call per message that no rule understood and that reached the
  account (tagged, named, a staff DM, or untagged control-group talk from someone with a role). The prompt is about
  2–3k tokens (rules plus the allowed actions), the answer under 100, so a few hundred calls a day stay well under a
  dollar a month on a flash-lite-class model. The calls count against `ai.dailyUsd` / `ai.monthlyUsd` like any other
  and stop, falling back to the rules, when a cap is reached. `commands.naturalLanguage` switches the step off.

### 9.4 Privacy
Students are mostly minors. Their names, work and scores go only to AI providers whose API
terms exclude training, the data stays on the bot's machine and Google account, and nothing
is shared across classes (a parent never sees another student's scores outside what the
center already posts in the MG).

### 9.5 Human attention
Cô Hà's attention is the scarcest resource. Default: one morning digest, one evening
summary, and only urgent items (deadline about to be missed, a complaint, bot down) in
between. Everything else waits for the digest.

### 9.6 Language
Vietnamese first, English when the person writes English or when it is English content
(answers, corrections). Register by role: "Cô/em" with students, "anh/chị" and "ạ" with
parents, colleague tone with staff. All message templates are reviewed by cô Hà once.

---

## 10. Testing

| Level | What | How |
|---|---|---|
| Unit | Rules (Điều 16 levels, scoring, deadlines), parsers, permission table, rate limiter | vitest, pure functions |
| Feature | Each action and observer, end to end with fake Zalo, fake AI, fake clock, in-memory DB | given events → expected sends, DB rows, audit |
| Workflow | Approval and escalation state machines, including timeouts and restarts mid-flow | persisted-state tests, kill/restart between steps |
| Simulation | A whole week for 3 classes: Sunday plan → nudges → Friday → Saturday → grading → Monday stats; with a GV who is late, a TA who never approves, a bot restart on Saturday | fake clock; asserts no deadline missed, no duplicate send, limits respected |
| Templates | Every message template renders with sample data; no empty variables; length limits | golden files |
| AI evals | Intent set (Vietnamese + English, typos, slang, absurd requests); grading set (real graded photos vs the TA's marks); screenshot OCR set | `npm run eval`, scores tracked per prompt version; a feature cannot move to `auto` below its threshold |
| Live (read-only) | Sign-in, group list, roles | `scripts/check-connection.ts` |
| Staging | Real sends in a test group with test accounts | before each phase goes to production |
| Production shadow | Real events, drafts to the control room only | at least one full week per feature before `confirm`/`auto` |

CI on GitHub Actions: type-check, lint, unit + feature + simulation tests on every push.
Evals run on demand (they cost money) and before any prompt or model change.

---

## 11. Roadmap

Each phase ends with its features in `shadow` in production, then moves up the autonomy
ladder when its exit criteria are met.

| Phase | Delivers | Exit criteria |
|---|---|---|
| **0. Foundation** | TypeScript project; Zalo adapter with outbox and limits; fake Zalo; DB and migrations; logging, audit, health; roster import; control room; command bus; autonomy; read-only live check; port the AI gateway + tests | Installed and set up on the PC; the final review's fixes are in; simulation harness green; nothing sent outside the control room. No fixed trial week (Tri, 19/12/2026): problems found in use are fixed as they come |
| **1. Rhythm** | Scheduler; TA-2 approval workflow; TA-5 Saturday reminder; GV-1 Zoom watch; GV-3/GV-4 report watch; GV-5 new-class reminders; MT-1/2 meetings; morning digest | One shadow week matches what humans did; then `confirm` for posts to MGs |
| **2. Tracking** | Bot in PGs; TA-6a submission tracking; TA-3 nudges; TA-4 Friday table; TA-7 Monday stats + praise; TA-8/GV-7 Sheets sync; escalation; Q&A from data | Submission tracking matches the TA's list ≥ 98% for two weeks |
| **3. Grading** | Answer keys; extraction; scoring; annotation; review batches; PDF; returns | Grading evals at the §6.9 gate; TA confirms time saved |
| **4. Oversight** | Risk flags; lapses ledger; GV-6 test cycles; GV-x2 rotation; GV-x4 response-time watch; knowledge notes; weekly reports | BQL uses the weekly list for a month without needing the old way |
| **5. Extras** | TA-1 onboarding automation; TA-x1 AI-drafted supplementary homework; voice notes; Zoom API check of recordings | Per feature |

---

## 12. Decisions made in this draft (correct any of them)

1. The bot only speaks in groups when addressed or when a process step calls for it.
2. Approval is by reply ("OK" / quote-reply / code) and 👍 reaction, since Zalo personal
   accounts have no buttons.
3. Nothing reaches a main group in a feature's first week except through `shadow`.
4. Grading always has a human review until the eval gate passes, and the 10% rule
   (Điều 15.4) means supplementary homework is never posted without the GV's approval,
   even in `auto`.
5. The lapses ledger records facts; it never notifies anyone of a fine.
6. "Possible AI use" starts as a question to the TA and GV, never to the student or
   parent; it reaches BQL only through the Điều 11.5 path (reminded, no change).
7. TypeScript, SQLite and one process; no cloud service needed to start.
8. Quiet hours 21:30–07:00 for students and parents.
9. Reminder times (Friday 19:00 table, Saturday 17:00 reminder, Tue/Thu nudges) are
   placeholders for cô Hà to adjust.
10. Silence is never approval for a main-group post. If the approver does not answer, BQL
    decides; if nobody does, nothing is posted and the fact is recorded.
11. Delays the bot causes are never recorded against a person (§5.7).
12. Scheduled main-group posts skip when a person already posted the equivalent (§6.12).

## 13. Open questions (need Tri or cô Hà)

### Answered by Tri, 18/12/2026

- **Q1 (who does what):** the bot replaces as much of the TA's work as possible, and the bot
  grades. Where this draft says "TA approves/reviews", the reviewer becomes the GV or
  BQL; each feature's design settles which.
- **Q2 (who is who):** each private group's name contains the class name and the student's
  name, and the bot is given a sheet of student names. The bot matches groups to students
  from the name and works out who is the student and who is the parent from display names
  and how they write ("con", "cô ơi", "ạ"). It is usually clear; unclear cases go to staff
  to confirm.
- **Q3 (others on the account):** not routinely. At most testing and very minor replies.
  Staff will be told not to post from the account. The bot still keeps its own record of
  what it sent, so a stray human post is recognised as human.
- **Q4 (private groups):** the account will be added to every PG. The bot needs a
  **group registry** that tracks names, renames, class and student against the student
  sheet, and reports anything it cannot match.
- **Q5 (staff):** staff will add the account as a friend. "Chuyên môn" depends on the class
  or level, to be decided; the routing table makes it per class.
- **New rule (broadcasts):** when staff ask the bot to send a message to several groups, the
  bot relays it one group after another at a safe pace, never all at once.
- **Build order:** top-down. The base (platform) is designed and built first, and must be
  **portable**: movable to another machine or server and still working, with parts of the
  work deliverable on their own. Features follow one by one, in the order of the business's
  processes.

### Still open

Ordered by how much they block.

1. **Who keeps doing what.** For each step the bot takes on (weekly plan, Friday table,
   Saturday reminder, Monday stats, schedule reminders, Zoom link), does the person stop
   doing it from a set date, or do both run for a while? The bot skips a post a person
   already made (§6.12), but approvals that happen outside the bot (GV approving the TA in
   their own chat) are invisible to it. Also: the regulation says both "Giáo viên chấm trả
   ngày Chủ nhật" (Điều 14) and "TA chấm, trả bài" (Điều 14.3, TA.6); this draft assumes
   the TA grades and the GV covers one student a week (Điều 7.4). Is that right? And does
   the bot assist the human TAs, or replace the TA for some classes?
2. **Who is who on Zalo.** Is there any list linking Zalo accounts to students and parents?
   Do many children use a parent's account? The bot's permissions (a parent asks only about
   their own child), its tone (em vs anh/chị) and the parent-response watch depend on it.
   Mapping roughly 600 accounts is the first job of Phase 0; who does it (the TAs, with a
   bot-made list to confirm)?
3. **Is "Linglot" used by anyone else?** If cô Hà or a TA also posts from this account
   (Zalo PC app or phone), the bot cannot tell their posts from its own. Who holds the phone
   for a QR sign-in if the session expires? If people do use it, we either keep a list of
   what the bot sent (so the rest is "human") or make the account bot-only.
4. **The bot in private groups.** It is in none today, but grading returns, nudges and
   praise happen there (Điều 2, 16). Will the account be added to every PG (roughly 200–300
   groups), or do submissions and returns happen somewhere else?
5. **Staff contact and control room.** The account has 2 friends. Will GVs, TAs and cô Hà
   add it as a friend (so DMs arrive), and which group is the control room ("XÂY ZALO LÀM
   VIỆC" or a new one)? Who is "chuyên môn" in Điều 6.1, 7.1 and 19: cô Hà, or someone else
   who should get escalations and digests?
6. **What a week looks like as data.** Will TAs write the weekly plan in a fixed format
   (items, due times)? What exact time is "tối thứ 7" (the submission deadline)? Is a Sunday
   submission still graded? When is workbook homework due for Friday–Sunday classes? What
   columns does the Monday table have today, and where does the 10-point photo grade go?
   A wrong guess here tells a student in a 40-member group that work is missing when it is not.
7. **Homework data sources.** How do TAK12 results and shadowing scores reach the TA today
   (student screenshots, an export from the teacher account, typing them in)?
8. **The "Theo dõi học tập" link.** One spreadsheet per class or one for all? Can the bot get
   edit access (a Google service account)? Is the roster (Danh sách) kept there?
9. **Bot or "cô"?** Should the bot present itself as "Trợ lý Linglot", or write as "cô"
   like a TA does? This changes every template. (Grading comments use "Cô/em" either way.)
10. **Parents' consent.** The bot stores children's homework and messages and sends work to
    AI providers abroad. Vietnamese personal-data rules (Decree 13/2023 and the 2025
    Personal Data Protection Law) generally require parents' consent for children's data and
    rules for transfers abroad. Have parents been told, or should onboarding add a short
    notice and consent? (Worth checking with someone who knows the law; this draft is not
    legal advice.)
11. **Penalty rules and "nhắc nhở".** The appendix leaves points 6–8 open (fixed amounts vs
    escalating, thresholds); until BQL decides, the ledger shows both. Also: Điều 4 and 21.3
    count reminders (more than 3 → fewer classes). Confirm that a bot's routine pre-deadline
    reminder is **not** a disciplinary "nhắc nhở". Will staff be told the bot records
    candidate lapses?
12. **Where it runs.** An always-on PC at home, or a small VPS in Vietnam?
13. **Zoom.** Does each class have a fixed recurring link the bot may post if the GV is late,
    or does the GV create a new one each session?
14. **AI provider and budget.** A paid provider with no training on data is recommended for
    student work. Monthly budget ceiling?
15. **1-1 classes.** Do the four 1-1 groups follow the same weekly process (TA, stats), or a
    lighter one?
