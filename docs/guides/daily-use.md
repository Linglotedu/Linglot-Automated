# Using Linglot every day

*Tiếng Việt: [Dùng Linglot hằng ngày](../huong-dan/su-dung.md)*

This guide tells what Vinh does in each Zalo group, what each person types, and how to use the dashboard. To let Vinh run for real for the first time, see [Going live](going-live.md).

The Zalo account "Linglot" speaks as **Vinh**, the centre's teaching assistant: "em" to teachers and parents, "thầy" to students. Class and people's names in the examples are invented (class B1.9, main teacher cô Lan, assistant cô Mai). Commands are shown as typed in Vietnamese; the English form works too.

Vinh works in five kinds of group only: the **operations group** (cô Hà, cô Hiền, Tri), each class's **teacher group** ("GV B1.9"), the class's **main group** ("B1.9 NHÓM CHÍNH"), each student's **private group** ("B1.9. Phạm Minh Khôi") and **GV LINGLOT ONLINE** (read only). While a feature is in **drafts**, the messages it sends by itself are only drafts that nobody receives; a command typed for it gets a "(Trial mode) …" answer and changes nothing.

## Vinh's week

| When | What Vinh does | Where |
|---|---|---|
| Monday 05:30 | Asks cô Hiền for last week's LINGLOT web marks | Operations group |
| Monday 08:00 | A week before an exam week: asks whether the exam stays as planned; in the exam week: reminds the teachers to prepare the paper | Teacher group |
| Monday 09:00 | Sends the picture of last week's table with its comment for everybody to look at; asks about unmarked work | Teacher group and operations group |
| Monday 11:00 | Posts the table, praises the best | Main group |
| Monday 11:00 | A gentle note to each student still missing last week's work | Private groups |
| Monday to Friday 19:30 | Asks for the day's homework, asks about TAK12 and web work | Private groups |
| Monday to Thursday 21:30 | Asks again those who have not said TAK12 or web work is done | Private groups |
| Friday 19:30 | Asks cô Hiền for the K12 and LINGLOT web results | Operations group |
| Friday 20:30 | Posts the picture of the provisional table, without approval | Main group |
| Friday, right after | Names each piece of work still missing | Private groups |
| Saturday 08:00 | One message for all: finish all of the week's homework | Private groups |
| Saturday 21:30 | Reminds the teachers of work still unmarked | Teacher group |
| Sunday 08:00 | Names the work still missing, due before 20:00 | Private groups (only those missing something) |
| Sunday 08:00 | The new week's plan in the class file, teachers invited to look | Teacher group |
| Sunday 20:00 | The week's figures close; asks cô Hiền for the K12 results | Operations group |
| 30 minutes before a lesson | "Các em nhớ lịch học hôm nay nhé!" | Main group |
| 5 minutes before a lesson | No Zoom link yet: reminds the teacher | Teacher group |
| 1 hour after a lesson | No lesson report yet: reminds the teacher | Teacher group |
| From session 23 of a course | Reminds cô Hà to collect the next fees, every 5 days | Operations group |
| A teacher reports absent or late | Tells that student at once to join, with the link | Private group |

Work handed in after 20:00 on Sunday counts as not done, K12 and web work included. From 23:30 to 06:00 Vinh writes nothing to groups with parents or students. He repeats nothing to teachers from 22:30 to 07:00.

## The operations group

This is where cô Hà and cô Hiền work with Vinh. Only people marked as **management** (on the Settings page) may give orders and approve.

### What you type

With or without accents, in Vietnamese or English. If you forget a command, just write as you would to a person (see "Talking with Vinh").

