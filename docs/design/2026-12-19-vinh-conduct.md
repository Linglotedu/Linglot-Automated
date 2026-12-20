# How Vinh behaves: access layers, place etiquette, tone, self-guidance

Date: 19/12/2026; sections 2, 4 and 5 rewritten 20/12/2026 (a real conversation instead of picking a command). Asked by Tri
for cô Thu Hà. Code: `packages/core/src/commands/access.ts` (the table), `commands/guide.ts` (the guide), `conversation/`
(the turn, what he is told, the checks), `i18n/persona.ts` (forms of address in templates), `pipeline/pipeline.ts` (where
they apply), `pipeline/conduct.ts` (messages a person must answer), and the prompt
`packages/ai/prompts/conversation.v1.md`, which is the character itself: change how he talks there.
Vietnamese summary for cô Hà: [dùng hằng ngày, "Vinh cư xử thế nào"](../huong-dan/su-dung.md).

The Zalo account "Linglot" speaks as Vinh, the centre's assistant. He never brings up that he is automated and says so
plainly when asked. In front of families there are no read-backs, no approval codes and nothing internal. Management must
never be blocked by the account. Staff commands wider than their own class should be visible to the higher-ups (a
teacher's change to their own class may be asked by DM, read back first, as scenarios §3 has it; the audit log keeps it).

## 1. The access table (source of truth: `placeVerdict` in `access.ts`)

Identity is the Zalo id and the role table (`dir_roles`, plus a person's role in a family group: `ph`, `hs`). A
display name counts for nothing. The highest role wins: admin > BQL > chuyên môn > GV > TA > other staff > parent >
student > unknown.

Every action has a **reach**: `read` (changes and sends nothing), `thread` (only this thread), `class` (one class's
groups), `multi` (several groups or classes), `system` (sending as a whole, settings, roles). An action declares
`reach`, else it is derived: read-only → read; only own-class permission rules → class; anything else → multi (the safe
side). New actions fall into the table with no extra wiring.

| who \ where | DM | control, test group | staff group | class main, family private, 1-1, unknown group |
|---|---|---|---|---|
| admin, BQL | run | run | run | **private**: carried out; details by DM |
| chuyên môn, GV, TA, other staff | read-only (any reach) or up to class → run; others → **redirect** | run | run; a multi/system change → redirect | read → private; others → redirect (discreet) |
| parent, student, unknown | silent; `outsider` actions run | refuse | refuse | silent; **family tools** run (below) |

**The family layer** (Phase 2, scenarios §11.1, §11.4). Only in a group whose kind and class a person confirmed (M23):

| who | action | family private, 1-1 | class main group | DM, control, test, staff group, unconfirmed group |
|---|---|---|---|---|
| parent, student, unknown member | `family: "read"` | run | run only if `classWide` (class facts only), else silent | as above (silent / refuse) |
| parent, student, unknown member | `family: "notice"` | run | silent | as above |
| parent, student, unknown member | any other action | silent | silent | as above |
| GV, TA, chuyên môn, other staff (ceiling applies) | `quietInThread` (reach `thread`), own class | run, quietly, no read-back | run, quietly | as above |
| same | `quietInThread`, another class | redirect | redirect | as above |

A family tool is declared on the action: `family: "read"` must be `readOnly`; `"notice"` only records and tells staff.
Both must be `noConfirm`, open no approval and reach no further than `thread` (the command bus refuses any other), so no
read-back, "Did you mean…?" or approval code ever appears in a family place. A notice runs at once, like a read-only action. Families are offered only the
tools that run for them where they write. Staff keep their own row for family tools (a read in a family group goes by DM).

Ceilings for staff (the most they may ask for at all): chuyên môn up to multi, GV and TA up to class, other staff
read only. Above it: refuse in internal places, silent in family places. The action's own `permission` is still
checked by the command bus; the table never grants more.

**Someone without any role** (no row in the role table):

- by direct message, or in a group nobody confirmed, is an outsider: friendly, says he is the centre's automated assistant,
  knows nothing of classes, students or the centre's inside. Anything real is passed on with `outsider.passOn` (their words go
  to the control group), and only then does he say so. At most `conversation.outsiderPerHour` answers an hour,
  0 (no answer at all) until the management switches it on; a link with no question is left alone;
- in the control, test or a confirmed staff group is there because the management added them: he talks normally and says
  honestly what works, but without memories of people, figures or tools; asked for those, he says cô Hà or Trí gives the role
  first.

Verdicts:

- **run**: handled where it was written, as usual (read-back of free words, approvals, trial mode).
- **private** (management in a family group): the command is carried out, never refused. One natural line in the group
  when the account may speak there ("Dạ vâng ạ, em nhắn cô chi tiết nhé."); the result, or the read-back of free
  words waiting for their yes, goes by DM. The command runs as if typed in the DM, so replies and approvals stay out of
  the group. While the bot does not speak in family groups (Phase 0, `pipeline.replyKinds`), only the DM is sent.
- **redirect** (staff side effects outside the shared groups): "Dạ anh/chị nhắn việc này trong nhóm chung giúp em
  nhé, để mọi người cùng nắm ạ." In a family group it is said as a colleague would (or by DM while the bot is silent
  there); it never mentions commands, permissions or bots.
