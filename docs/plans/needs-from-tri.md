# What the build needs from Tri and cô Hà

One list, kept current while Phases 1–5 are built. Nothing here blocks the build: each item has a
default the bot uses until the real answer arrives. When an answer comes in, it is entered once
(usually on the dashboard or in a sheet) and the feature switches from its default.

The repository is public: answers that hold real names, links or IDs go on the dashboard or in the
PC's settings, never into this file.

## Questions for cô Hà: where they are kept

Everything only cô Hà can answer (the links, people and groups, and the business questions below)
is also kept in Tri's private question file for the centre, outside this repository, in plain
Vietnamese, sections 11–13 (the bot). A new item that only she can answer goes in both places.

## Data and access

| # | What | Needed for | Where it goes | Until then |
|---|---|---|---|---|
| D-1 | The link to each class's list spreadsheet (one per class) | Phase 1: classes, timetable, staff, weekly plan | Dashboard, Settings, "Each class's list spreadsheet" | Features that need class data stay off; tests use a sandbox sheet |
| D-2 | A Google service account (JSON key), shared on each class sheet as Editor | Phase 1 onward: reading and writing the sheets | Dashboard, Keys, "Google service account (JSON)" | Same as D-1 |
| D-3 | Which teacher (GV) and which TA belong to each class, if the sheets do not say | Phase 1 routing | The class sheet, or the dashboard | Taken from the sheet; unclear classes are asked about in the control room |
| D-4 | The bot account added to every private group (PG) | Phase 2: homework tracking | Zalo | Phase 2 runs only in the groups the bot is already in |
| D-5 | A set of graded homework photos with the teacher's marks (the eval set) | Phase 3: grading | A private folder on the PC (never the repo) | Grading stays in `shadow` and never goes past drafts |
| D-6 | The Zoom account or API access, if the Zoom check should use the API | Phase 1 teacher-watch, Phase 5 | Dashboard keys | The bot reads Zoom links and reports from chat only |

## Questions for cô Hà (business rules)

Each has a default from the design (docs/archive/2026-12-18-feature-architecture.md §11).

| # | Question | Default until answered |
|---|---|---|
| Q-1 | When the bot takes over a step (weekly plan, Friday table, Saturday reminder, Monday stats, schedule reminders, Zoom link), does the person stop from a set date, or do both run for a while? | Both run: the bot stays in `shadow` (drafts only) until cô Hà switches it on |
| F-1 | Due dates for classes whose session is Thursday to Sunday | The §2.2 rule |
| F-2 | Is work sent after the Saturday deadline still graded and counted? | Graded, marked late, counted |
| F-3 | Who is "chuyên môn" for each level? | BQL |
| F-4 | What counts as "đạt đầu ra" for the KPI (Điều 17)? | Not computed |
| F-5 | Does the bot sign as "Trợ lý Linglot" or write as "cô"? | "cô" in grading comments; neutral "Linglot" elsewhere |
| F-6 | The notice to parents when the bot joins a private group | A short notice, approved by BQL before it is sent |
| F-7 | TAK12 data: screenshots only, or an export from the teacher account? | Screenshots |
| F-8 | Does each class have a fixed Zoom link? | Alert BQL instead of posting a link |
| F-9 | Monthly AI budget ceiling | US$30 a month, alert at 80 % |
| F-10 | 1-1 classes: same process or lighter? | Same rhythm, no main-group stats |
| F-11 | Who drafts supplementary homework, and is the teacher's extra approval load acceptable? | The teacher supplies or writes it; the bot handles the workflow |
| F-12 | K12: is the level correct ÷ assigned (capped) when a student does extra questions? | As in §2.5 |
| F-13 | Monday stats: keep teacher approval while the bot learns, or post directly? | Teacher approval until 4 clean weeks, then `auto` |

## Decisions for Tri

| # | Decision | Default until answered |
|---|---|---|
| T-1 | The `BS-<n>` convention for rules added beyond the regulation | Used as written in the design |
| T-2 | Add cô Hà to the GitHub organisation with Write access | Not added |
| T-3 | Should cô Thu Hiền also be management (BQL)? | Staff only |

## Added during the build

(New items are appended here as each phase is planned and built.)

### Phase 1 (from the plan `docs/archive/2026-12-19-phase-1-rhythm.md`)

