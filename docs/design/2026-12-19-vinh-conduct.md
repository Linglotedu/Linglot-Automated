# How Vinh behaves: access layers, place etiquette, tone, self-guidance

Date: 19/12/2026. Asked by Tri for cô Thu Hà. Code: `packages/core/src/commands/access.ts` (the table),
`commands/guide.ts` (the guide), `i18n/tone.ts` and `i18n/persona.ts` (tone and forms of address),
`pipeline/pipeline.ts` (where they apply), `pipeline/conduct.ts` (messages a person must answer).
Vietnamese summary for cô Hà: [dùng hằng ngày, "Vinh cư xử thế nào"](../huong-dan/su-dung.md).

The shared Zalo account "Linglot" speaks as a real staff member, Vinh (setting `persona`). Families must never see a
bot at work: no read-backs, no approval codes, no internal information in front of them. Management must never be
blocked by the account. Staff commands wider than their own class should be visible to the higher-ups (a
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
| parent, student, unknown | silent | refuse | refuse | silent; **family tools** run (below) |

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
read-back, "Did you mean…?" or approval code ever appears in a family place. A notice may run on a sure
natural-language guess (0.85), like a read-only action; anything less sure is silence. Families are offered only the
tools that run for them where they write. Staff keep their own row for family tools (a read in a family group goes by DM).

Ceilings for staff (the most they may ask for at all): chuyên môn up to multi, GV and TA up to class, other staff
read only. Above it: refuse in internal places, silent in family places. The action's own `permission` is still
checked by the command bus; the table never grants more.

Verdicts:

- **run**: handled where it was written, as usual (read-back of free words, approvals, trial mode).
- **private** (management in a family group): the command is carried out, never refused. One natural line in the group
  when the account may speak there ("Dạ vâng ạ, em nhắn cô chi tiết nhé."); the result, or the read-back of free
  words waiting for 'đúng', goes by DM. The command runs as if typed in the DM, so replies and approvals stay out of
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
  member's message is for the centre even untagged. The AI judges whether it asks the centre something (talk between
  family members is not) and only a sure family tool runs. Its reply is queued with `notBefore = now +
  qa.pgAnswerAfterMinutes` (default 10; per class) and withdrawn (queued, or a draft in trial mode) as soon as any staff
  member, or the person on the shared account (typing by hand, not an echo of an outbox send), writes in that thread. A tagged question is answered at once. In a main group only tagged questions count.
- **The holding line** (`qa.holdingLine`, default on): a message a person must answer (`conduct.ts`: fees, policy such
  as changing class or deferring, complaints, heat) in a confirmed private or 1-1 group gets one fixed line, "Dạ em đã
  báo cô phụ trách liên hệ anh/chị ngay ạ.", for fees and policy always, for complaints and heat only when the account
  spoke in that thread in the last 30 minutes (silence after an answer reads as broken). At most once per thread a day,
  never while someone types on the account there. Main groups stay silent. The alert is unchanged, and nothing else in
  that message is handled.
- **Small talk** in family places is capped at `qa.chatPerDay` replies per person per day (default 3), read by casual
  chat.

## 2. Tone and forms of address

Settings `persona` (editable on the Settings page, validated): `selfPronoun` / `staffAddress` (staff and management:
"em" / "anh/chị"), `parentSelf` / `parentAddress` ("em" / "anh/chị"), `studentSelf` / `studentAddress` ("anh" / "em"),
and `titles` (a staff member's own title by Zalo id, e.g. "cô"; read-only on the page because it holds ids). Texts write
`{{me}}`, `{{Me}}`, `{{you}}`, `{{You}}`, `{{myName}}`; the outbox fills them per reader (family thread → parent, else
staff; a DM → that person's title; a send may name the reader, e.g. a student).

AI-written text takes its tone from one function, `toneFor(audience)`: helpful and easy-going with staff; professional
and polite with parents (never sarcastic); firm with students with an occasional light, kind tease (never mean, never
about grades or weaknesses in front of others). It also carries the rules: never promise, never reveal another family's
information, never discuss money or complaints in family groups, stay calm with heat.

## 3. Self-guidance ("hướng dẫn", "Vinh ơi em làm được gì?")

`buildGuide` reads the action registry: every action the person may use here (permission and table), its label and
exact example (intent), its `description`, its natural `examples`, whether it needs an approval, and where it works.
Overview: up to six tasks, one line each with an example, and a hint to ask about one. Topic ("hướng dẫn dừng gửi",
"làm sao để gửi thông báo cho cả lớp?"): description, exact wording, a natural example, what happens next (read-back,
'đúng', #A) and where it works. Open to every staff role; never lists what the person may not use. The AI step picks it
(with a topic) for "how do I…" questions. In a family group, management's guide goes by DM (it is a read).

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
| Student commanding Vinh or asking for homework | Silent (not a command); tone: never does homework |
| "Is this a bot?" | Silent; alert so Vinh answers in person (also when tagged in a family group) |
| Quiet hours | Outbox keeps family sends out of 21:30–07:00 (unchanged) |
| Busy groups | Only messages addressed to Vinh are considered; no help text or "Did you mean…?" in family groups |
| "What can you do?", "how do I…?" | The guide, filtered by role and place |
| Parent asks about their child in their private group, tagged | A family read answers at once, in the group (Phase 2) |
| Parent asks the same untagged | Answered after 10 minutes, unless a staff member wrote in the group first |
| Parent asks a family read about one child in the main group | Silent; only `classWide` reads (class facts) answer there, when tagged |
| Parent asks in the control group, or for a non-family action | Refused in the control group; silent in family groups |
| Heated words right after Vinh answered in a private group | One holding line, the alert; then silence on it |
| Heated words with no recent answer | Silence and the alert |
| Fees or policy in a private or 1-1 group | One holding line, the alert |
| GV: "Vinh nhắc bạn nộp bài nhé" in their own class's private group | Runs at once, no read-back (`quietInThread`) |
| The same in another class's private group | "Dạ anh/chị nhắn việc này trong nhóm chung giúp em nhé…" |

Later:

- A staff member's read-only answer about a family group's own class given in place, briefly (today it goes by DM).
- If a DM to a manager fails (not Zalo friends), ask in the control group instead.
- Parents' and students' questions answered by the writer tier with `toneFor`, and the playful line for students.
- A per-person title picked on the "People and roles" page instead of the read-only `titles` setting.
- Reading the existing "Cô muốn: …" read-back through `{{You}}` (today it says "Cô").
- Smarter heat detection (the AI judges, not a word list).
