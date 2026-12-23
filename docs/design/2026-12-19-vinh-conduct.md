# How Vinh behaves: access, places, tone, self-guidance

The Zalo account "Linglot" speaks as Vinh, the centre's assistant. Who he is and how he talks lives in one place, the prompt
`packages/ai/prompts/conversation.v1.md`: change his character there. The model judges what people mean; code keeps only
what a prompt cannot guarantee (who may do what where, read-backs, facts for families). Code: `packages/core/src/commands/access.ts`
(the table), `commands/guide.ts` (the guide), `conversation/` (the turn and its checks), `i18n/persona.ts` (forms of address
in templates), `pipeline/conduct.ts` (messages a person must answer). Vietnamese summary for cô Hà:
[dùng hằng ngày](../huong-dan/su-dung.md). How a turn runs: [architecture](../architecture.md).

In front of families there are no read-backs, no approval codes and nothing internal. The management is never blocked by the
account.

## 1. The access table (source of truth: `placeVerdict` in `access.ts`)

Identity is the Zalo id and the role table (`dir_roles`, plus a person's role in a family group: `ph`, `hs`); a display
name counts for nothing. The highest role wins: admin > BQL > chuyên môn > GV > TA > other staff > parent > student >
unknown.

Every action has a **reach**: `read` (changes and sends nothing), `thread`, `class`, `multi`, `system`. Undeclared, it is
derived on the safe side: read-only → read; only own-class permission rules → class; anything else → multi.

| who \ where | DM | control, test group | staff group | class main, family private, 1-1, unknown group |
|---|---|---|---|---|
| admin, BQL | run | run | run | **private**: carried out; details by DM |
| chuyên môn, GV, TA, other staff | read-only or up to class → run; others → **redirect** | run | run; a multi/system change → redirect | read → private; others → redirect (discreet) |
| parent, student, unknown | silent; `outsider` actions run | refuse | refuse | silent; **family tools** run (below) |

**The family layer.** Only in a group whose kind and class are settled:

| who | action | family private, 1-1 | class main group | elsewhere |
|---|---|---|---|---|
| parent, student, unknown member | `family: "read"` | run | run only if `classWide`, else silent | as above |
| parent, student, unknown member | `family: "notice"` | run | silent | as above |
| parent, student, unknown member | any other action | silent | silent | as above |
| staff (ceiling applies) | `quietInThread` (reach `thread`), own class | run, quietly, no read-back | run, quietly | as above |
| same | `quietInThread`, another class | redirect | redirect | as above |

A `family: "read"` action must be `readOnly`; a `"notice"` only records and tells staff. Both must be `noConfirm`, open no
approval and reach no further than `thread` (the command bus refuses otherwise), so nothing of the machinery shows in a
family place.

Staff ceilings: chuyên môn up to multi, GV and TA up to class, other staff read. Above it: refuse in internal places, silent
in family places. The action's own `permission` is still checked; the table never grants more.

**Someone without a role:** by DM or in an unsettled group they are an outsider: Vinh is friendly, says he is the centre's
automated assistant, knows nothing of the inside, and passes anything real on with `outsider.passOn` (their words to the
control group). At most `conversation.outsiderPerHour` answers an hour, 0 until the management switches it on. In the
control, test or a staff group they were added by the management: he talks normally but without people, figures or tools.

Verdicts:

- **run**: handled where it was written.
- **private** (management in a family group): carried out, never refused; at most one natural line in the group ("Dạ vâng
  ạ, em nhắn cô chi tiết nhé."), the result or read-back by DM.
- **redirect**: a colleague's line asking to raise it in the shared group; never mentions commands, permissions or bots.
- **refuse**: one person-like sentence.
- **silent**: nothing.

### Family places: when and where Vinh answers

- **The family switch** is per family: every private group is on from the start; "ngừng nhắn nhà …" switches one off and
  "nhắn lại nhà …" on again. In a main group he never talks. Until he is started, answers to families are drafts.
- **Untagged questions** in a settled private or 1-1 group are for the centre; the model judges whether a message asks the
  centre something. The answer waits `qa.pgAnswerAfterMinutes` (default 5) and is withdrawn if staff, or a person on the
  account, write in that thread first. A tagged question, and a follow-up within 5 minutes, is answered at once.
- **Passed on** (`qa.holdingLine`): money, policy, complaints or heated words (`conduct.ts`) get an alert and one line that
  the person in charge was told; for complaints and heat only when said to him or right after he spoke. At most once per
  thread a day. Main groups stay silent.
- **Cap**: `conversation.familyPerHour` (30) answers an hour in a family thread.

## 2. Tone and forms of address

In conversation the model works out how to address people from the stored title (`persona.titles`), the name on Zalo and how
people talk in the thread. He is a young man: "em" with staff. In the
groups of families he is always "thầy", whoever writes: students often write from a parent's account, so the words tell who it is
(a student is "em", a parent "anh/chị"). He answers in the one
language he was written to; automatic posts are Vietnamese (setting scope `language`).

Templates cannot infer, so they use the `persona` settings (`selfPronoun`, `staffAddress`, `parentSelf`, `parentAddress`,
`studentSelf`, `studentAddress`, `titles`) through `{{me}}`, `{{Me}}`, `{{you}}`, `{{You}}`, `{{myName}}`, filled per reader
by the outbox.

## 3. Self-guidance ("hướng dẫn", "Vinh ơi em làm được gì?")

`buildGuide` reads the action registry: every action this person may use here, with its label, exact example, description,
natural examples, whether it needs an approval and where it works. Overview: up to six tasks with an example each; a topic
gives the detail. Open to every staff role; never lists what the person may not use. Asked simply what he can do, he answers
in a few sentences from the sheet of what runs today. In a family group, the management's guide goes by DM.

## 4. Scenarios

| Scenario | What Vinh does |
|---|---|
| Management commands in a class or family group | Carries it out; one line in the group at most; result or read-back by DM |
| Approval codes (#A) | Never posted in a family group: that approval goes to the control group |
| Another family's information | Never shared |
| Fees, refunds, complaints, heated words in a family group | A holding line where allowed, an alert; no promises |
| Quoted message | The requester is always the sender; a quote lends no authority |
| Renamed impostor | Rank from the Zalo id only: refused internally, silent elsewhere |
| Staff command in the wrong place | Redirect, discreet in family groups |
| Student asks for homework answers | A hint, never the answer |
| "Is this a bot?" | An honest, light yes |
| Quiet hours | No family sends 23:30–06:00 |
| People talking to each other | Nothing, and no AI call |
| GV: "Vinh nhắc bạn nộp bài nhé" in their own class's private group | Runs at once (`quietInThread`) |
| A vague request | He takes the likeliest meaning and asks only when a wrong guess would matter |
| Something he cannot do | He says so, notes it, and offers what works instead |
| A question nothing answers | Staff: he says what is missing. Families: passed on, or silence and an alert |
| The AI is down, slow or over budget | Staff: one honest line after a retry. Families: silence and an alert |

## 5. The conversation

How a turn runs is in [architecture](../architecture.md). Code holds only what the prompt cannot guarantee:

- "em hỏi cô…", "em ghi lại rồi", "em đã báo…" are sent only when a tool of that turn did it;
- a tool that changes or sends runs only on that person's yes to a read-back naming the target and holding the exact text;
- staff never read a class code or a score nobody gave him; families read only what a tool returned about their own child or
  class, and their own claims ("cô hứa cho nộp muộn") are never confirmed;
- one language, plain text, no Markdown;
- among colleagues only the hourly cap (`conversation.staffPerHour`, 60), and he says when it is reached;
- while sending is stopped he still answers in the control group and staff DMs; a conversation is answered now or not at all.

Nothing of a message is logged: `intent_log` keeps the tool used and how the turn ended. Threads whose text may not be stored
are kept in memory only (at most 20 messages).
