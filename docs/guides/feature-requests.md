# Asking for a fix or a new feature

*Tiếng Việt: [Nhờ sửa hoặc thêm tính năng cho bot](../huong-dan/yeu-cau-tinh-nang.md) (the Vietnamese guide is the main one)*

You do not need to know programming to get the bot changed. You ask a **programming assistant**: an AI program that can read and change the bot's source code. It always reads the project's process file (AGENTS.md) first, so it follows the steps below.

## First: is it a setting, or does the bot need changing?

Some things you **can do yourself right away** on the dashboard, without asking anyone. Others need **a change to the bot**, and only then do you ask the assistant.

**Settings: you change them yourself; they apply at once, no update needed.**

1. Switch a feature on or off, or move it from "drafts" to "automatic": the **Features** page.
2. Make a new person part of the management: the **Settings** page, **People and roles**.
3. Enter a new AI key, or choose another group as the control group: the **Settings** page.
4. Change an existing time or number, for example post the morning message at 07:00 instead of 07:30: the **Settings** page, **Advanced**, the folded line **Change settings**, the folded line **Control room**, the row "Time of the morning message to the control group", then press **Save** (see [Using Linglot every day](daily-use.md)). Some settings are view-only on the page, for example "Announcements may go to" (allowing the classes' main groups): ask Tri to change those.
5. Choose the language of the bot's messages for each audience: the **Settings** page, **Advanced**, the folded line **Change settings**, the folded line **Language**.

**Changing content: ask the assistant; a small job.** Changing the wording of a message, or a default for every computer, without changing how the bot works.

1. Reword a message the bot sends (in Vietnamese, in English, or both).
2. Change a default time for every future installation too (not just this computer).

**Changing the bot: ask the assistant; a bigger job.** The bot does something new, or does something differently.

1. A new command, for example "remind class B1.7 of the lesson at 18:00 the day before".
2. The bot recognises a new style of Zalo group name.
3. Changing how the bot limits messages or how approvals work: this is the "core", and the assistant will stop and ask Tri.

## What the bot already does (Phase 1)

Before asking for more, check whether the bot already does it. The six Phase 1 features (how to switch them on: [Using Linglot every day](daily-use.md), section "Phase 1: the weekly rhythm"):

- **Class timetables**: lesson times, start date, breaks, GV, TA, Zoom link, the class spreadsheet. Changed with commands in the control group, no assistant needed.
- **Staff and heads of level**: who heads a level, who is staff, working hours. Changed with commands.
- **Teacher checks**: reminds the GV about the Zoom link and the lesson report, alerts the management when it is close.
- **Weekly plan**: asks about supplementary work, drafts the plan, the GV approves, posted on Sunday morning.
- **Homework and lesson reminders**: Saturday reminder and lesson reminders for new classes.
- **Tuesday staff meeting**: calls it, reminds, records excuses and who was absent or late.

To change the times or wording of these, or to add a new task, ask the assistant as below.

## One-time preparation (Tri does this)

Tri installs the programming assistant on the computer, connects it to the bot's source code, and puts an icon on the desktop. The first time, Tri sits with you and tries a small request so you get used to the screen. After that you can do it alone.

## How to ask: copy this template

1. Open Notepad (or Zalo, "My Cloud"), copy the template below and fill in the blanks.
2. Double-click the programming assistant's icon on the desktop.
3. Select the whole filled-in template, press Ctrl+C, click in the assistant's typing box, press Ctrl+V.
4. Press Enter. The assistant answers and asks you questions back.

If the screen looks strange, the assistant asks something you do not understand, or you are unsure, **stop there**: send the filled-in template to Tri over Zalo and he will do it.

Template:

```
Hello. I am <your name>, <your role, e.g. teacher of class B1.7> at the Linglot centre. Please read AGENTS.md and follow its process exactly.

What I want: <what the bot should do, in a sentence or two>
For whom: <management / teachers / parents / students, which class>
When: <what time, which day, or when something happens>
The message I want the bot to send (if any): "<wording>"
Based on rule: <the article of the centre's rules, if you know it>
Example: <one concrete situation>

Repeat my request back to me before you start, and ask me one question at a time.
When you are done, explain what changed, what I will see, and how to switch it on.
```

A filled-in example:

```
What I want: every Thursday evening the bot reminds class B1.7 to hand in their homework.
For whom: the main group of class B1.7.
When: Thursdays, 19:00.
The message I want the bot to send: "Remember to hand in Unit 5 homework before Saturday."
Based on rule: I don't remember which article.
Example: this week, Thursday 24/12.
```

## What the assistant will do

Following AGENTS.md, the assistant works through these steps:

1. **Repeats the request** in plain words and waits for your "yes, that's right". If anything is unclear, it asks, one question at a time.
2. **Checks whether it is a setting.** If you can change it yourself on the dashboard, the assistant shows you how and changes nothing.
3. **Finds the rule** in the centre's regulations. A new rule is written down there first, with the date and who asked for it.
4. **Writes the feature's document**: what it does, for whom, when, the exact messages the bot will send (in Vietnamese and English), who approves, what can go wrong, how to switch it off.
5. **Changes the bot and tests it**, including a simulated week on the computer (never the real Zalo).
6. **Writes a change note** in Vietnamese and then English. That note is the "Update notes" you read before pressing update.
7. **Publishes it on GitHub** (the website where Tri keeps the source code and the bot's releases) and checks that the new version was built. If the automatic checks fail, the assistant must fix that before anything else.
8. **Explains to you** what changed and what you will see.

A new feature that writes to families or staff always starts at the **drafts** level: during the first week the bot only writes drafts and sends nothing to anyone. A feature that only writes to the management (the control group, the test group, messages to the management, alerts) starts at **automatic**.

## How you approve

You never need to read code. You approve in three places:

1. **Before the work starts**: the assistant repeats your request. If it is right, answer "yes, that's right". If not, say what is wrong.
2. **When a new version is out**: open **Cập nhật Linglot** (Update Linglot), read the "Update notes" and press **Yes, update** (see [Updates](updates.md)).
3. **After a week of drafts**: open **Features** and read the new feature's drafts. If they have been right for several days in a row, move it up to **needs approval**, then **automatic**. If something is wrong, ask the assistant to fix it; the feature stays at drafts meanwhile.

Letting the bot send to the classes' main groups (ending the trial phase) is special: the assistant only does it when cô Hà says clearly that she agrees to send to the main groups.

## When to message Tri

- The assistant says the request touches the "core" and Tri needs to look at it.
- The assistant reports that the automatic checks (CI: GitHub runs thousands of tests whenever the code changes; "red" means some did not pass) are red and it cannot fix them.
- You are not sure whether what you want is a setting or a change to the bot.

## What the assistant never does

- Signs in to the centre's Zalo, or sends real messages anywhere other than the test group.
- Switches a running feature to another level by itself: you do that on the dashboard.
- Writes real student names, phone numbers, keys or passwords into the source code: anyone can read the bot's source code.
