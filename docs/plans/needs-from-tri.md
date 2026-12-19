# What the build needs from Tri and cô Hà

One list, kept current while Phases 1–5 are built. Nothing here blocks the build: each item has a
default the bot uses until the real answer arrives. When an answer comes in, it is entered once
(usually on the dashboard or in a sheet) and the feature switches from its default.

The repository is public: answers that hold real names, links or IDs go on the dashboard or in the
PC's settings, never into this file.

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

Each has a default from the design (docs/design/2026-12-18-feature-architecture.md §11).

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