- **refuse**: one person-like sentence ("Dạ việc này em cần anh chị quản lý giao mới làm được ạ…").
- **silent**: nothing. Parents' and students' messages are not commands, except a family tool in their own threads.

### Family places: when and where Vinh answers

- **The go-live switch** (`pipeline.familyReplies`, Settings page, "Cho Vinh trả lời phụ huynh và học viên trong nhóm
  chính, nhóm riêng và nhóm 1-1", typed word THAY DOI / CHANGE). Off by default. On, the main, private and 1-1 groups
  join `pipeline.replyKinds`; off, nothing below is said in a family place. Turn it on once the family answers look
  right as drafts (each family tool's feature in `shadow` drafts its replies; the reply goes out under that feature's
  mode). Turning it off again stops every family reply at once.
- **Untagged questions** (AddressMode `family`): in a confirmed private or 1-1 group, a parent's, student's or unknown
  member's message is for the centre even untagged. The model judges whether it asks the centre something (talk between
  family members is not). The answer is queued with `notBefore = now + qa.pgAnswerAfterMinutes` (default 5, as cô Hà
  decided; per class) and withdrawn (queued, or a draft in trial mode) as soon as any staff member, or a person typing on the
  account, writes in that thread. A tagged question, and what the same person writes within 5 minutes of his answer, is
  answered at once. In a main group only tagged questions count, and he says only what a class tool returned (or that he
  is automated, when asked).
- **Passed on** (`qa.holdingLine`, default on): a message a person must answer (`conduct.ts`: fees, policy such as
  changing class or deferring, complaints, heat) in a confirmed private or 1-1 group gets an alert and one line, in his
  own words or the fixed one, that the person in charge was told and will answer. For fees and policy always; for complaints
  and heat when they were said to him or he spoke there in the last 30 minutes. At most once per thread a day, never while
  someone types on the account there. Main groups stay silent. Nothing else in that message is handled.
- **One safety cap**: `conversation.familyPerHour` (30) answers an hour in a family thread.

## 2. Tone and forms of address

In conversation the model works the form of address out: the stored title (`persona.titles`), the name on Zalo ("Gv - Lan",
"Me Minh - Hoa"), how people call themselves and each other in the thread; unsure, he writes without a pronoun and never
"anh/chị". He is a young man: "em" with staff and parents, "thầy" / "em" with students, also in grading comments
(`grading.commentVoice: persona`).

Templates cannot infer, so they use the settings `persona` (Settings page): `selfPronoun` / `staffAddress` ("em" /
"anh/chị"), `parentSelf` / `parentAddress` ("em" / "anh/chị"), `studentSelf` / `studentAddress` ("thầy" / "em"), and
`titles` (by Zalo id; read-only on the page because it holds ids). Texts write `{{me}}`, `{{Me}}`, `{{you}}`, `{{You}}`,
`{{myName}}`; the outbox fills them per reader.

One language at a time: a person is answered in the language they wrote; automatic posts are Vietnamese (setting scope
`language`, which still offers English or both).

## 3. Self-guidance ("hướng dẫn", "Vinh ơi em làm được gì?")

