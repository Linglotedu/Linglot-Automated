# Going live

*Tiếng Việt: [Cho Vinh chạy thật](../huong-dan/bat-dau-chay-that.md)*

For the management. Needed first: the bot runs, Zalo is connected and the operations group is chosen ([server](../server.md)). Tri has switched test mode off; otherwise Vinh can write only to the test group.

The lines in grey boxes are only examples with invented names. Write in the **operations group** in your own words.

## 1. Mark the management

Open the dashboard, **Settings** page, **People and roles**:

1. Tick **is management** for each person who may give orders and approve messages.
2. In the **Owner** column, tick **has the last word** for one person: when two people answer differently, Vinh follows this one.
3. Press **Save roles**.

## 2. Share the class files

1. Tri pastes the Google key once for the whole centre: **Settings** page, "Other keys (optional)", box **Google service account (JSON)**.
2. The Google line on the **Status** page shows Vinh's e-mail address. Open the class file in Google Sheets, press Share and add that address as Editor.
3. Send Vinh the link:

   ```
   lớp B1.9 bảng tính https://docs.google.com/spreadsheets/d/…
   ```

Vinh reads the student list, the timetable and the homework from the file. For a class without a file, tell him the timetable.

## 3. Say who teaches

```
Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai
```

Vinh reads back the Zalo names he found so you can check them.

## 4. Tell Vinh to start

```
Vinh bắt đầu đi với lớp B1.9
```

Vinh looks at that class first, says what is still missing, then asks back once. Agree and everything runs for that class; other classes stay at drafts. If he already works for another class, what is kept at drafts stays at drafts. Name no class and every class starts. A 1-1 class goes by the learner's name: `Vinh bắt đầu với lớp kèm 1-1 Minh Anh`. The **Start** button on the **Features** page does the same.

Three things do not switch on by themselves: the **Monthly report**, the **Zoom attendance relay**, and any feature you switched off. To use them, switch them on, on the **Features** page.

If only the head and deputies may write in a class's main group, make the Linglot account a **deputy**. Otherwise nobody sees the tables and lesson reminders Vinh posts there.

You do not need to confirm groups with a plain name (`B1.9 NHÓM CHÍNH`, `GV B1.9`, `B1.9. Student name`), report each family, or switch features on one by one.

## When you want to stop

`Vinh tạm nghỉ` puts everything back to drafts. The next time you start, name the classes again. For one class only: `Vinh tạm nghỉ lớp B1.9`. Other ways to stop: [Stopping and switching off](daily-use.md#stopping-and-switching-off).
