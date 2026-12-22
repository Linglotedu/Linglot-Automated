# Asking for a fix or a new feature

*Tiếng Việt: [Nhờ sửa hoặc thêm tính năng cho bot](../huong-dan/yeu-cau-tinh-nang.md) (the Vietnamese guide is the main one)*

You do not need to know programming to get the bot changed. You ask a **programming assistant**: a program that can read and change the bot's code. It always reads the project's process file (AGENTS.md) first, so it follows the steps below.

## First: a setting, or does the bot need changing?

First check whether the bot already does it: [Daily use](daily-use.md) tells what Vinh does in each group and every fixed time of the week.

**You can do these yourself, right away:**

- Tell Vinh in the control group: who teaches which class, which group belongs to which class, which family was spoken to, something he should remember. Write naturally; Vinh understands the meaning.
- The **Features** page: turn a feature on or off, move it from "draft" to "automatic".
- The **Settings** page: people and roles, the AI key, the control group; **Advanced** → **Change settings** for times, numbers and message languages (how: [Daily use](daily-use.md)). A line the page only shows is for Tri to change.

**Ask the assistant, a small job:** reword a message the bot sends; change a default for every computer.

**Ask the assistant, a bigger job:** the bot does something new or differently. For the "core" (sending limits, approvals) the assistant stops and asks Tri.

## One-time preparation (Tri does this)

Tri installs the programming assistant on your computer, connects it to the bot's code and puts an icon on the desktop. The first time, Tri tries a small request with you.

## How to ask: copy this template

1. Open Notepad, copy the template below and fill in the blanks.
2. Double-click the programming assistant's icon, paste the template into the typing box (Ctrl+V), press Enter.
3. The assistant answers and asks you questions back.

If the screen looks strange or you are unsure what it asks, **stop**: send the filled-in template to Tri over Zalo.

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

## What the assistant will do

1. **Repeat the request** and wait for your confirmation. Anything unclear, it asks one question at a time.
2. **Check whether it is a setting.** If you can change it yourself, it shows you how and changes nothing.
3. **Find the rule** in the centre's rules. A new rule is written there first, with the date and who asked.
4. **Write the documentation, change the bot and test it**, including a simulated week (no real Zalo).
5. **Write a change note** in Vietnamese and English: it is the "Update notes" you read before an update.
6. **Publish it on GitHub** and check the new version was built; if the automatic checks fail, it fixes them first.
7. **Explain to you** what changed.

A new feature that writes to families or staff starts in **draft**: the bot only drafts and sends nothing to anyone. A request that changes what families receive, or that only cô Hà may decide, waits for her agreement.

## How you approve

You never read code:

1. **Before the work**: the assistant repeats your request; confirm, or say what is wrong.
2. **When the new version is out**: the computer updates itself that night; to update at once, see [Updates](updates.md).
3. **After a few days of drafts**: read the drafts on the **Features** page. All correct: move it to **automatic**; something wrong: ask the assistant to fix it.

Letting the bot send to a class's main group: the assistant only does it when cô Hà clearly agrees.

## When to message Tri

- The assistant says the change touches the "core".
- The automatic checks on GitHub are red and the assistant cannot fix them.
- You are not sure whether what you want is a setting or a change to the bot.

## What the assistant never does

- Sign in to the centre's Zalo, or send real messages outside the test group.
- Move a running feature to another mode: you do that on the dashboard.
- Put real student names, phone numbers, keys or passwords in the code: anyone can read the bot's code.