| Task | Type |
|---|---|
| Who teaches a class | `Lớp B1.9: GV chính cô Lan, trợ giảng cô Mai` |
| Start Vinh for real | `Vinh bắt đầu đi` (`Vinh start`; one class first: `start with B1.9`; stop: `Vinh tạm nghỉ`) |
| Take in a class's groups again | `thêm nhóm lớp B1.9` (`add the groups of B1.9`; groups with a plain name need no command) |
| A teacher group with another name | `nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9` |
| Change one lesson | `B1.9 buổi thứ 3 tuần này chuyển sang thứ 4 lúc 19h30` (moved), `B1.9 nghỉ thứ 6 tuần này` (off) |
| Stop writing to one family | `ngừng nhắn nhà Khôi lớp B1.9` (again: `nhắn lại nhà Khôi lớp B1.9`) |
| Drop something waiting for approval | `hủy yêu cầu #A1` (`cancel request #A1`) |
| Remove a group (student left) | `bỏ nhóm B1.9 Nguyễn An` (back: `thêm nhóm B1.9 Nguyễn An`) |
| The class file | `lớp B1.9 bảng tính <link>` |
| Read the class list now | `nhập danh sách B1.9` |
| See a class's timetable | `lịch lớp B1.9` |
| Make-up lessons granted | `Khôi lớp B1.9 kèm 1 buổi` |
| Fees collected | `B1.9 đã thu xong` |
| Answer a family's question | `#H3 <answer>` |
| Which class is behind | `lớp nào đang chậm`, `lớp B1.9 tuần này thế nào` |
| Was the table posted | `thống kê B1.9 đăng chưa` |
| How the bot is doing | `trạng thái` (`status`) |
| What the bot sent | `đã gửi gì hôm nay` (add `lớp B1.9` if you like) |
| Stop every message | `dừng gửi` (`stop sending`; again: `tiếp tục gửi`) |
| What Vinh can do | `hướng dẫn` (`help`) |

### Approving messages to a main group

A main group gets only three kinds of message from Vinh by himself: the lesson reminder 30 minutes before a lesson, the provisional table on Friday evening and the Monday table. Anything else for a main group first comes to the operations group, for example:

```
Em xin duyệt tin này trước khi gửi ạ.
Nhóm nhận: B1.9 NHÓM CHÍNH
Nguyên văn:
Tối nay lớp học bù lúc 20h nhé.
```

Answer `duyệt` to send it, `sửa: Tối nay lớp học bù lúc 19h30 nhé.` to change the words (Vinh puts up the new text for approval), or `không` to drop it. Without an answer Vinh sends nothing. When the two of you answer differently, Vinh follows cô Hà.

### #A and #G codes

**#A** is something to approve (an announcement, a change a teacher asks for that the management decides…). When the management itself changes a timetable or a class file, Vinh does it at once, with no code. Type `#A1 ok` to do it, `#A1 không` to drop it; when only one thing waits in the group, `duyệt` or `không` is enough. Replying to the preview itself with `ok` also works. Approval words: ok, oke, yes, đồng ý, duyệt, chuẩn, 👍. A line like "#A1 ok nhưng đổi giờ" is **not** an approval. After 24 hours without an answer it expires and nothing is sent. Vinh says what he did right where you approved. When Vinh asks back while you talk ("Shall I send this to B1.9?"), "ừ" or a heart on that message is enough: he does it, with no #A code after it.

**#G** is a group Vinh is not sure about. A group with a plain name and a teacher or somebody of the centre in it he recognises by himself, with no question. The rest (a name that matches nobody on the list, two groups for the same thing, a group renamed to another class or child, a group with nobody of the centre in it) he asks about in one message at 18:00, at most once a week, for example:

```
- Nhóm “B1.9. Bé Khôi” là của bạn nào lớp B1.9 ạ? (#G7)
```

Answer in one sentence, such as "nhóm Bé Khôi là của bạn Phạm Minh Khôi lớp B1.9", or `#G7 là Phạm Minh Khôi`, `#G7 đúng` (correct), `#G7 sai` (wrong). Meanwhile he sends nothing to that group. To see the groups still waiting: `nhóm chưa khớp`.

### The morning message

