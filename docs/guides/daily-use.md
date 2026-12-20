# Using Linglot every day

*Tiếng Việt: [Dùng Linglot hằng ngày](../huong-dan/su-dung.md) (the Vietnamese guide is the main one)*

This guide covers the daily routine: checking the dashboard, giving the bot commands in the control group, reading the morning message, answering #G and #A codes, and reviewing drafts.

All names of people and classes in the examples are made up.

**Two languages.** Every message the bot sends to the control group, the test group and staff, as well as Telegram and e-mail alerts, has the Vietnamese first, a blank line, then the English, in one message. Messages to students and parents are in Vietnamese only. To change this, see **Language** under "The Settings page" below. The examples here show messages as the bot sends them with the default settings.

## Opening the dashboard

Double-click the **Bảng điều khiển Linglot** (Linglot dashboard) icon on the desktop. The page opens in the browser and only works on the computer the bot is installed on.

Along the top is a blue menu with five buttons: **Status**, **Zalo**, **Features**, **Settings**, **Maintenance**. In the top right corner you can pick the page's language with **Tiếng Việt · English · Song ngữ**:

- **Song ngữ** (bilingual, the default): every Vietnamese text has the English in smaller grey type right under it.
- **Tiếng Việt**: Vietnamese only.
- **English**: English only.

Each browser remembers its own choice; it changes nothing in the bot itself.

If the browser says "An access code is needed. Open the dashboard with the icon on the desktop.", close the page and open it again from the icon (do not type the address by hand).

## The Status page

This is the first page. The bold line at the top sums things up:

- "Everything is running well."
- "Everything runs; 1 thing needs attention."
- "1 thing needs dealing with."

Below it, the **Needs someone** part shows only when something needs doing: one large box per item, red ones first. The **Working well** part is a compact list, one line per item. Each box or line starts with a mark:

- ✔ (green): fine.
- ⚠ (yellow): needs attention.
- ✖ (red): an error to deal with.
- – (grey): for information only.

The items are: Zalo (connected or not), AI (key present or not), Telegram alerts, Google (not used in this phase), Queue (how many messages are waiting, how many drafts), Last message sent, Backup and Version. Every box under **Needs someone** has a **"What to do: …"** line, and usually a button named after the page to open (for example "Open Settings", "Open Maintenance") that takes you straight there.

The **Waiting** part shows what the bot is waiting for or about to do: the #A codes nobody has approved yet, broadcasts in progress (how many groups they have reached), and a "Sending is stopped" line if someone typed "stop sending"; when there is none it says "Nothing is waiting…". Messages held for the morning are shown by the "Status" command in the control group.

At the bottom is the **Groups to confirm** table: Zalo groups whose kind and class the bot guessed but nobody has confirmed yet.

![The Status page: what needs someone first, then what is working well](../images/dashboard-status.png)

## The Features page and drafts

Each feature has its own box: its name ("Group registry", "Control room", "Automatic maintenance"), a line on what it does, its current level, and four buttons:

- **off**: does nothing.
- **drafts**: only writes drafts for us to look at; sends nothing to Zalo.
- **needs approval**: writes the message, then asks the management to approve before sending.
- **automatic**: does the work and sends by itself, without asking.

The button in use says "(in use)". Features that only write to the management (the control group, the test group, messages to the management, Telegram alerts) start at **automatic**. Features that write to families or staff start at **drafts**: move those up one step at a time, drafts, then needs approval, then automatic.

To change a level:

1. Press the level you want in that feature's box.
2. If you chose **automatic**, the page asks "Switch … to automatic?". Press **Yes, switch to automatic**, or **No, go back**.
3. The page confirms "“…” is now set to “…”."

**Drafts.** Under each box is a line "… drafts (the 5 newest shown)". Click it to open a table: **When**, **Group**, **Draft text**. This is what the bot *would* send at the automatic level. Read the drafts every day during the first week, and only move up once they have been right for several days in a row.

![The Features page](../images/dashboard-features.png)

Right after installation, "Control room", "Group registry" and "Automatic maintenance" are at **automatic**, because they only write to the management: type "status" in the control group and the bot answers at once. Sending an announcement still needs the management's approval (#A), goes to the test group only during the trial, and waits for the end of quiet hours. A feature that writes to families or staff starts at **drafts**.

## The Settings page: changing a setting

In the **Advanced** part (at the end of the Settings page), the folded line **Change settings** lists the settings you can see, one folded line per area (for example "Control room", "Sending queue", "Automatic update", "Language"). Each row of a table has the setting's name (for example "Time of the morning message to the control group"), a value box with a **Save** button, and the default value.

There are three kinds of row:

