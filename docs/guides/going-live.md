# Going live with one class

*Tiếng Việt: [Cho Vinh chạy thật với một lớp](../huong-dan/bat-dau-chay-that.md)*

This page is for cô Hà and cô Hiền. Work from top to bottom and finish each step before the next. The examples use class B1.9, main teacher cô Lan and assistant cô Mai: invented names; use the real class instead.

Every line in a grey box is typed in the **operations group** (the Zalo group with cô Hà, cô Hiền, Tri and the Linglot account). With or without Vietnamese accents both work. Vinh answers with one sentence so you know it is done. The commands also work in English; the Vietnamese form is shown first.

## Before you start: Tri's part

- The machine runs, Zalo is connected, and the operations group is chosen on the **Settings** page.
- The Google key is on the machine, and Tri has sent you Vinh's Google e-mail address (to share the class file in step 3).
- The machine is in **test mode**: Vinh writes only to the test group. When you say go, Tri adds the pilot class's groups to the list Vinh may write to (other classes still get nothing).

## 1. Mark cô Hà and cô Hiền

Open the dashboard, **Settings** page, **People and roles**. Both must be members of the operations group to be listed.

1. Tick **is management** on cô Hà's row and on cô Hiền's. Only management may approve messages and give Vinh orders.
2. In the **Owner** column, tick **has the last word** on cô Hà's row: when the two answer differently, Vinh follows cô Hà.
3. Press **Save roles**.

## 2. Switch on the two data features

**Features** page: set **Class timetables** and **Staff and heads of level** to **automatic**. They only keep data (who teaches which class, the timetable, the class file) and write to nobody; a timetable change still waits for the management's approval. While they are in **drafts**, Vinh answers "(Trial mode) I did not record…" and keeps nothing.

## 3. Give Vinh the class file

The class file is the class's Google Sheets tracking file (with the KẾ HOẠCH and DANH SÁCH tabs). Vinh reads the student list, the timetable and the homework from it, and writes only in his own tab, **VINH**.

1. Open the file in Google Sheets and use Google's Share button: add Vinh's Google e-mail address (from Tri) with the Editor right, then send.
2. In the operations group, type:

   ```
   lớp B1.9 bảng tính https://docs.google.com/spreadsheets/d/…
   ```

   (English: `B1.9 sheet <link>`.) Vinh posts a preview with a code, for example **#A1**. Answer `#A1 ok` (or `duyệt` when only one thing is waiting).
3. Type `nhập danh sách B1.9` (`import list B1.9`). Vinh answers "Đã nhập danh sách lớp B1.9: 12 học sinh." Otherwise he reads it himself at 06:00 the next morning.

Do this before step 4: Vinh needs the class list to tell which private group belongs to which student.

## 4. Add the class's groups

1. Add the Linglot account to the class's teacher group (named "GV B1.9"), the main group ("B1.9 NHÓM CHÍNH") and each student's private group.
2. Type:

   ```
   thêm nhóm lớp B1.9
   ```

   (`add the groups of B1.9`.) Vinh answers, for example: "Dạ em ghi nhận lớp B1.9: nhóm chính; nhóm giáo viên; nhóm riêng của Phạm Minh Khôi, Nguyễn Bảo An rồi ạ."
3. If the teacher group is not called "GV B1.9", also type:

   ```
   nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9
   ```

4. For a private group Vinh cannot place, he asks with a code, for example "#G7". Answer `#G7 là Trần Gia Hân` (the full name as in the class list).

A class without a teacher group: Vinh writes to the main teacher directly, and the morning message names the class.

## 5. Let Vinh read GV LINGLOT ONLINE

```
thêm nhóm GV LINGLOT ONLINE
```

Vinh answers: "Dạ em ghi nhận nhóm “GV LINGLOT ONLINE” là nhóm giáo viên chung của trung tâm ạ. Em chỉ đọc tin báo học sinh vắng, vào muộn trong đó, không bao giờ nhắn vào nhóm." Once "Late and absent students" is switched on (step 9) and the family was told (step 7), a teacher writing "B1.9 vắng Khôi ạ" makes Vinh write at once in that student's private group.