`buildGuide` reads the action registry: every action the person may use here (permission and table), its label and
exact example (intent), its `description`, its natural `examples`, whether it needs an approval, and where it works.
Overview: up to six tasks, one line each with an example, and a hint to ask about one. Topic ("hướng dẫn dừng gửi",
"làm sao để gửi thông báo cho cả lớp?"): description, exact wording, a natural example, what happens next (read-back,
'đúng', #A) and where it works. Open to every staff role; never lists what the person may not use. The AI step picks it
(with a topic) for "how do I…" questions; asked simply what he can do, he explains in a few sentences from the sheet of what runs today. In a family group, management's guide goes by DM (it is a read).

## 4. Scenarios

Built now:

| Scenario | What Vinh does |
|---|---|
| Management commands in a class or family group | Carries it out; one natural line in the group (when allowed to speak); result or read-back by DM |
| Management asks a read-only question there (status, what was sent) | Answer by DM |
| Approval codes (#A/#G) | Never posted in a family group: an approval aimed there goes to the control group; the ask engine refuses family targets |
| Another family's or student's information | Read answers asked in family groups go by DM; the AI tone forbids sharing |
| Internal matters in family groups (fees, refunds, complaints) and heated or rude words | Silent; alert "a message needs a person" (`conduct.ts`) |
| Promises (refunds, schedule changes) | No action promises; the AI tone forbids it |
| Quoted message | The requester is always the sender; a quote never lends its author's authority |
| Renamed impostor ("Thu Hà") | Rank from Zalo id only: refused in internal groups, silent elsewhere |
| Staff command in the wrong place | Redirect to the shared group, discreet in family groups |
| Student asking for homework answers | A hint, never the answer (once the family switch is on) |
| "Is this a bot?" | An honest, light yes: "Dạ em là trợ lý tự động của trung tâm ạ"; to a family "Mình là trợ lý tự động của giáo viên, hỗ trợ con học ạ." Code sends a dodging answer back |
| Quiet hours | Outbox keeps family sends out of 23:30–06:00 (was 21:30–07:00 when this was written) |
| Busy groups | Only messages for Vinh are considered; people talking to each other get nothing |
| "What can you do?", "how do I…?" | The guide, filtered by role and place |
| Parent asks about their child in their private group, tagged | A family read answers at once, in the group (Phase 2) |
| Parent asks the same untagged | Answered after 5 minutes, unless a staff member wrote in the group first |
| Parent asks a family read about one child in the main group | Silent; only `classWide` reads (class facts) answer there, when tagged |
| Parent asks in the control group, or for a non-family action | Refused in the control group; silent in family groups |
| Heated words said to him, or right after he answered, in a private group | One line that it was passed on, the alert; then silence on it |
| Heated words with no recent answer | Silence and the alert |
| Fees or policy in a private or 1-1 group | One holding line, the alert |
| GV: "Vinh nhắc bạn nộp bài nhé" in their own class's private group | Runs at once, no read-back (`quietInThread`) |
| The same in another class's private group | "Dạ anh/chị nhắn việc này trong nhóm chung giúp em nhé…" |
| Thanks, greetings, teasing | One or two short sentences; never an invented chore |
| A vague request | He takes the likeliest meaning, says it in passing, and asks one short question only when a wrong guess would matter |
| A photo with "chấm thử bài này" | He looks at it and says which items are wrong; it is a trial, no score is stored |
| Something he cannot do (send a PDF, call someone) | He says so and what would work instead |
| A question nothing he has can answer | Staff: he says he does not have it and what is missing (for example the timetable). Families: passed on with `family.notice`, or silence and an alert |
| Two staff chatting without calling Vinh | Nothing, and no AI call |
| The AI is down, slow or over budget | Staff: one honest line after one retry (help with typing for an almost-exact command). Families: silence and an alert |

Later:

- A staff member's read-only answer about a family group's own class given in place, briefly (today it goes by DM).
- If a DM to a manager fails (not Zalo friends), ask in the control group instead.
- A per-person title picked on the "People and roles" page instead of the read-only `titles` setting.
- Smarter heat detection (the AI judges, not a word list).

## 5. The conversation

How a turn works is in [architecture.md, section 3](../architecture.md). The rules that are his character live in the prompt;
code holds only what the prompt cannot guarantee:

- he works as a teaching assistant who asks: missing information is asked for, instructions about how to work are kept, what
  he cannot do is said and written down. "Để em hỏi cô …", "em ghi lại rồi" and "em đã báo …" are sent only when a tool of
  that turn really did it;
- a command that changes or sends something runs only on that person's yes to a read-back holding the exact target and text;
- staff never read a class code or a score nobody gave him; families read only what a tool returned about their own child or
  class, and what they claim themselves ("cô hứa cho nộp muộn") is never confirmed;
- one language, plain text, no Markdown;
- an honest answer to "are you a bot?";
- no cooldown among colleagues, only the hourly cap (`conversation.staffPerHour`, 60), and he says so when it is reached;
- while sending is stopped ("dừng gửi") he still answers in the control group and staff DMs; a conversation is answered now
  or not at all, never queued for later.

Nothing of a message is logged: `intent_log` keeps the tool used and how the turn ended. The messages of threads whose text
may not be stored stay in memory only, at most 20 a thread, and go to the AI provider with the question they belong to.