| # | What | Needed for | Where it goes | Until then |
|---|---|---|---|---|
| D-7 | Each class's timetable: weekdays, start time, length, the class start date and the current session number in its 26-session cycle | classes-timetable and everything timed from it | Typed once per class in the control room ("B2.2 học thứ 2 lúc 20h từ 21/12"), approved there | No sessions, so no link, report or reminder steps for that class |
| D-8 | Switching `classes-timetable` and `staff` from "nháp" to "tự động" before entering D-7 and D-3 (they only keep data; in "nháp" a command only shows what it would change) | Entering classes and staff | Dashboard, Features | Commands answer with a preview and change nothing |
| D-9 | Which Zalo group is the staff group ("GV LINGLOT ONLINE" is proposed by name) | meetings | Dashboard, the group picker | Meeting commands are refused with a note on where to set it |
| D-10 | Staff (GV, TA) add the Linglot account as a Zalo friend, so private messages reach them | teacher-watch, weekly-plan, meetings | Zalo, on each person's phone | DMs may land in "strangers"; the morning message lists who could not be reached |
| D-11 | A copy of one class spreadsheet with names replaced by made-up ones (tab names, a KẾ HOẠCH block, a GV CHÍNH block, the DANH SÁCH date columns) | Checking the sheet formats the bot reads and writes | Shared privately with Tri, never the repo | The bot uses the formats guessed from the B2.2 example; sheet writes stay drafts in "nháp" |
| D-12 | Two or three real lesson reports with names removed (the GV CHÍNH format as GVs post it on Zalo) | teacher-watch report recognition | Shared privately with Tri, never the repo | Recognition uses the heading and the five sections as designed |

| # | Question for cô Hà | Default until answered |
|---|---|---|
| Q-2 | What time exactly is the Saturday deadline ("tối thứ 7")? | 23:59 Saturday |
| Q-3 | After a Tuesday meeting, who tells the bot who was absent or late? | BQL types "họp: vắng …; muộn …" in the control room; the next morning's message reminds if nobody did |
| Q-4 | In the KẾ HOẠCH tab, is "TUẦN n" counted from the class start or from the start of each 26-session cycle? | From the class start date |
| Q-5 | When the GV does not answer the Thursday question about supplementary homework, may the plan go without it? | Yes: the plan is drafted on Saturday without supplementary work, marked as such, and still needs the GV's "ok" |
| Q-6 | Should the bot post the class's fixed Zoom link at T−5 when the GV has not (F-8, per class)? | No: BQL gets an alert at T−5 |
| Q-7 | Should the bot cover only the English classes at first, or the Toán, Văn, Lý and Hóa classes too? | English classes first |
| Q-8 | How many sessions does a course have? cô Hà's answers say 20 per course; the design assumed 26 | 26 by default; each class can now set its own ("khóa 20 buổi" with the start date) |

### Phase 2 (from the scenarios `2026-12-20-vinh-scenarios.md` and the plan `2026-12-20-phase-2-tracking.md`)

| # | What | Needed for | Where it goes | Until then |
|---|---|---|---|---|
| D-13 | Per level: the "how to submit homework" text and the link to the book files | `howto` answers to parents and students | Dashboard, Settings, `family-qa.howto` | Those questions are passed to the GV/TA |
| D-14 | Three or four TAK12 result screenshots and shadowing-app score screenshots, names blurred | Recognising score screenshots | Shared privately with Tri, never the repo | Screenshots are sent to the vision step every time (slower, costs more) |

| # | Question for cô Hà | Default until answered |
|---|---|---|
| Q-9 | In a family's private group, may Vinh answer a parent's question nobody tagged him in, if no teacher has answered within 10 minutes? | Yes, after 10 minutes, and only questions he can answer from data (homework, schedule, plan, how to submit) |
| Q-10 | When a parent asks about fees, a policy or is upset in their private group, should Vinh say one line ("em chuyển cô phụ trách trả lời ngay ạ") or stay silent? | One line in the private group, silence in the main group; BQL is alerted either way |
| Q-11 | May Vinh explain a word or a grammar point when a student asks in their private group? | No: he passes the question to the GV |
| Q-12 | When a stranger messages the account (a new customer asking about courses), should Vinh greet them with one line and pass them to someone? Who? | Off until answered; when on: one line in working hours, BQL alerted |
| Q-13 | Grading comments (Phase 3): written as the teacher ("Cô/em") as the grading criteria say, or as Vinh? | "Cô/em" |
| Q-14 | When a parent says the child is sick or away, may Vinh stop homework reminders to that child for two days on his own? | Yes, 48 hours; the GV is told and decides anything longer |

