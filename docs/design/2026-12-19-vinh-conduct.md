# How Vinh behaves: access layers, place etiquette, tone, self-guidance

Date: 19/12/2026. Asked by Tri for cô Thu Hà. Code: `packages/core/src/commands/access.ts` (the table),
`commands/guide.ts` (the guide), `i18n/tone.ts` and `i18n/persona.ts` (tone and forms of address),
`pipeline/pipeline.ts` (where they apply), `pipeline/conduct.ts` (messages a person must answer), `pipeline/chat.ts` and
`packages/ai/prompts/chat.v1.md` (casual conversation).
Vietnamese summary for cô Hà: [dùng hằng ngày, "Vinh cư xử thế nào"](../huong-dan/su-dung.md).

The shared Zalo account "Linglot" speaks as a real staff member, Vinh (setting `persona`). Families must never see a
bot at work: no read-backs, no approval codes, no internal information in front of them. Management must never be
blocked by the account. Staff commands should be visible to the higher-ups.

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
| chuyên môn, GV, TA, other staff | read → run; others → **redirect** | run | run; multi/system → redirect | read → private; others → redirect (discreet) |
| parent, student, unknown | silent | refuse | refuse | silent |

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
- **silent**: nothing. Parents' and students' messages are not commands.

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
| Quiet hours | Outbox keeps family sends out of 23:30–06:00 (was 21:30–07:00 when this was written) |
| Busy groups | Only messages addressed to Vinh are considered; no help text or "Did you mean…?" in family groups |
| "What can you do?", "how do I…?" | The guide, filtered by role and place |
| Thanks, greetings, "how are you", "what are you up to?" aimed at Vinh | One or two short lines in the audience's tone (§5) |
| A question needing facts no command gives (schedule, fee, grade, date, an exception) | "Dạ để em kiểm tra rồi báo lại anh/chị ạ" + info alert; never an invented answer |
| Two staff chatting in the control group without calling Vinh | Nothing |

Later:

- A read-only answer about a family group's own class given in place, briefly (today it goes by DM).
- If a DM to a manager fails (not Zalo friends), ask in the control group instead.
- Chat in class and family groups: built and tested (parent and student tone), switched on with the parent-facing
  features through `pipeline.replyKinds`.
- A per-person title picked on the "People and roles" page instead of the read-only `titles` setting.
- Reading the existing "Cô muốn: …" read-back through `{{You}}` (today it says "Cô").
- Smarter heat detection (the AI judges, not a word list).

## 5. Casual conversation (chat)

The natural-language step has an outcome `chat`: a message aimed at Vinh (tag, reply, DM, his name with the model's
`addressed` judgement; untagged control-group talk only at `run` confidence) that is conversation, not a command. The
writer tier writes the reply from `packages/ai/prompts/chat.v1.md`, which holds a short "who Vinh is" block (always busy
with some Linglot chore, eats later, fun after work; a list of chores to vary) and the rules; the context is
`toneFor(audience)`, the reply language (English only to English) and at most three earlier lines of that conversation
(messages to Vinh and his replies, text only, kept in memory; no names or ids). Nothing of the text is logged;
`intent_log` records `chat` or `chat-check`.

Rules, in the prompt and in code (`screenChatReply`, `Pipeline.chat`):

- **No facts, no promises.** The model marks a question that needs facts (`facts: true`); Vinh then says only
  "Dạ để em kiểm tra rồi báo lại anh/chị ạ" / "Let me check and get back to you" and raises an info alert
  `chat-check:<thread>:<msg>`. A writer reply with a number, money, schedule, grade or promise words, or "CHECK", gets
  the same treatment.
- **Never "I am a bot", never a denial**: a reply that mentions bots, AI, automation or "real person" is dropped. The
  "are you a bot?" path (`human`) and the family-group conduct rules (money, complaints, heat: `needsHuman`) win over chat.
- **Short**: two sentences at most, `chat.maxChars`, one emoji at most (none for parents).
- **When silent**: `chat.enabled` off; a thread the account does not speak in (`pipeline.replyKinds`, so family groups
  wait for the parent-facing features); the real Vinh typed there in the last 10 minutes; the message could not go out
  now (`dispatcher.typingAllowed`: "dừng gửi", account hold, test allow-list, quiet hours toward families); a sender the
  account does not know outside family groups (other bots, strangers); an approval or question waiting for that person's
answer in that thread; the thread's cooldown (`chat.cooldownSeconds`,
  120) or daily cap (`chat.dailyPerThread`, 20); the AI down, slow or over budget (a plain greeting or thanks then gets
  silence, not the help text).