Every day at 07:30 Vinh posts one message in the operations group: whether the machine and Zalo run normally, how many messages went yesterday, drafts per feature, groups he is not sure about, alerts, which classes have a lesson today, steps teachers did late yesterday, steps skipped while the machine was off, classes without a teacher group. A line starting "Nghiêm trọng:" is a serious problem already sent to Tri; if Tri has not written, tell him.

### K12 and LINGLOT web results

Vinh cannot open K12 or the LINGLOT web page, so he asks cô Hiền: Friday 19:30 (K12 and web), Sunday 20:00 (K12), Monday 05:30 (last week's web page). She opens the page and sends to the operations group a **screenshot of each class's result list**, or **pastes the table** into a message, or sends a **CSV file** (Excel files cannot be read yet; Vinh says so). Vinh then reports, for example "B1.9, K12, tuần 21/12–27/12: ghi 11 bạn. Danh sách đủ cả lớp.", and names anyone he could not place.

While nothing has come he reminds every 10 minutes, and tells cô Hà once after the first 10 minutes; after 2 hours he stops, and the table says the data is missing. Hand-ins after 20:00 on Sunday are not recorded.

### Fees, make-up lessons, students to watch

- **Fees**: from session 23 of a course (of 24), Vinh reminds cô Hà every 5 days to collect the next fees, until she types `B1.9 đã thu xong`. Families never hear about fees from Vinh.
- **Make-up lessons**: when a student misses two lessons in a row, Vinh asks the operations group, with what each lesson covered. Only after `Khôi lớp B1.9 kèm 1 buổi` does he hand it to the teacher group.
- **Students to watch** (many absences, work missing for weeks, falling marks): Vinh reports them in the operations group, facts only.
- **A family's question** about fees, a complaint, changing class or a private matter: Vinh does not answer it himself but brings it to the operations group with a code, for example #H3. Answer `#H3 <answer>` and Vinh sends your words to the family's group.

## The class's teacher group

Each class has a "GV <class>" group with the main teacher, the assistant and the Linglot account. Vinh reminds, asks and sends marked work there, tagging the person he asks. Teachers just answer in the group, no codes.

### What Vinh reminds, and when

- **5 minutes before a lesson** with no room link in the main group: "Cô Lan ơi, lớp B1.9 học lúc 20:00 hôm nay mà em chưa thấy link phòng học trên nhóm chính. Cô gửi link giúp em nhé."
- **1 hour after a lesson** with no lesson report in the main group. A report without the recording link, or with a wrong date or session number: Vinh asks once.
- **The next morning**: the class file has no report or attendance for that lesson.
- **Saturday 21:30**: work still unmarked.
- **Monday 09:00**: work still unmarked for the table; from 11:00 every hour until the table is posted.

A heart or a reply tells Vinh the message was seen. After 1 hour without either he asks "Cô Mai ơi, cô đã nhận được tin nhắn chưa ạ?". Work still undone is asked again once after 8 hours, and 2 hours later the operations group is told. From 22:30 to 07:00 nothing is repeated.

### The weekly plan in the class file

Every ten minutes Vinh reads the KẾ HOẠCH tab for the lesson days and hours, the session numbers, the exam days and what is due when. When teachers change the file, Vinh follows the new version; work not written there is not asked for.

To change a lesson, just tell Vinh; nobody has to open the file: "B1.9 buổi thứ 3 tuần này chuyển sang thứ 4 lúc 19h30" (Tuesday's lesson moves to Wednesday 19:30), "B1.9 nghỉ thứ 6 tuần này" (no lesson this Friday). The management may change anything; a class's teacher may call off or move a single lesson of that class. Vinh changes it at once, corrects that lesson's own cell in the KẾ HOẠCH tab and says so. While he only drafts, the new time already counts and the file is corrected once he is started. Whoever changes that cell in the file afterwards is followed.

On Sunday at 08:00 Vinh copies the new week's plan below the last one in the KẾ HOẠCH tab (week and session numbers one higher, real dates) and tells the teacher group, with the link: look, change it and post it in the main group yourselves before 13:30. Vinh never posts the plan. Anything in the file that looks wrong (a date, a session number, a lesson without an hour) is asked once, in one message. He never writes over a cell a teacher typed, except the very cell of a lesson he was just told to change, and never touches the tab THỬ NGHIỆM TRỢ GIẢNG.

### Marked Workbook pages

Thirty minutes after a student's last photo, Vinh sends the marked pages to the teacher group with the mark, for example "Bài Workbook của Phạm Minh Khôi em chấm xong rồi ạ, 7,5 điểm. Thầy cô xem lại rồi chuyển vào nhóm riêng của Khôi giúp em nhé." Vinh **never** sends marked work to a private group himself: the teacher checks it and passes it on. If work is still not passed on after 2 hours, he reminds once, naming the students still waiting.

- **Correcting a mark**: reply to the picture itself, for example `câu 3 đúng, câu 5 sai`. Vinh changes it at once and sends a new picture.
- **No key yet**: Vinh asks at once in the group. A teacher sends a photo of the key page there; Vinh reads it back as a list, and if right the teacher answers `duyệt`.
- **There is no key**: write `không có đáp án` or `em tự chấm đi` ("no key, just mark it yourself"). Vinh solves the page himself, marks, says so, and puts a ? where he is not sure. If you send the real key later, he marks again with it.
- **Marking one piece right away**: send a photo or PDF (up to 10 pages) and write `Vinh chấm bài này` ("Vinh, mark this"). He sends the pages marked in red back in the same chat and records no score. It works in the teacher, operations and test groups and in direct messages.

### The Monday table

On Monday at 09:00 Vinh sends the picture of last week's table with its comment to the teacher group and the operations group for everybody to look at. At 11:00 he posts it in the main group; nobody has to approve it. Reply `không` (no) to hold it back. To correct a cell type `sửa Workbook của An thành 8,6` (or change the file), and Vinh redraws the table. When the marks are complete only after 11:00, he shows the table and posts it half an hour later, until 22:00 on Monday; `duyệt` (approve) posts it at once.

### Exams, make-up lessons, sick students

- **Exams**: on the Monday a week before an exam week, Vinh asks whether the exam stays as planned or moves; teachers answer naturally ("như kế hoạch", "buổi 14", "tuần sau nữa", "chưa biết"). In the exam week (a week earlier when the exam is on a Monday or in the course's last lesson) he reminds them at 08:00 on Monday to prepare the paper, then asks whether it is ready on the next Monday or the day before the exam, whichever comes first.
- **Make-up lessons**: once the management has set the number, Vinh hands it to the teacher group with what the student missed. When done, the teacher writes `đã kèm Khôi`; when all are done, Vinh stops reminding.
- **A family says the child is ill**: Vinh tells the teacher group and stops asking that student for work until a teacher writes `Khôi lớp B1.9 đi học lại rồi`.
- **A student's hard question**, or work that may not be the student's own: Vinh asks the teacher group, with what he saw and no conclusion.

## The class's main group

Vinh reads everything in the main group (Zoom links, lesson reports, the plan teachers post) but posts only three kinds of message himself:

1. **30 minutes before each lesson**: "Các em nhớ lịch học hôm nay nhé!"
2. **Friday 20:30**: the picture of the provisional table, for example "Thống kê bài tập tạm thời lớp B1.9, tuần 21/12 - 27/12. Ô trống là chưa có kết quả." The words with the picture name nobody.
3. **Monday 11:00**: the picture of last week's table, with praise that matches the figures, for example "Khen các bạn làm tốt nhất tuần: Phạm Minh Khôi (Workbook 9,5; TAK12 Rất tốt)." The words never criticise and never name a student still missing work.

Any other message to a main group is approved in the operations group first. Vinh answers nobody in the main group.

## Each student's private group

Each family's private group is on from the moment Vinh is started. For a family that does not want it, type `ngừng nhắn nhà Khôi lớp B1.9`: he writes nothing there until you say `nhắn lại nhà Khôi lớp B1.9`. In a private group he talks only about that group's student.

### What parents and students see

- **19:30 Monday to Friday**: the day's work from the plan, for example "An ơi, hôm nay em nộp vở ghi nhé. Em chụp bài gửi vào nhóm này giúp thầy." For work he cannot see (TAK12, web work) he asks whether it is done. At 21:30 he asks again those who have not said.
- **Friday evening**, after the provisional table: "Khôi ơi, tuần này em còn thiếu Shadowing và TAK12. Em cố gắng làm xong trong tối thứ 7 để thầy chấm và thống kê cho kịp nhé."
- **Saturday 08:00**: "Em hoàn thành toàn bộ bài tập trong tuần để giáo viên chấm và thống kê."
- **Sunday 08:00**, only to those missing something: each piece by name, due before 20:00 that evening.
- **Monday 11:00**: a student still missing last week's work gets a gentle note, with praise when some work went well.
- **When a teacher reports them absent or late**: "An ơi, lớp mình đang học rồi, em vào lớp ngay nhé: <link>".
- **The morning after a missed lesson**: the recording, what the lesson covered and the homework.
- **When work is handed in**: Vinh records it; a blurred photo or writing he cannot read is asked for again. Marked Workbook pages come from the teacher, not from Vinh.

Once a kind of work is in, Vinh stops asking about it. A student reported ill is not asked.

### When a family asks or tells

- **Timetable, homework, what was handed in, marks, English questions**: Vinh answers from the real data. A student asking about homework gets hints, not the answers. If a teacher already answered, Vinh stays quiet.
- **The child is ill, absent, late with work**: Vinh notes it, tells the teacher group and answers in one sentence. He never grants leave or more time himself: the teachers decide.
- **Fees, complaints, changing class, private matters**: Vinh says he has told the person in charge, brings the question to the operations group, then passes your answer back.
- **"Vinh, are you a bot?"**: Vinh tells the truth: he is the centre's automated assistant.

## The GV LINGLOT ONLINE group

Vinh only **reads** this group and never writes there. When a teacher posts attendance, for example `B1.9 vắng Khôi ạ` or `An vào muộn ạ`, Vinh writes at once in that student's private group with today's lesson link (not to a family you told him to leave alone).

- A student with leave, or a teacher saying "vào rồi" (joined): nothing is sent, or the wait ends.
- The student or family gives a reason, or nobody answers in 10 minutes: Vinh tells the teacher group once.
- A name he is not sure of (two students with the same name, nobody in the class): Vinh asks the teacher group, never guesses.

## Talking with Vinh

If you forget a command, write as you would to a person: with or without accents, Vietnamese, Nghệ An dialect or English. Vinh reads the chat above, can look at photos, looks things up himself and answers briefly in his own words. He tells the truth: what he can do, what is only a draft or off, and which data is missing.

- **When Vinh answers**: a message calling "Vinh…", tagging @Linglot, replying to him, or a direct message. For 5 minutes after he answered you, go on without calling him again. When people talk among themselves, he does not join in.
- **What stays inside the centre** (timetable, a day off, number of sessions, who teaches, books, class lists, marks, exam dates, a child away ill): Vinh does it at once, says what he did, and changes it back when told. A class nobody has set up can be spoken of too: "B1.9 meets Tue and Fri at 8 pm, Ms Mai teaches, Ms Lan assists" sets it up and records everything. A teacher who is not on Zalo yet is kept by name, and recognised once they join a teacher group.
- **What goes to a family, a main group or another person, or is dropped for good**: Vinh asks first, with the exact target and words, for example "Em gửi nhóm B1.9 câu này nhé cô: “Mai cả lớp nghỉ học nhé”?". Only after `ừ`, `ok`, `đúng rồi` or `gửi đi` does he send it.
- **What Vinh cannot do yet**: he says what is missing and keeps what you said for later; he never asks you to type it again in a set form.
- **Reminders**: "mai 8h sáng nhắc cô gọi phụ huynh bạn Minh", "remind me to go to class in 30 minutes". At that time Vinh writes where you asked, once (or every day or week if you want). See and drop them: "what are you going to remind me of?", "no need to remind me any more".
- **Telling Vinh how to work**: "lớp B1.9 tuần này đừng nhắc bạn An", "gọi chị là chị Hoa nhé". To see and remove: "em nhớ gì về lớp B1.9?", "bỏ cái dặn hôm qua đi". Money, rights, what needs approval and quiet hours cannot be changed by talking.
- **People without a role**: Vinh does not answer a stranger's direct message. For someone to ask for figures or give him work, give them a role under **Settings**, **People and roles**. Rights follow the Zalo account, not the display name.

## The dashboard

Double-click the **Bảng điều khiển Linglot** (Linglot dashboard) icon on the desktop (it opens only on the bot's own computer). The menu has **Status**, **Zalo**, **Features**, **Notebook**, **Settings**, **Maintenance**. At the top right choose the page's language: **Tiếng Việt · English · Song ngữ**.

### The Status page

The bold line at the top sums up ("Everything is running well.", "1 thing needs dealing with."). **Needs someone** appears only when there is something, each with a "What to do: …" line and a button to the right page. **Waiting** lists #A codes nobody approved yet and broadcasts in progress. **Stop Vinh** has the **Stop sending** button (and **Let Vinh send again** while stopped). The **Google** line says whether the key works and which e-mail address to share class files with. At the bottom are the groups Vinh is not sure about.

![The Status page: things to handle on top, things running well below](../images/dashboard-status.png)

### The Features page and drafts

At the top is **Start Vinh**: the **Start** button switches every feature on at once (type class codes to begin with only some classes); the page names what will start and how many groups he will write to, and asks once. **Pause** puts everything back to drafts.

Below, each feature has a box with four level buttons: **off** (does nothing), **drafts** (what it would send by itself is only a draft), **needs approval** (the management approves before it sends), **automatic** (does and sends by itself). Choosing **automatic** asks once more. The bot never changes a level by itself.

Under each box a line "… drafts (the 5 newest shown)" opens what Vinh *would* send in automatic. A feature that writes to families or teachers starts in **drafts** (one that writes only to the management starts in **automatic**). See [Going live](going-live.md).

![The Features page](../images/dashboard-features.png)

### The Settings page

- **People and roles**: tick who is management and who is the owner (has the last word), then **Save roles**.
- **Change settings** (under Advanced): one folding line per group of settings; change the value and press **Save** on that row. Reminder times, table times and so on are changed here. Send limits and quiet hours also need the word `CHANGE`; a row marked "View only: ask Tri to change it." is Tri's. Every change is logged, and **Reset** returns to the default.
- **Languages**: messages to the operations group, to teachers and to families each in Vietnamese (the default), English or bilingual. When answering a person, Vinh uses the language that person just wrote in.

### The Zalo page and the Notebook page

- **Zalo**: the connection, and the "Send one message as Vinh" box, to the control group, the test group or someone in the management by direct message (checked once more before it goes).
- **Notebook**: Vinh's questions waiting for an answer, what he remembers and follows (each can be removed or changed), and what he could not do, with a "Copy for the developer" button.

## Stopping Vinh, switching a feature off

- **Stop every message now**: **Stop sending** on the Status page, or type `dừng gửi` in the operations group. Vinh then writes only to the operations group and by direct message to teachers and the management; broadcasts are cancelled, other waiting messages are kept. Again: **Let Vinh send again**, or `tiếp tục gửi` and approve the #A code.
- **One feature**: Features page, press **off**. Sent messages cannot be recalled; data is kept.
- **Everything automatic**: `Vinh tạm nghỉ` puts him back to drafting. **One family**: `ngừng nhắn nhà Khôi lớp B1.9`. **One group**: `bỏ nhóm B1.9 Nguyễn An`.

## When something looks wrong

See [Troubleshooting](troubleshooting.md). To ask for something new, see [Asking for a change or a new feature](feature-requests.md).