| # | Decision for Tri | Default until answered |
|---|---|---|
| T-5 | Switch Vinh on in parents' and students' groups (one switch on the dashboard: Settings, `pipeline.familyReplies`, "Cho Vinh trả lời phụ huynh và học viên…", typed word THAY DOI) once the family answers look right in drafts | Off: family answers stay drafts |

### Phase 3 (from the plan `2026-12-20-phase-3-grading.md`)

Numbers continue after the Phase 2 items above.

| # | What | Needed for | Where it goes | Until then |
|---|---|---|---|---|
| D-15 | Which book (and edition) each level or class uses for the workbook, and whether the GV's report names the pages of each session | Finding the right answer key for a page | Dashboard, Settings, `answer-keys.books`; or each GV answers Vinh's question once | Vinh asks the class GV "Lớp B2.2 dùng sách nào ạ?" once, and reads the page number printed on the photo |
| D-16 | For the eval set (D-5): per photo, the teacher's marks typed as a small file (page, each item right or wrong, the score) | The level gate that lets grading leave drafts | The same private folder on the PC (never the repo); the format is in `docs/features/grading.md` | That level stays graded in drafts only (nothing to GVs or families) |
| D-17 | GVs send Vinh a photo of each teacher's-book page with the answers, the first time a page is graded | Answer keys | Zalo, a DM to the account | That page waits; Vinh asks the GV once a day for the pages missing |

| # | Question for cô Hà | Default until answered |
|---|---|---|
| Q-15 | Classes with a human TA: does the TA keep grading by hand, or does Vinh grade and the TA review? | The TA grades; Vinh grades only classes whose TA is the bot |
| Q-16 | When may graded work go back to students after the GV approves it? | As soon as approved, in the same hours as every family message (06:00–23:30) |
| Q-17 | Grading rules: score out of 10 rounded to 0.25; spelling strict unless the key allows a variant; capital letters and final full stops ignored; an unreadable answer left for the GV, not marked wrong. Is that right? | As written |
| Q-18 | Should the returned page show the correct answer beside each wrong item (as the grading criteria suggest)? | Yes, only on the student's own returned page |

| # | Decision for Tri | Default until answered |
|---|---|---|
| T-6 | Grading's share of the monthly AI budget, and the change that `essential` no longer passes the month cap (core, Task 1) | US$20 of the US$30 month (F-9); alert at 80 % of each; grading is never `essential` |
| T-7 | When a level reaches the §5.1 gate (items ≥ 97 %, score within ±0.25 on ≥ 95 %, over 4 weeks), may the GV review only unsure items plus one random submission per class per week? And the eval threshold that lets a level leave drafts | GV reviews every batch; a level leaves drafts at ≥ 95 % item agreement on ≥ 30 eval pages |

### Phase 4 (from the plan `2026-12-20-phase-4-oversight.md`)

| # | Question for cô Hà | Default until answered |
|---|---|---|
| Q-19 | When is a student "slipping" (Điều 12.2)? | The second missed session of the last four; the second week of the last four with work missing; three weeks of falling scores (1 point or one level in total) |
| Q-20 | Does an absence the parent announced ("cháu ốm") count toward that? | Yes, counted, and the message says it was announced |
| Q-21 | When a student's homework looks far better than their class and test results, may Vinh ask the GV privately whether the student did it alone? | Yes, to the GV only, as a question; never to the student or parents |
| Q-22 | Does a reminder from Vinh count as a disciplinary "nhắc nhở" under Chương VI? | No; only BQL's own decision counts |
| Q-23 | For a 20-session course, at which sessions are the midterm and the final? | Midterm at session 10, final at session 20; the GV is told two sessions before |
| Q-24 | The monthly report: which day, and to the control group or to cô Hà alone? | The 1st at 08:00, in the control group |
| Q-25 | May Vinh answer parents by himself from a note BQL saved ("ghi nhớ")? | Yes, for notes not about fees, refunds, staff or complaints; those stay staff-only |
