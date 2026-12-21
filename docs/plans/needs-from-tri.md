# What the build needs from Tri and cô Hà

One list, kept current. Every task of cô Hà's operating requirements is built; nothing here blocks the code, and each item has a
default until the real answer arrives. What stands between the build and a live pilot class is the
[going-live page](../huong-dan/bat-dau-chay-that.md) (steps on the dashboard and in the operations group) plus the items below. cô Hà's
operating requirements (15/12/2026) answered most of the earlier questions, and those are gone from here (numbers are
never reused; the private plan says what was decided). What only cô Hà can answer is
also kept in Tri's private question file, in Vietnamese.

The repository is public: answers with real names, links or ids go on the dashboard or the PC, never into this file.

## Data and access

| # | What | Needed for | Until then |
|---|---|---|---|
| D-1, D-2 | The link of the pilot class's THEO DÕI HỌC TẬP file, and a Google service account with edit rights on it | Plan, chasing, statistics (T2, T7) | Timetable typed by command; no chasing from the plan |
| D-11 | Done: four real class files were read (viewing only); their structure is in Tri's private notes, outside the repository | T2, T7 | – |
| D-18, D-4 | The account "Linglot" in the pilot class's teacher group, main group and every private group, then "thêm nhóm lớp <lớp>" and "thêm nhóm GV LINGLOT ONLINE" in the operations group (going-live steps 4, 5) | Every teacher and family message; late students | Vinh writes to the main teacher alone, and only in the groups it is in; GV LINGLOT ONLINE unread |
| D-21 | The pilot class's group ids in `testAllowList` of `machine.yaml` (or test mode off) when cô Hà says go | Anything reaching the class | Only the test group receives messages |
| D-22 | Vinh's Google service-account e-mail sent to cô Hà, so she shares the class file as editor (going-live step 3) | D-1, D-2 | The file is not read |
| D-23 | cô Hiền's and cô Hà's Zalo ids in `results-import.coordinatorId` and `ownerId` (read-only on the page) | Tags on the K12 and web reminders | The reminders go to the operations group untagged |
| D-5, D-16 | About 30 Workbook papers teachers have marked: the clean photos and the teacher's verdict per item (format in `docs/features/grading.md`) | The 98 % test (T6) | Marked pages stay drafts |
| D-15, D-17 | The book of each class, and cô Hà's whole-book key files | Marking (T6) | Vinh asks for the key page by page |
| D-14 | Screenshots of the K12 result list and the LINGLOT web marks page, one class each, names hidden; does each show the hand-in time? | T8, and the TAK12 scale | Marks typed by the teacher, or students' own screenshots |
| D-19 | Ask K12 and the maker of the LINGLOT web for an official export | Replacing the screenshots of T8 | Screenshots |
| D-13 | Per level: how to hand in homework, and the link to the books | Families' "how do I…" questions | Passed to the teacher |
| D-20 | One live try in the test group: somebody puts a heart on one of Vinh's messages | The teacher ladder (T3) | A written reply counts |

## Questions for cô Hà

| # | Question | Default until answered |
|---|---|---|
| Q-8 | How many sessions has a course? The real files are ruled for 24, and the document has milestones at 12, 23 and 24 | 24, set per class ("khóa 20 buổi"); a class entered before keeps its own number |
| Q-27 | Lessons at 20:00: may the report reminder go at 22:45? | Yes, once; repeats wait for 07:00 |
| Q-28 | In the comment on a marked page, "thầy" (Vinh) or "cô" (the teacher who sends it)? | "Thầy" |
| Q-29 | Homework still missing: remind every evening, or only once after 24 hours? | Every evening, Monday to Friday, until it is in |
| Q-30 | TAK12 not of 20 questions, or several exercises in a week? | The same shares (90, 75, 50, 35 %) over all questions of the exercises done, plus "thiếu N bài" |
| Q-31 | Monday table approved only after 11:00: still post it? | Yes, at once, until 22:00 |
| Q-32 | May cô Hiền send screenshots or an export of K12 and the web, instead of Vinh reading her screen? | Yes |
| Q-33 | Vinh no longer calls the Tuesday meeting, picks the student a teacher marks by hand, or lists lapses every Monday: none is in the document. Right? | Right; lapse facts are kept for pay |
| Q-17 | Marking: is a spelling mistake wrong? Do capital letters and full stops count? | Spelling counts, the other two do not |
| Q-10, Q-7 | 1-1 classes, and Toán, Văn, Lý, Hóa: later? | English group classes only |
| Q-19 | When is a student a worry? | 2 of the last 4 lessons missed, 2 weeks with work missing, or marks falling 3 weeks running |

Every "(đề xuất)" of the document is built as written and needs her yes before real use. The ones that change what
families see: the 98 % bar, a private group on only after the family was told, two questions a day at most, and the suggested texts.

Not urgent: ask cô Hà to standardise every class's statistics tab on the one layout in the private plan (T7). Vinh
reads all four layouts in use, and a class that switches needs no change in the code.

## Decisions for Tri

| # | Decision | Default until answered |
|---|---|---|
| T-6, F-9 | AI budget: US$30 a month, US$20 of it for marking. More photos are now read (keys, tables, notebooks) | Unchanged; alert at 80 % |
| T-2 | cô Hà in the GitHub organisation with Write access | Not added |
| T-9, T-8 | Settings, "People and roles": cô Hà management and owner, cô Hiền management (going-live step 1) | Nobody is the owner; cô Hiền cannot approve |
| T-10 | Feature modes for the pilot: a week of drafts, then the order on the going-live page; `monthly-report` off | All class features in drafts; `monthly-report` in automatic |
| T-11 | After the draft week: compare the drafts with what the teachers really did, before switching anything on | – |
