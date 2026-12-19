# What the build needs from Tri and cô Hà

One list, kept current while Phases 1–5 are built. Nothing here blocks the build: each item has a
default the bot uses until the real answer arrives. When an answer comes in, it is entered once
(usually on the dashboard or in a sheet) and the feature switches from its default.

The repository is public: answers that hold real names, links or IDs go on the dashboard or in the
PC's settings, never into this file.

## Message to send cô Hà

Ready to forward on Zalo. It asks for every link and answer that only she has; the item numbers
in brackets point to the tables below. Her answers come back to Tri privately and are entered on
the dashboard, never in this file.

> Cô ơi, con đang làm bot Linglot. Để bot chạy được với các lớp thật, cô gửi giúp con mấy thứ này nhé (cô gửi riêng cho con qua Zalo, cái nào chưa có thì cô cứ bỏ qua):
>
> **Các đường link**
> 1. Link bảng tính (Google Sheet) danh sách của từng lớp, mỗi lớp một link. Cô ghi kèm tên lớp nhé, ví dụ "B2.2: link…". [D-1]
> 2. Nếu có bảng lịch học chung của các lớp (thứ mấy, mấy giờ, học bao lâu, ngày bắt đầu) thì cô gửi con link. Nếu không có bảng thì cô ghi cho con lịch từng lớp cũng được. [D-7]
> 3. Lớp nào có link Zoom cố định thì cô gửi con link Zoom của lớp đó. [F-8, Q-6]
> 4. Link mẫu báo cáo buổi học (GV CHÍNH), và 2–3 báo cáo thật GV đã gửi (con sẽ xoá tên học sinh). [D-12]
> 5. Nếu có thư mục bài tập / bài chấm mẫu (Drive) hay tài khoản K12 của lớp thì cô gửi con link thư mục. [D-5, F-7]
>
> **Người và nhóm**
> 6. Mỗi lớp GV chính là ai, TA là ai (nếu trong bảng tính chưa ghi). [D-3]
> 7. Nhóm Zalo nào là nhóm của GV (có phải nhóm "GV LINGLOT ONLINE" không)? [D-9]
> 8. Cô nhắn các GV, TA kết bạn Zalo với tài khoản Linglot giúp con, để bot nhắn riêng được. [D-10]
> 9. Cô Thu Hiền có cần quyền quản lý như cô không, hay chỉ là nhân viên? [T-3]
>
> **Mấy câu hỏi nhanh** (cô trả lời ngắn là được)
> 10. Hạn nộp bài "tối thứ 7" là mấy giờ? (con đang để 23:59) [Q-2]
> 11. Bài nộp sau hạn thứ 7 có vẫn chấm và tính điểm không? (con đang để: vẫn chấm, ghi là nộp muộn) [F-2]
> 12. Lớp học từ thứ 5 đến chủ nhật thì hạn nộp bài tính thế nào? [F-1]
> 13. Khi bot làm thay một việc (kế hoạch tuần, nhắc lịch, gửi link Zoom…), người đang làm việc đó có dừng luôn không, hay cả hai cùng làm một thời gian? (con đang để: cùng làm, bot chỉ soạn nháp cho đến khi cô bật) [Q-1]
> 14. Sau buổi họp thứ 3, ai báo cho bot ai vắng, ai đi muộn? [Q-3]
> 15. Trong tab KẾ HOẠCH, "TUẦN n" tính từ ngày lớp bắt đầu, hay từ đầu mỗi khoá 26 buổi? [Q-4]
> 16. GV không trả lời về bài tập bổ sung thì kế hoạch tuần có được gửi mà không có phần đó không? [Q-5]
> 17. Lớp chưa có link Zoom 5 phút trước giờ học thì bot tự gửi link cố định của lớp, hay chỉ báo cho cô? [Q-6]
> 18. Ai phụ trách chuyên môn cho từng trình độ? [F-3]
> 19. "Đạt đầu ra" (Điều 17) tính thế nào? [F-4]
> 20. Bot nhắn tin xưng là "Trợ lý Linglot" hay xưng "cô"? [F-5]
> 21. Lớp 1-1 làm giống lớp thường hay nhẹ hơn? [F-10]
> 22. Thống kê thứ 2: GV vẫn duyệt trước khi gửi, hay bot gửi thẳng? [F-13]
>
> Con cảm ơn cô ạ.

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

(New items are appended here as each phase is planned and built. A new item that only cô Hà can
answer is also added to the message at the top.)

### Phase 1 (from the plan `2026-12-19-phase-1-rhythm.md`)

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
