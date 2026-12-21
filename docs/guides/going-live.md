# Going live

*Tiếng Việt: [Cho Vinh chạy thật](../huong-dan/bat-dau-chay-that.md)*

This page is for cô Hà and cô Hiền. There are only four things to do: mark the management, set the Google key and share the class files, say who teaches which class, then tell Vinh to start. The examples use class B1.9, main teacher cô Lan and assistant cô Mai: invented names; use the real class instead.

Every line in a grey box is typed in the **operations group** (the Zalo group with cô Hà, cô Hiền, Tri and the Linglot account). With or without Vietnamese accents both work, and Vinh also understands other wording.

Before this the machine runs, Zalo is connected and the operations group is chosen on the **Settings** page (see [Installation](installation.md)). If the machine is in test mode, ask Tri to switch that off; otherwise Vinh can write only to the test group.

## 1. Mark cô Hà and cô Hiền

Open the dashboard, **Settings** page, **People and roles**. The people listed are the members of the operations group.

1. Tick **is management** on cô Hà's row and on cô Hiền's. Only management may give Vinh orders.
2. In the **Owner** column, tick **has the last word** on cô Hà's row: when the two answer differently, Vinh follows cô Hà.
3. Press **Save roles**.

## 2. The Google key and the class files

1. Paste the Google service account's key into **Google service account (JSON)** on the **Settings** page (Tri does this, once for the whole centre).
2. Open the **Status** page. The **Google** line says whether the key works and shows Vinh's e-mail address. You can also ask Vinh "which address do I share the file with?".
3. Open the class's tracking file in Google Sheets, press Share and add that address as Editor.
4. Send Vinh the link:

   ```
   lớp B1.9 bảng tính https://docs.google.com/spreadsheets/d/…
   ```

Vinh reads the student list, the timetable and the homework from the file, and writes the plan and the marks into it. He never writes over a cell somebody else typed and never touches the tab THỬ NGHIỆM TRỢ GIẢNG. For a class without a file, tell him the timetable: "B1.9 học thứ 3, thứ 6 lúc 20h" (B1.9 meets Tuesday and Friday at 20:00).

## 3. Say who teaches

```
Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai
```

Vinh reads back the Zalo names he found so you can check them. When he finds nobody, or two people with the same name, he asks.

## 4. Vinh, start

```
Vinh bắt đầu đi
```

(or `Vinh start`.) Vinh asks back once, naming the work that will start and how many groups he will write to. Answer `ừ` (yes) and everything runs: lesson reminders, the weekly plan, asking for homework, taking it in, marking, telling the teachers whose work they mark by hand this week, the Friday and Monday tables, absent and late students, exams, fees, make-up lessons, answers to families. The **Monthly report** stays a draft.

- To try one class first: `Vinh bắt đầu với lớp B1.9 trước` (`start with B1.9`). The other classes still only get drafts; add one with "Vinh bắt đầu với lớp B2.2", or all of them with "Vinh bắt đầu đi".
- On the dashboard, the **Start** button on the **Features** page does exactly the same.
- To stop: `Vinh tạm nghỉ` (`Vinh pause`). Vinh goes back to drafting and drops the automatic messages still waiting.

Until you say this, Vinh only writes drafts, shown on the **Features** page.

## What you do not have to do

- **Confirm each group.** Vinh recognises groups with a plain name (`B1.9 NHÓM CHÍNH`, `GV B1.9`, `B1.9. Student name`) by himself when a teacher or somebody of the centre is in them. The really unclear ones he asks about in one message, at most once a week; meanwhile he writes nothing there.
- **Report each family.** Private groups are on from the start. For a family that does not want it: `ngừng nhắn nhà Khôi lớp B1.9`; to write again: `nhắn lại nhà Khôi lớp B1.9`.
- **Switch features on one by one, wait for a marking test, or approve the Monday table.** Marked pages go only to the teacher group, and the teacher looks at them before passing them on. The Monday table is shown to the teachers at 09:00 and posted at 11:00; if something is wrong, reply "sửa …" (correct) or "không" (no).

Announcements to a class and anything unusual are still read back once before they are sent.

## Stopping everything at once

If Vinh sends something wrong, press **Stop sending** on the **Status** page or type `dừng gửi` in the operations group; it works at once. Vinh then writes only to the operations group and by direct message to teachers and the management. To let him send again: **Let Vinh send again**, or `tiếp tục gửi`.

To stop only a part:

- One feature: **Features** page, press **off**.
- One family: `ngừng nhắn nhà Khôi lớp B1.9`.
- One group (the student left): `bỏ nhóm B1.9 Nguyễn An`; to take it back, `thêm nhóm B1.9 Nguyễn An`.

Everyday use: see [Using Linglot every day](daily-use.md).