## 6. Say who teaches the class

```
Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai
```

Vinh answers, for example: "Dạ em ghi lớp B1.9: GV chính là cô Lan (Zalo “Gv - Lan”); trợ giảng là cô Mai (Zalo “Gv - Mai”) ạ." Check that the Zalo names in brackets are the right people. Vinh looks for the names in the class's teacher group and GV LINGLOT ONLINE (so do this after steps 4 and 5; after step 4 Vinh also asks for this line, with the "Gv - …" names he sees in the teacher group); if he finds nobody, or two people with the same name, he says so and records nothing. When a class changes teacher, type the line again with the new names.

## 7. Say which families were told

Vinh says **nothing** in a family's private group until you say that family was told about him (by phone or a message beforehand). Once they were, type:

```
đã trao đổi với nhà Khôi, An lớp B1.9
```

or, when the whole class was told, `đã trao đổi với cả lớp B1.9` (`all the families of B1.9 have been told`). Vinh answers: "Dạ vâng ạ, từ giờ em nhắn trong nhóm riêng của nhà Phạm Minh Khôi, Nguyễn Bảo An lớp B1.9." To stop: `ngừng nhắn nhà Khôi lớp B1.9`.

## 8. One week of drafts

In the first week Vinh only drafts: nothing goes to families or teachers, but he still reads the class file and records hand-ins and marks, so you can compare. The **Features** page should look like this:

| Feature | Level during the draft week |
|---|---|
| Control room, Group registry, Automatic maintenance, Vinh's notes, Lapses ledger | **automatic** (they write only to the management; so since the install) |
| Class timetables, Staff and heads of level | **automatic** (step 2) |
| Monthly report | **draft** (it installs as draft and sends nothing; where it was set to automatic before, press **draft** or **off**) |
| Every other feature | **drafts** (as installed) |

Each day open the **Features** page, press the "… drafts" line under each feature and read what Vinh *would* send: at the right time, to the right group, in good words. Tri compares the drafts with what the teachers really did that week. Tell Tri about any wrong line.

## 9. Switch on, step by step

After the draft week, when the drafts are right, press **automatic** for each group of features below. Each step runs for real for at least a week before the next.

1. **Lesson reminders, homework, teachers**: Lesson reminders, Teacher reminders, Weekly plan, Homework received, Homework reminders, Late and absent students, Family messages to the teachers, Answers to families.
2. **Marking and statistics**: Answer keys for grading, Workbook grading, Homework scores, Results from K12 and the LINGLOT web page, Friday provisional table, Weekly homework stats. Marking reaches the teachers only for a level that passed the trial set (Tri says which); other levels stay drafts. The Monday table always needs one person's "duyệt".
3. **The rest**: Absent students and make-up lessons, Exams and fees, Students to watch, Class insight, Vinh's notebook.

**Monthly report** stays **draft** or **off**. Use **needs approval** only when Tri suggests it: for many features it makes the management approve every single message.

## 10. Stop everything at once

When Vinh sends something wrong, do either of these; it works at once:

- Dashboard, **Status** page, **Stop Vinh** section, press **Stop sending**.
- Type `dừng gửi` (`stop sending`) in the operations group.

Vinh stops writing to every group; only the operations group and direct messages to teachers and the management still get messages. A broadcast running or held for later is cancelled; other waiting messages are kept. To let him send again: press **Let Vinh send again** on the Status page, or type `tiếp tục gửi` (`resume sending`) and approve the #A code.

To stop only a part:

- One feature: **Features** page, press **off** (or **drafts**) on it.
- One family: `ngừng nhắn nhà Khôi lớp B1.9`.
- One group (a student left): `bỏ nhóm B1.9 Nguyễn An`; to bring it back, `thêm nhóm B1.9 Nguyễn An`.

Everyday use: see [Using Linglot every day](daily-use.md).