- Ordinary rows (message times, the update time, how many days to keep data, message languages…): change the value and press **Save**.
- Sending limits and quiet hours: besides the value there is a box "Type CHANGE (or THAY DOI) to confirm". These limits keep the Zalo account safe: only change them when Tri agrees.
- Rows marked "View only: ask Tri to change it." (for example storing parents' message text, where announcements may go, the AI providers): look only, and ask Tri.

1. Click the folded line of the area to open its table.
2. Change the value. For a time, pick the hour and minutes; for on/off, choose **on** or **off**. For a limit, also type `CHANGE` (or `THAY DOI`) in the confirmation box.
3. Press **Save** on that same row.
4. The page confirms "… saved." and the setting applies at once. If the value is wrong, a red message says "… not a valid value …" and nothing is saved.

Changed settings appear under **Settings changed on this computer**, each with a **Reset** button to go back to the default. For sending limits and quiet hours, **Reset** also needs `CHANGE` (or `THAY DOI`). Rows marked "Tri changes this one." have no button: Tri resets those. Every change and reset is listed under **History of setting changes** (when, the value before and after). If unsure, ask Tri before changing anything.

### Message languages

The folded line **Language** has three rows, one per audience:

- messages to the control group, the test group, Telegram and e-mail (default **Bilingual**);
- messages to staff (default **Bilingual**);
- messages to students and parents (default **Vietnamese**).

Each row offers **Vietnamese**, **English** or **Bilingual (Vietnamese first, then English)**. Press **Save** on that row; messages sent after that use the new language. Your own words (for example the text of an announcement) are always sent exactly as you typed them, never translated.

## Giving Vinh commands in the control group

The Zalo account "Linglot" is shared with Vinh, a staff member: its automated side answers on his behalf and speaks as Vinh (parents and students do not read this guide). In this guide, "the account" means that automated side.

The control group is the Zalo group chosen on the Settings page ("Control group"). Commands also work in the test group, or in a direct message to the Linglot account. Only people in the **management** can use them. Accents and capitals do not matter, and every command can be typed in English too (see the table).

In any other group the bot does not answer commands.

| To… | Type in Vietnamese | Type in English |
|---|---|---|
| See how the bot is doing | `Trạng thái` or `Tình hình bot` | `Status` or `Bot status` |
| See what was sent | `Đã gửi gì hôm nay` (add `lớp B1.7` if you like) | `What was sent today` (add `class B1.7`) |
| See this month's AI spending | `Chi phí AI tháng này` | `AI spending this month` |
| Send an announcement | `Gửi các nhóm B1.7, B2.2: nội dung` | `Send to groups B1.7, B2.2: message` |
| Drop a held message | `Hủy tin giữ` | `Cancel held` |
| Stop at once everything the bot is sending | `Dừng gửi` | `Stop sending` |
| Let the bot send again after a stop | `Tiếp tục gửi` | `Resume sending` |
| See what the bot can do | `Hướng dẫn` or `Giúp` | `Help` |
| Re-read the group list | `Đồng bộ nhóm` | `Sync groups` |
| See groups waiting for confirmation | `Nhóm chưa khớp` | `Unmatched groups` |

### Small typos are fine

A correctly typed command always works, whether or not you call Vinh. When you **call Vinh** (start with "Vinh …" or "Linglot …", tag @Linglot, or write to it directly), the account also understands a command typed without accents, with one wrong letter in a long word, with two words swapped, or with Telex/VNI leftovers when the Vietnamese keyboard was off (`Linglot trangj thais` or `Linglot tra5ng tha1i` still mean "Trạng thái"):

- A command that only **shows** something (status, what was sent, help, unmatched groups) runs at once when you typed the whole command and the bot is sure.
- When the bot is not sure, it asks. For example, if you type `Linglot tình hình`:

  ```
  Ý cô là “Trạng thái”? Trả lời 'đúng'.

  Did you mean “Status”? Reply 'correct'.
  ```

  Reply `correct` (or `đúng`, `dạ đúng`, `đúng rồi`) within 10 minutes and the bot does it. Only the person who typed the command can answer that question. Do not answer "ok" or "yes": those words are for approvals (#A). A message with only "dạ", "vâng", "cô ơi" or an emoji leaves the question open; a message that says something else (for example "không", "thôi", another command) closes it. If you address the bot with "correct" after the question has closed, it says "That “Did you mean…?” question has closed. Please type the command again." While an approval is waiting for you in the group, the bot does not ask; it only shows how to type the command.
- A command that **sends, cancels or changes** something never runs on a guess. The bot only shows how to type it. For example, `Linglot huy tin giuu` gets:

  ```
  Ý cô là “Hủy tin giữ”? Lệnh này cần gõ đúng mẫu, ví dụ:
  hủy tin giữ

  Did you mean “Cancel held”? This command must be typed exactly, for example:
  cancel held
  ```

- If you address the bot ("Linglot …") and it does not understand, it suggests the 2–3 closest commands with examples.

Messages that do not call Vinh and are not exactly a command (ordinary chat in the group, even something close to a command such as "tình hình") get no typo help; the AI part below answers them only when they are plainly a command.

### Writing naturally works too

If you do not remember a command, just write as you would to Vinh, with or without accents, in Vietnamese or English. The account uses AI (the fast, cheap tier) to work out which command you mean, then does exactly what that command does. For example:

| You write | Understood as |
|---|---|
| `Vinh ơi hôm nay gửi mấy tin rồi` | What was sent today |
| `vinh oi may chay on k` | Status |
| `cô nhờ Vinh check giúp tình hình nhé` | Status |
| `@Linglot nhắn lớp B1.7 với B2.2 là Mai cả lớp nghỉ học nhé` | Send to groups B1.7, B2.2: Mai cả lớp nghỉ học nhé |
| `Vinh tạm dừng hết đi` | Stop sending |
| `how's everything running?` (direct message) | Status |

A command typed exactly still runs at once, without AI. The AI is asked only when a message matches no command.

**Commands that only show something** (status, what was sent, help, unmatched groups): when the AI is sure (0.85 or more) they run at once; when it is fairly sure (0.6 to 0.85) the account asks "Did you mean “Status”? Reply 'correct'."

**Commands that send, cancel, stop or change something never run on their own.** The account reads back the exact command it understood and waits:

```
You want:
send to groups B1.7, B2.2: Mai cả lớp nghỉ học nhé
Reply 'correct' to do it.
```

It runs only when the same person replies `correct` (or `đúng`, `dạ đúng`, `đúng rồi`; "phải", "chính xác" or "right" do not count) within 10 minutes, and then exactly like a typed command: an announcement still needs its #A approval, and the trial phase still sends to the test group only. Someone else's "correct" does nothing. The words to send are always taken verbatim from what you wrote, never corrected or translated; if the AI cannot cut them out exactly, the account only shows how to type the command.

**What counts as talking to Vinh.** A message that tags @Linglot, replies to one of Vinh's messages, a direct message, or a message with "Vinh" or "Linglot" anywhere in it. Vinh is also a city, so the AI judges whether the message speaks to Vinh: "Vinh hôm nay mưa to quá" or "lớp ở Vinh hay online" get silence. In the control group an untagged message that is plainly a read-only command (for example "hôm nay gửi mấy tin rồi em") is answered too; to send, cancel or stop, tag or name Vinh; ordinary chat gets silence. The name follows the persona setting: after a rename the old name no longer calls the account. "Bot" is no longer a way to call it.

**When it does not understand.** If you tag it or write to it directly and it does not understand, it suggests the 2–3 closest commands (it asks once, never in a loop). Without the AI (no key, AI budget used up, AI failing or slower than 10 seconds) everything works as before: exact or nearly exact commands only. To switch this AI part off: **Settings**, "Understand commands written naturally (uses AI)".

**When Vinh writes himself.** The real Vinh uses this account on his phone too. For 10 minutes after Vinh types a message in a group or chat himself, the automated side does not answer there (he is handling it); read-only commands in the control group are still answered.

**"Are you a bot?"** If someone sincerely asks whether they are talking to a machine or a person, the automated side does not answer. It stays silent and raises an alert (Telegram, the morning message): "Someone asked whether the messages are automated. Please ask Vinh to answer in person: <group name>." so Vinh answers himself. "Who are you?" is still answered as Vinh.

**How the account speaks.** It speaks as Vinh: it says "em" (Vietnamese) or "I" and signs as Vinh, and never calls itself a bot. Change the name or the forms of address under **Settings**, scope "persona": the name ("Name of the staff member the Zalo account answers for") and the forms of address per reader: staff ("Pronoun used with staff and the management", default "em"; "How staff are addressed", default "anh/chị"), parents ("em" / "anh/chị") and students ("anh" / "em"). A staff member's own title (for example "cô") is set by Tri. While the account prepares an answer to someone who called it, Zalo shows "typing…".

### Asking how the bot is doing

Type:

```
Status
```

The bot answers (for example):

```
Máy chạy bình thường (phiên bản 2026.12.20-57).
Zalo: đã kết nối (Linglot).
Hàng đợi: 0 tin chờ gửi, 3 tin nháp.
Hôm nay đã gửi 5 tin.
Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm.

System is running normally (version 2026.12.20-57).
Zalo: connected (Linglot).
Queue: 0 message(s) waiting, 3 draft(s).
Sent today: 5 message(s).
Trial phase: messages go to the test group only.
```

"Bot status", "Trạng thái" or "Tình hình bot" work too.

When something is waiting, the bot adds a line for each, for example "Waiting for approval: #A3.", "1 broadcast held for the morning: 2 group(s), sending at 06:00 22/12.", "Broadcast in progress: 3/10 group(s) have received it." and "Sending is stopped (since 14:05 21/12)…". No such line means nothing is waiting.

### Asking what was sent today

Type `What was sent today`. The bot answers:

```
Hôm nay (21/12) em đã gửi 14 tin:
- trả lời lệnh: 9 tin
- xin duyệt: 5 tin

Today (21/12) I sent 14 messages:
- command replies: 9 messages
- approval requests: 5 messages
```

For one class, type `What was sent today class B1.7`. The bot only counts messages; it never repeats what they said.

### Sending an announcement to several groups

Type "Send to groups" (or "Gửi các nhóm"), the classes, a colon, then the message:

```
Send to groups B1.7, B2.2: Mai cả lớp nghỉ học.
```

Instead of class codes you can write "all main groups" (or "tất cả nhóm chính") or "test group" (or "thử nghiệm"). The message is sent exactly as you typed it, never translated.

1. The bot answers "I have put the preview in the control group, waiting for approval (#A1)." (under the Vietnamese).
2. In the control group the bot posts the preview:

   ```
   Xem trước tin gửi tới 2 nhóm:
   - B1.7 NHÓM CHÍNH
   - B2.2 NHÓM CHÍNH
   Nội dung:
   Mai cả lớp nghỉ học.

   Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm, nên dù được duyệt tin này cũng chưa được gửi đi.
   Trả lời "ok" kèm mã dưới đây để gửi, hoặc "không" để hủy.
   #A1

   Preview of the message to 2 group(s):
   - B1.7 NHÓM CHÍNH
   - B2.2 NHÓM CHÍNH
   Message:
   Mai cả lớp nghỉ học.

   Trial phase: messages go to the test group only, so even if approved this message will not be sent.
   Reply "ok" with the code below to send it, or "no" to cancel.
   #A1
   ```

3. Someone in the management approves it (see "Answering #A codes" below).
4. The bot sends to one group at a time, 15 to 40 seconds apart, and reports progress at most twice, for example "2/4 groups done, still sending." and then "Finished: 4/4 groups received the message." (each under its Vietnamese).

**Trial phase.** For now the bot may only send to the test group. If you address class groups, the preview still shows everything, but on approval the bot answers "Trial phase: messages go to the test group only. This message was not sent." To try it for real, type `Send to groups test group: The bot is testing this afternoon.`

**Late in the day.** Between 23:30 and 06:00 the bot sends nothing to groups with parents and students. If an approval comes too late, the bot says "There is not enough time to finish sending before 23:30, so I am holding the approved message and will start sending at 06:00. Type "cancel held" if it should not go out." To drop it, type `Cancel held`; the bot answers "Cancelled 1 held message(s)."

A previewed message cannot be edited. To change the wording, answer "no" to cancel it and type a new command.

**Emergency stop.** If something was approved by mistake, or the bot is sending something wrong, type `Stop sending` (no approval needed). The bot stops the running broadcast at once and holds every other message; it then writes only to the control group and in direct messages to the management. It answers, for example, "Sending stopped: the bot sends nothing more, except to the control group. - Broadcast stopped: 3/10 group(s) had received it." A stopped broadcast does not start again; to reach the remaining groups, type a new command. While sending is stopped, "Status" shows "Sending is stopped (since 14:05 21/12)…" and "Send to groups" is refused. To let the bot send again, type `Resume sending`; the bot asks for an approval with an #A code and sends again only once the management approves. The messages held during the stop then go out.

### Seeing what the bot can do

Type `Help` (or "Hướng dẫn", "Giúp"), or ask in plain words: "Vinh ơi em làm được gì?", "what can you do?". Vinh
lists what **the person asking** can do there (up to 6 tasks, one line each with an example), Vietnamese first:

```
Em giúp cô được những việc này:
…

Here is what I can do for you:
- Status: “status”
- What was sent today: “what was sent today”
- Send to groups: “send to groups B1.7: message”
…
Ask “help Status” for the details of one. Plain words work too.
```

Ask about one task (`help stop sending`, "how do I send a notice to a class?") and Vinh says what it does, the exact
wording, a natural example, what happens next (read-back waiting for "correct", an #A code the management approves)
and where it works. Teachers, assistants and other staff can ask too; each sees only what they may use. Features added
later appear in the guide by themselves.

### People outside the management

If someone without the right gives a command in the control group (and addresses Vinh), Vinh answers with one sentence
(in both languages): "I can only do this when the management asks. Please check with someone in the management." In
class and family groups Vinh does not answer anyone without the right. Rights follow the Zalo account, never the display
name: someone who renames themselves "Thu Hà" gets nothing. To give that person the right, open **Settings**, **People
and roles**. That part also lists people who still hold the management role but have left the control group (marked "no
longer in the control group"): untick and press **Save roles** to take the role away. Leaving the Zalo group does not
remove the role by itself.

### How Vinh behaves

Details: [how Vinh behaves](../design/2026-12-19-vinh-conduct.md).

- **The management may give commands anywhere**: the control group, a direct message, even a class or family group.
  In a group with parents Vinh still does it, but never reads the command back, shows an #A code or says anything
  internal in front of them: the details (the result, or the read-back waiting for "correct") come by direct message.
  Where Vinh may speak in that group, he says one line: "Dạ vâng ạ, em nhắn cô chi tiết nhé."
- **Teachers, assistants, staff**: give commands in the control group (or the staff group for their own class's work).
  Questions that only read are fine by direct message. Something that changes or sends, asked by direct message or in a
  class group, gets a gentle "Dạ anh/chị nhắn việc này trong nhóm chung giúp em nhé, để mọi người cùng nắm ạ."
- **Parents and students**: their messages are not commands. A message about fees, refunds, complaints, or heated words
  in a family group gets no answer from Vinh; an alert asks a person to reply. #A/#G codes never appear in family groups.
- **The switch that lets Vinh answer parents** (Phase 2): Settings, "Let Vinh answer parents and students in main,
  private and 1-1 groups", off by default, type CHANGE to switch it. Turn it on only once the draft answers look right.
  When on: in a confirmed private group, a parent's untagged question is answered after 10 minutes if no teacher has
  answered (scope "qa", the minutes can be changed); a message about fees, policy (changing class, deferring) or heated
  words just after Vinh answered gets one line, "Dạ em đã báo cô phụ trách liên hệ anh/chị ngay ạ.", and a person takes
  it from there. Switching it off makes Vinh silent again in every family group at once.
- **Tone**: easy-going with staff; polite and professional with parents; firm with students, with a light tease now and
  then, never about grades or weaknesses in front of others.

### Chatting with Vinh

Name Vinh, tag @Linglot or write to him directly to greet him, thank him or ask how he is ("cảm ơn Vinh nhé", "what are
you up to, Vinh?"): Vinh answers with one or two short, natural sentences, as a busy staff member (always in the middle
of some centre work, "I'll eat later"). Staff talking to each other in the control group without calling Vinh get no
reply from him.

- A question that needs information (a schedule, a fee, a grade, homework, a day off) that no command answers: Vinh only
  says "Let me check and get back to you" and posts an alert in the control group so a person answers. Vinh never makes
  up information or promises anything (refunds, schedule changes, days off).
- Vinh does not chat when the real person typed in that conversation in the last 10 minutes, while sending is stopped,
  in quiet hours towards parents, or when the AI is unavailable. Per chat: at most one line every 2 minutes and 20 a day.
- For now Vinh chats only in the control group, the test group and staff direct messages; class and family groups follow
  with the parent-facing features.
- To switch it off or adjust it: **Settings**, scope **chat** ("Vinh makes small talk", time between two lines, lines per
  day, longest reply).

## Answering #A codes (approvals)

Everything that needs approval gets a code such as **#A1** or **#A2**. In the group you approve in one of three ways:

1. Type the code with ok: `#A1 ok`
2. Reply to (quote) the preview message and type `ok`.
3. React to the preview itself with 👍. This way is only for someone else in the management: a 👍 from the person who gave the command does not count, and neither does a 👍 on another message (for example the "waiting for approval (#A1)" one). The bot then says once how to approve.

The bot answers "Đã duyệt #A1." / "#A1 approved." and starts.

- Words that approve: ok, oke, okay, yes, approve, đồng ý, duyệt, chuẩn, 👍.
- Words that reject: không, no, reject, từ chối, hủy, cancel. For example `#A1 no`. The bot answers "#A1 was rejected."
- The bot's name, an @Linglot mention and polite words around the approval word are fine: `@Linglot #A1 ok ạ`, `dạ #A1 đồng ý`, `#A1 ok nhé cô` all approve.
- Anything else, such as "#A1 ok but change the time", "#A1 ok à" or "#A1 yess", is **not** an approval: the word must be exactly one of the list above. The bot answers "#A1 is not approved yet. Type '#A1 ok' to approve or '#A1 no' to reject."
- A bare "ok" in a group does not tell the bot which request you mean, so always add the code or quote the message.
- After 24 hours without an answer, the bot says "#A1 expired; nothing was sent."
- An approval that arrives after the deadline (even a few seconds late) does not count: the bot answers "#A1 expired at …, so this answer does not count; nothing was sent or changed." and says to type the command again if it is still needed.
- Answer an #A code only in the group that got the preview (usually the control group) or in a direct message to the bot. A code typed in another group, a class group for example, does nothing and the bot does not answer there.

## Answering #G codes (confirming groups)

Every day at 18:00, if there are Zalo groups the bot is unsure about, it posts one message in the control group with at most 10 items:

```
Linglot cần xác nhận 2 nhóm:
…

Linglot needs 2 group(s) confirmed:
#G7 group "B2.2. Minh Hiền" → Phạm Minh Hiền (B2.2)? Reply #G7 correct / #G7 wrong / #G7 is <name>
#G8 group "B2.2. Mi An" matches no student in class B2.2. Reply #G8 is <name>
```

Answer each code, on one line or in one message each, in English or Vietnamese:

- `#G7 correct` (or `#G7 đúng`): yes, it is that student's private group. The bot answers "Noted #G7: the group "B2.2. Minh Hiền" belongs to Phạm Minh Hiền (B2.2)."
- `#G7 wrong` (or `sai`): not that student.
- `#G8 is Trần Mi An` (or `#G8 là Trần Mi An`): name the right student.
- `#G8 not a private group` (or `không phải nhóm riêng`): this group is nobody's private group.
- A student left the class: `#G10 keep` / `giữ` or `#G10 close` / `đóng` (closed means the bot sends nothing to that group).
- A group was renamed to another class: `#G11 correct` (the student moved class) or `#G11 wrong` (keep the old class).

The bot never writes to a family through a private group that nobody has confirmed.

To see the groups still waiting, type `Unmatched groups`. To make the bot re-read the Zalo group list now, type `Sync groups`; it answers for example "Synced 40 groups: 1 new, 0 renamed, 0 the bot is no longer in." (under the Vietnamese).

If "Group registry" is moved down to the drafts level, #G answers have no effect.

## Reading the morning message

Every morning at 07:30 the bot posts one message in the control group, for example:

```
Tin buổi sáng của Linglot, 21/12
…

Linglot morning message, 21/12
System is running normally; Zalo connected.
Sent yesterday: 12 message(s).
Drafts yesterday: 30
- group registry: 30 messages
3 group(s) still need someone to confirm them.
Alerts since last time:
- The computer's clock is wrong
New members in the control room (no rights given yet):
- Cô Lan
```

How to read it:

- **System / Zalo**: whether the system runs normally and Zalo is connected.
- **Sent yesterday**: the real messages sent.
- **Drafts yesterday**: what the bot wrote but did not send, per feature. See the details on the **Features** page.
- **Groups still to confirm**: answer the #G codes at 18:00.
- **Alerts since last time**: what happened since the previous morning (the bot stopped, a scheduled job was skipped…). A line starting with "Serious:" ("Nghiêm trọng:" in Vietnamese) is a major problem already sent to Tri on Telegram; if Tri has not been in touch, tell Tri. See the details under **Maintenance**, "Recent errors and alerts".
- **New members in the control room**: people who joined the control group and have no rights yet. If they are management, give them the right under **Settings**.

However much happens, there is only one morning message. If "Control room" is moved down to the drafts level, the morning message is only a draft too.

## Phase 1: the weekly rhythm

Phase 1 adds six features for each class's week. All six start at **drafts**, and the bot never changes a level by itself (you press the button on the **Features** page, as described above). Names and classes in the examples are made up.

| Feature (name on the Features page) | What it does |
|---|---|
| **Class timetables** | Keeps each class's timetable: lesson times, start date, breaks, GV, TA, lesson link, spreadsheet. Every night it prepares the lessons of the next 14 days. It only keeps data and sends nothing out. |
| **Staff and heads of level** | Keeps who heads which level, who is staff and each person's working hours; every morning at 08:00 it notes who has not received the bot's private messages. It only keeps data. |
| **Teacher checks** | When a lesson is near and the main group has no lesson link, it messages the GV privately (15 minutes before) and alerts the management (5 minutes before); after a lesson it messages the GV if there is no lesson report, or if the report is incomplete; the next morning it asks the GV whether the bot should fill in the class spreadsheet. |
| **Weekly plan** | On Thursday it asks the GV about supplementary work, on Saturday it drafts the weekly plan and asks the GV to approve it, and on Sunday morning it posts it in the main group (before 10:00). |
| **Homework and lesson reminders** | On Saturday afternoon it reminds the main group of the homework deadline; for a new class (first 4 weeks) it reminds of the lesson the evening before and 1 hour before. |
| **Tuesday staff meeting** | The management types one sentence to call the 21:30 meeting on Tuesday evening; the bot posts the notice, reminds twice, records excuses and who was absent or late (facts only, no amounts). |

Each feature has a full description in the `docs/features/` folder (for Tri and the assistant). The levels work as in "The Features page and drafts": **off**, **drafts** (only prepares, for you to read), **needs approval** (asks the management or the teacher before sending), **automatic**. **Weekly plan** goes only up to **needs approval**: supplementary work teaches content, so the GV must always approve it.

### Entering a class into the bot

Do this in the control group, with commands. For each command the bot shows a preview and the management replies "ok" with the #A code before anything is saved (see "Answering #A codes"); while **Class timetables** is at drafts, the bot only shows the preview and **saves nothing**, so first switch **Class timetables** and **Staff and heads of level** to **needs approval**. These two only keep data and send nothing to Zalo, so it is safe to switch them on first.

Every command can be typed with or without accents, in Vietnamese or English, and small typos are understood or asked about. A command that changes data never runs on a guess: if it is not clear enough, the bot gives the exact pattern to type again. For a new class, type in this order:

1. Lesson times (this also creates the class): `B1.7 moves to Tue, Thu at 19:30 from next week`
2. Start date: `B2.2 starts on 4/1`
3. Teacher: `B2.2 teacher is Ms Lan`
4. TA: `B2.2 TA is bot`
5. lesson link: `B2.2 lesson link https://zoom.us/j/…`
6. The class spreadsheet: `B2.2 sheet <spreadsheet link>`

More timetable commands:

- Show the timetable: `timetable B2.2`
- One lesson off: `B1.7 no class this Thursday`
- A break: `B2.2 break from 24/12 to 31/12`

For staff:

- Head of a level: `head of B2 is Ms Hanh`; remove: `remove head of B2 Ms Hanh`
- Add or remove a staff member: `add staff Ms Lan`, `remove staff Ms Lan`
- Working hours: `working hours of Ms Lan 8:00-21:00`
- Show the list: `staff list class B2.2`

For the Tuesday staff meeting (only the management types these):

- Call it: `call the Tuesday meeting`
- Cancel it: `cancel the meeting`
- After the meeting, record who was absent or late: `meeting: absent Lan, Minh; late Hanh`

Typing the same command again changes nothing more; if one was wrong, type the right one and the new one replaces it. A class with no GV gets no weekly plan: the bot tells the management instead.

### The order to switch features on

One step at a time; at each step read the **drafts** (Features page, under the feature's box) for a few days before the next step:

1. **Class timetables** and **Staff and heads of level**: go to **needs approval** first, because they only keep data. Enter the classes as above and check with `timetable B2.2`.
2. **Teacher checks**: leave at **drafts** for a week to see when the bot would message GVs and alert the management; when right, move to **needs approval**, then **automatic**.
3. **Weekly plan**: move to **needs approval** (the highest level for this feature). The plan and supplementary work always go through the GV.
4. **Homework and lesson reminders**: **drafts** for a week, then **needs approval** (the management approves each reminder), then **automatic**.
5. **Tuesday staff meeting**: last, because the management types the call each week.

With no class entered, the features above have nothing to do, so switching them on first sends nothing. Once on, the bot writes to a class's main group only when that class has **exactly one** main group; with none or several it posts nothing for that class and tells the management (once per class per day) which group needs fixing.

### How the GV approves the weekly plan

When **Weekly plan** is at **needs approval**:

1. **Thursday 20:00**: the bot messages the GV privately and asks about supplementary work for next week. The GV sends the bot the text, photos or files, or replies "none". A GV with two classes writes the class first ("B2.2: …").
2. **Saturday 18:00**: the bot drafts the weekly plan and messages the GV to ask for approval (with an #A code).
3. The GV replies **"ok"** (with the #A code of that message) and the plan is approved. To change something, the GV writes what to change, for example "move the K12 deadline to Thursday"; the bot drafts again and asks once more (three corrections at most).
4. **Sunday 08:00**: the approved plan is posted in the main group with the supplementary work the GV sent. **The deadline is 10:00**: an "ok" after 10:00 posts nothing (the GV or the management can still post by hand). If the GV has not approved, the bot reminds at 09:00 and at 09:30 asks the management whether to post the plan without supplementary work.

If a person from the class team (GV, TA, management) already posted "KẾ HOẠCH TUẦN" or reminded the homework deadline in the main group, the bot does not post or remind that again.

### What each level does for the Phase 1 features

- **Drafts**: only prepares; sends nothing and writes nothing to a spreadsheet. Drafts show on the Features page. The timetable and staff commands only show a preview while at drafts; they save nothing.
- **Needs approval**: the bot asks the person with the right (the management in the control room, or the GV in a private message for the weekly plan) before sending or writing.
- **Automatic**: the bot does it on time. A step whose closing time passed (for example the bot was off from 16:59 to 17:03 on Saturday for the deadline reminder) is **skipped, never done late**; skipped steps are named in the next morning message ("Steps skipped while the machine was off:").

### Switching a feature off

On the **Features** page press **off** in the feature's box; it takes effect at once. Messages already sent cannot be taken back, but those not yet sent are dropped. To stop everything the bot is sending in a hurry, type `stop sending` in the control group. Class, timetable and staff data are kept while a feature is off.

## Phase 2: homework tracking and conversations

Phase 2 lets Vinh receive homework, nudge, post the Friday progress table and the Monday stats, and answer parents, students and teachers in natural language, from real data. All eight new features start at **drafts**; the bot never changes a level by itself. Names and classes in the examples are made up.

| Feature (name on the Features page) | What it does |
|---|---|
| **Homework received** | Photos a student sends to the family's private group become received work for the right assignment of the week; Vinh puts 👍 on the first message and writes nothing. Work after the Saturday-night deadline is recorded as late. |
| **Homework scores** | Reads K12 and Shadowing result screenshots for the score; teachers type other scores (`Shadowing B2.2: Minh 95, An 80`). Scores are used only for the Monday stats; families see them only once the stats are posted. |
| **Homework nudges** | On Tuesday and Thursday evening (19:00) and Saturday afternoon (17:00) it privately nudges students who still miss work due soon, in the family's private group. Teachers ask "remind B2.2 to hand in" or pause nudges for a sick student. |
| **Friday progress table** | At 19:00 on Friday it prepares the class's ✅/❌ table (no scores); the GV approves it by private message and it is posted in the main group. |
| **Weekly homework stats** | Closes the week at 21:00 on Sunday; at 08:00 on Monday it sends the GV the THỐNG KÊ draft to approve; once approved it is posted in the main group, each K12 "Rất tốt" student gets private praise, and the numbers go to the class spreadsheet. The posting deadline is 12:00 on Monday. |
| **Family messages to the teachers** | A family says a child is ill, gives a reason for late work, asks for more time or says the child did hand in: Vinh records it, tells the class's TA and GV, and answers the family in one line. A question Vinh has no data for goes to a teacher and the answer is passed back word for word. A parent's question nobody answered within 2 working hours is flagged to the teachers. |
| **Answers to families** | Answers parents and students from data: what the child still has to hand in, the coming lessons, the weekly plan, how to hand in, scores in posted stats. |
| **Class insight and pre-class brief** | Teachers ask "how is my class this week?" about their own class; heads of level and the management also ask "which classes are behind?" (every class at once is theirs only); 30 minutes before each lesson the GV gets a note about the class by private message; the morning message adds late work with the reason the family gave. |

Each feature has a full description in the `docs/features/` folder (for Tri and the assistant).

### Before switching on

- **Confirm the families' private groups.** Vinh writes, reacts and answers only in a private group that a person confirmed for the right class and student (answer the #G codes at 18:00, see "Answering #G codes"). In a group nobody confirmed, Vinh only records work for tracking and says nothing.
- **The family switch.** Settings, "Edit a setting": "Let Vinh answer parents and students in main, private and 1-1 groups". While it is off, Vinh says nothing to families, even with the features on. Changing it needs the typed word CHANGE.
- **The teachers' group.** By default Vinh does not answer in the teachers' group; teachers ask Vinh by private message. To have Vinh answer in the teachers' group, ask Tri (it is Tri's setting).

### The order to switch features on

One step at a time; at each step read the **drafts** (Features page) for a few days before the next step:

1. **Homework received** and **Homework scores**: **drafts** for a week (see which messages Vinh would put 👍 on and which assignment each photo goes to), then **automatic**. These two write nothing to families, only 👍 (and one line when a photo is too blurry).
2. **Class insight and pre-class brief**: it only talks to teachers and the management, so it can go to **automatic** early.
3. **Family messages to the teachers**, then **Answers to families**: switch the family switch on first, leave them at **drafts** for a few days and read the replies Vinh would give; when right, move to **automatic**.
4. **Homework nudges**: **drafts** for a week, then **needs approval** (the GV approves each round's list), then **automatic**.
5. **Friday progress table** and **Weekly homework stats**: **drafts** for a week, then **needs approval**. That is the highest level for these two: what is posted in the main group always has the GV's approval.

### What parents and students see

- **When handing in**: a 👍 on the photo message, no text. A photo Vinh cannot read: "Ảnh bài vừa gửi em chưa xem rõ được. Em chụp lại rõ hơn (đủ sáng, thẳng trang) rồi gửi vào đây giúp anh nhé." ("I could not read the homework photos just sent. Please take them again (good light, the page straight) and send them here."). Work sent to the class group by mistake: also just 👍.
- **Private nudges** (Tuesday and Thursday evening, Saturday afternoon, in the private group): "Hiền ơi, em còn thiếu K12 (hạn thứ 5, 24/12) nhé. Làm xong em chụp bài gửi vào nhóm này nha." ("Hiền, you still have to hand in K12 (due Thursday 24/12)…"). No assignment is nudged again within 48 hours; a student whose nudges are paused, or whose family just reported an absence or a reason (48 hours), is not nudged.
- **Friday 19:00** (after the GV approves), in the main group: the table "Tiến độ nộp bài lớp B2.2, tuần 21/12–27/12" with ✅ handed in, ❌ not yet, – on leave or given more time; no scores.
- **Monday** (after the GV approves, before 12:00), in the main group: "THỐNG KÊ BÀI TẬP TUẦN …" with scores and K12 levels; each K12 "Rất tốt" student gets one private praise message in the family's group, with numbers from the data.
- **When asking** in the private group: a question Vinh can answer (what is missing, lessons, the weekly plan, how to hand in, posted scores) is answered after 10 minutes unless a teacher answered first; tagging Vinh gets an answer at once. A question about another student: Vinh says nothing about that student (each student's information goes only to their own family's private group). A question about one's own child in the class group is answered in the family's private group.
- **When telling** Vinh the child is ill, a reason for late work, a request for more time, or that the child did hand in: one line, "Dạ em đã ghi lại và báo thầy cô của lớp rồi ạ." ("I have noted it and let the class's teachers know.") or "em nhờ thầy cô kiểm tra lại ngay" ("I have asked the class's teacher to check again right away"). Vinh never grants leave or more time and never counts work as on time: the teacher decides.
- **Fees, changing class, complaints, rude words**: Vinh does not answer the content. In the private group there is one line, "Dạ em đã báo cô phụ trách liên hệ anh chị ngay ạ." ("I have asked the person in charge to get back to you right away.") (for a complaint only when Vinh was just talking in that group), and the management gets an alert; in the class group Vinh stays silent.
- **At night** (21:30–07:00) Vinh starts nothing; he only answers a question a family has just asked.

### How the GV approves the Friday table and the Monday stats

When the two features are at **needs approval**:

1. **Friday, 19:00**: Vinh privately sends the GV the progress table with an #A code. The GV replies **"ok"** (with the code) and the table is posted at once in the main group, with work received while waiting already ✅. If the TA or GV already posted a table in the main group, Vinh does not post one.
2. **Monday, 08:00**: Vinh privately sends the GV last week's THỐNG KÊ draft (an * marks Vinh's own proposal for the notebook). The GV replies **"ok"** and it is posted at once. To change something: "sửa K12 của An thành Hoàn thành" ("change An's K12 to Hoàn thành"); Vinh drafts again and asks once more (three corrections at most); the old draft's code no longer works.
3. At **11:00** without an approval Vinh reminds the GV; at **11:45** Vinh asks the management in the control group whether to post that draft; **12:00** is the deadline: after it nobody can approve, Vinh posts nothing, and a fact is recorded for the GV (Điều 19 b). Teachers can still post by hand.

Teachers ask Vinh in natural language, by private message: "B2.2 ai chưa nộp workbook?" ("who in B2.2 has not handed in the workbook?"), "Vinh nhắc lớp B2.2 nộp bài giúp chị" ("Vinh, remind B2.2 to hand in"), "Tuần này Minh ốm, đừng nhắc bạn" ("Minh is ill this week, don't nudge him"), "Cho Minh nộp đến chủ nhật" ("let Minh hand in by Sunday"), "Phụ huynh nào đang chờ trả lời?" ("which parents are waiting for an answer?"), "Lớp mình tuần này thế nào?" ("how is my class this week?"), "Hướng dẫn" ("help"). A teacher with one class need not name it; a teacher with several classes names the class ("Lớp B2.2 tuần này thế nào?"). Anything that sends or changes data is read back and waits for "đúng" ("correct"). Heads of level ask by private message or in the teachers' group: "Các lớp B2 tuần này nộp bài thế nào?" ("how are the B2 classes doing with homework?"). The management asks in the control group: "Lớp nào đang chậm?" ("which classes are behind?"), "Tuần này ổn không Vinh?" ("how is the week?"), "Cô Lan tuần này duyệt thống kê chưa?" ("has Ms Lan approved the stats this week?").

### What each level does for the Phase 2 features

- **Drafts**: only prepares; nothing reaches Zalo: no 👍, no message to families, no spreadsheet write. Drafts show on the Features page.
- **Needs approval**: what goes to the main group waits for the GV's approval (the Friday table, the Monday stats, each nudge round's list).
- **Automatic**: Vinh does it on time. A step whose closing time passed while the machine was off is **skipped, never done late**, and named in the morning message.

To stop every message to families at once: switch the family switch off (Settings), or type `stop sending` in the control group to stop everything the bot is sending.

## Phase 3: grading

Phase 3 lets Vinh grade Workbook homework the way a careful teaching assistant would, in classes whose assistant is Vinh: he keeps each book page's answer key (the teacher sends it once), reads the students' photos, scores in code against the key, writes a short comment, marks the page in red, and gives the week's work to the class's GV to approve. **Nothing goes back to a student until the GV approved it**, throughout this phase. Both new features start at **drafts**. Names and classes in the examples are made up.

| Feature (name on the Features page) | What it does |
|---|---|
| **Answer keys for grading** | The GV sends a photo of the answer page from the teacher's book ("Đáp án trang 24 sách B2 nhé") or types the key; Vinh reads it back as a numbered list and stores it when the GV replies "ok". Every class on the same book shares it. For a page still missing its key, Vinh asks the GV in one message a day. |
| **Workbook grading** | Grades the Workbook pages students send; at 08:00 on Sunday sends the GV the week's batch (one summary, then the marked pages); the GV corrects and approves; once approved Vinh sends each student's work with the score and the comment to the family's private group and records the score for the Monday stats. |

### Before switching on

- **Run each level's eval set** (on the PC, Tri's job): about 30 pages the teachers already graded by hand, per level. A level that has not passed (at least 95 % of items agreed on at least 30 pages) is, at needs approval, still graded but **silently, as a trial**: the GV and families get nothing. Asked "B2.2 chấm xong chưa?" ("is B2.2 graded yet?"), Vinh says the level is drafting and why.
- **Each class's book and keys.** Each class needs its book (Vinh asks the GV) and keys for the pages set. Assignment titles in the weekly plan should name the page ("Workbook trang 24").
- **Families' private groups confirmed**, as in Phase 2: a student without a confirmed group gets the score recorded, nothing sent.

### How a GV adds a key

Send Vinh, by private message, the photo of the answer page and "Đáp án trang 24 sách B2 nhé" ("answer key page 24, book B2"), or type it: "đáp án trang 24 bài 1: 1 went, 2 saw/seen". Vinh sends back a numbered list: if right, reply **"ok"**; if one item is wrong, send "bài 1 câu 3 là has gone" ("exercise 1 item 3 is has gone"), then "ok". A stored key can be changed: "Bài 3 câu 2 chấp nhận cả 'has gone'" ("exercise 3 item 2 also accepts 'has gone'"), "bỏ câu 4, không tính" ("drop item 4, not scored"); Vinh reads it back first, and work of that page waiting for approval is graded again.

### How a GV reviews and corrects graded work

1. **Sunday 08:00**: Vinh privately sends the GV the class's batch summary (an #A code): each student, the score, how many answers Vinh read without certainty, late work, who still waits for a key. Then each student's pages, marked in red, with a **?** beside unsure answers.
2. If all is right, reply **"ok"** (with the code when two classes are waiting). Unsure answers must be decided, or reply **"ok hết"** ("ok all") to count them as Vinh read them. An unsure answer is never counted wrong.
3. To correct, write normally: "Minh câu 3 đúng, câu 5 sai; An 8,5" ("Minh item 3 right, item 5 wrong; An 8.5"), "An câu 5 sai, đáp án là went", "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên" ("comment for Minh: …"), "Bài Minh để chị chấm tay" ("I will grade Minh's work by hand"), "chấm lại bài của Hà" ("grade Hà's work again"), "cho chị xem bài của Hà" ("show me Hà's work"). Replying straight to a student's page needs no name. Vinh reads it back with the new scores and changes it after "ok".
4. Late work graded later goes as one more batch at 18:00. Not approved by Sunday 20:00: Vinh reminds the GV; still not by Monday 11:00: the management is told and may approve ("duyệt bài chấm lớp B2.2").

Every time the GV decides differently from Vinh it is recorded to measure accuracy. Asked "Chấm bài có chính xác không?" ("is the grading accurate?"), Vinh answers the management and heads of level per level: the share of items the GV kept over four weeks, the share of scores within 0.25, and whether the eval set passed. On Monday the morning message has a "Chấm bài" (grading) section with these numbers. In this phase the GV still approves every batch, however accurate the grading is.

### What parents and students see of graded work

- **When handing in**: as in Phase 2 (one 👍). A blurred or dark photo gets one line asking for a new one.
- **After the GV approves** (at night, the next morning), in the family's private group: the marked pages with "Em gửi bài Workbook tuần này cô đã chấm nhé: 8,5/10." ("Here is this week's Workbook, graded: 8.5/10.") and the teacher's comment.
- **When asking** in the private group: "Bài workbook tuần này em được mấy điểm?" ("what did I get for this week's workbook?") gets the score and comment once the work was sent back; before that, "cô đang chấm, xong em gửi em nhé" ("the teacher is still grading it"). "Sao câu 3 em sai ạ?" ("why is item 3 wrong?") gets what the student wrote and, only when that item is wrong in returned work, the right answer. Work not yet sent back never comes with answers; about another student Vinh says nothing.
- **When saying an item was graded wrong** ("Cô chấm nhầm câu 5 của cháu rồi ạ"): Vinh answers in one line and the GV gets that page; if the GV corrects it, the family gets the corrected work again.

### What each level does for the Phase 3 features

- **Drafts**: grades for real but keeps it internal; the GV's batch, the pages and lines to families are only drafts on the Features page. No batch is approved, so nothing goes back. Answer keys: the read-back is only a draft and nothing is stored.
- **Needs approval**: the highest level of "Workbook grading" in this phase: work goes back to a family only after the GV (or the management) approved the batch. A level that has not passed its eval set is graded silently.
- **Automatic** ("Answer keys for grading" only): the read-back is really sent and the GV's "ok" stores the key.

To stop grading: set "Workbook grading" to **off** on the Features page. Graded work is kept.

## Phase 4: student watch and reports

This part is for the management and the teachers. Parents and students never see flags, the lapse list or the monthly report.
Vinh only states what happened, with dates and the article of the regulation; he never grades a person or works out an amount.

| What | What Vinh does himself | Ask Vinh, for example |
|---|---|---|
| **Students to watch** | Tells the GV and the management at once when a student missed 2 of the last 4 sessions, has 2 weeks of missing work, or falls 3 weeks in a row | "any students I should worry about?", "how is Minh doing?", "I reminded Minh" |
| **Hand-graded turn and new students** | On Monday morning tells the GV whose work to grade by hand; reports on a new student for two weeks | "whose work do I grade this week?", "any new students in my class?" |
| **Midterm and final** | Tells the GV two sessions ahead; reminds once after 3 days when scores are missing | "when is the midterm for B2.2?", "which classes have not entered test scores?" |
| **Lapses** | Monday 9:00, one numbered list in the control group | "which teacher was late with reports most this month?", "confirm 1, 3; dismiss 2 because of a power cut" |
| **Remembered answers** | Uses a remembered answer before passing a question on | "remember: B2.2 is off for Tet from 10/2" |
| **Monthly report** | On the 1st at 8:00, in the control group | "monthly report for November" |

Students to watch, the hand-graded turn and tests start at drafts. The lapse list, remembered answers and the monthly report
write only to the management, so they run at once. Vinh never tells a parent a note about fees, refunds, staff or complaints.

## Vinh's notebook

Vinh works like a teaching assistant: he asks when something is unclear, follows what he is told, and writes down what he cannot
do yet. Just talk to him:

- **Tell him how to work**: "for B1.9 send the reminders at 8 pm", "don't remind An this week", "Mr Nam teaches the next lesson".
  Teachers and assistants speak for their own class, the management for every class. When someone contradicts a person above
  them, Vinh changes nothing and says who told him.
- **Names**: "call me chị Hoa", "Bin is Gia Bảo in B1.9".
- **See and drop**: "what do you remember about B1.9?", "drop what I told you yesterday".
- **When Vinh asks you**: just answer in the group, no code needed. With no answer he reminds you in working hours, then tells the
  operations group once.
- **What is he stuck on**: "what are you stuck on?", "any feedback about you?" (the management).

The **Notebook** page on the dashboard has it all: the questions waiting, what Vinh remembers and follows (drop, edit, undo), and
what needs fixing, with a "Copy for the developer" button. Vinh does not remember money, health, family matters or opinions about a
student. Costs, rights, approvals and quiet hours cannot be changed by talking to him. The feature starts at drafts; details:
[Notebook](../features/notebook.md).

## When something looks wrong

See [When something goes wrong](troubleshooting.md). To have the bot do something new, see [Asking for a fix or a new feature](feature-requests.md).
