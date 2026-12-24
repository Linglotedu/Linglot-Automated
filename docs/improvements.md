# Improvements

What to change next, in this order, and why. Item 1 is decided, the rest are proposals, and nothing here is built yet. Once an
item is built, its facts move to the page it concerns and it leaves this list.

The figures come from the live bot, 19 to 24/12/2026: one class, much of it testing. They show a direction, no more.

| | Change | What people notice |
|---|---|---|
| 1 | [Books are prepared by hand](#1-books-are-prepared-by-hand) (decided 24/12/2026) | Books go to Tri, not to Vinh |
| 2 | [A photo no longer makes the whole talk expensive](#2-a-photo-no-longer-makes-the-whole-talk-expensive) | Nothing; the AI bill falls by almost half |
| 3 | [A record of every turn](#3-a-record-of-every-turn) | A wrong answer can be explained |
| 4 | [Real conversations decide what is installed](#4-real-conversations-decide-what-is-installed) | He does not get worse overnight |
| 5 | [He says only what he did](#5-he-says-only-what-he-did) | "Em ghi rồi" is true |
| 6 | [One place for what he is told](#6-one-place-for-what-he-is-told) | What he is told is kept, and in the right place |
| 7 | [An alarm from outside](#7-an-alarm-from-outside) | Tri hears when Vinh is down |
| 8 | [Fewer features](#8-fewer-features) | Less that can go wrong |

## 1. Books are prepared by hand

**Now.** Staff send a PDF in chat or upload it on the **Sách** page, and Vinh reads every page with the photo model. Two books
took about 15% of all AI money so far, and a whole day's limit.

**Change.** A new book goes to Tri, who has its pages and answers prepared and checked, and then loads it.

- Gone: `book.keep`, the upload, the job `library`, the prompts `book-pages`, `book-index` and `book-key`, and whole answer books
  sent as a file (he takes at most 10 pages).
- Sent a book anyway, he says that books go to Tri, and reads nothing.
- Kept: the books he has, `book.list`, choosing a class's book, answers of single pages by photo or typed, and asking for a page
  that is missing.
- New: a command that checks a prepared book and loads it in one step, instead of SQL typed on the live database.
- New: the teachers' shared group as a place to send to on the **Zalo** page ("Gửi một tin với tên Vinh"), for announcements like
  this one. Today only [zoom-attendance](features/zoom-attendance.md) writes there.

**Done when** a book sent in the test group gets that answer and starts no AI call.

## 2. A photo no longer makes the whole talk expensive

**Now.** A photo from the last 10 minutes puts the whole turn on the photo model (`turn.ts`). From 01/01/2027 that model costs
twice what it does today, about five times the cheap one. These are 37% of his chat turns and, at that price, about 60% of the AI
bill, although the photos are less than a quarter of what is sent.

**Change.** The cheap model takes pictures too. Put about ten real photos (handwriting, a blurry page, a screenshot) to both. If
the cheap one reads them well enough to talk about them, the chat stays on it and the change is one line. If not, the photo model
looks at each photo once and writes down what it shows, and the talk goes on in text. Either way he is shown only photos sent with
the message or replied to.

**Saves** 40 to 50% of the bill. **Risk:** a photo misread in chat. Marking keeps the photo model.

## 3. A record of every turn

**Now.** `ai_calls` holds no time and no cached tokens, `intent_log` only one action per turn. When an answer is wrong or slow,
nobody can see why.

**Change.** One row per turn: version, model, milliseconds, tokens, cached tokens, each tool called and how it ended. No message
text; kept 30 days. An entry on the problem list points to its turn.

## 4. Real conversations decide what is installed

**Now.** CI answers with a scripted AI, and the server installs the newest version at 03:00, tried or not. On 24/12/2026 two
things that the tests and documents called done were wrong on the real AI.

**Change.**

- About 30 conversations taken from what really went wrong, with invented names, join the eval in `apps/bot/test/eval/`. They
  check the result (which tool ran, what changed, who was written to), never the wording.
- What must never happen (another child's data, "done" with nothing done, the wrong group) has to hold in 3 runs of 3. The rest
  runs once and only a failure is repeated, because one miss proves little: if each conversation goes right 95% of the time, all
  30 pass together only one time in five.
- `linglot-update` runs them before it switches, when a prompt, a tool, `SKILLS` or a model changed. If they fail, the old version
  stays and Tri is told. A version that was rolled back is not tried again the next night.

**Costs** under US$1 a run (estimate), from the same monthly limit.

## 5. He says only what he did

**Now.** In trials he said "em nhớ rồi" and "để thầy chuyển" without calling a tool, and nothing catches that. The check of
family replies (`grounding.ts`) finds promises by word lists, which [AGENTS.md](../AGENTS.md) rules out; staff replies are not
checked.

**Change.** Before the text of his last reply he names what he did in this turn, or "nothing". Code compares that with the calls
that succeeded, and a mismatch gets one more try. The word lists go; comparing dates, times, amounts and links with the facts
stays.

**Evidence.** Having to state a status before answering cut made-up answers from 14% to under 1% in
[a test with 1,024 tool questions](https://neurips.cc/virtual/2026/179495). **Risk:** there the tools had failed, here they were
never called, so it is tried with item 4 first.

## 6. One place for what he is told

**Now.** Memories, the problem list, knowledge notes, titles, staff names and settings each hold a part, behind 21 tools. Three of
them (`notebook.adjust`, `notebook.learn`, `notebook.note`) mostly write to the same list, and he has to choose.

**Change.** One store with four kinds: a person, a fact about a class or the centre, a setting, a problem. One tool to note, one to
look up, one to forget. Code decides where a note goes and answers what happened. Who may read what stays as strict as now.

**Risk:** the data has to move, and he can still name the wrong kind. After item 4.

## 7. An alarm from outside

**Now.** The bot sends its own alerts. If the bot or the server stops, nobody is told.

**Change.** Both parts need Tri's accounts:

- Cloudflare's [tunnel alert](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/monitor-tunnels/notifications/)
  by e-mail covers the server and its connection. No code.
- A service that expects a regular sign of life, such as [Healthchecks](https://healthchecks.io/docs/), covers the bot: the server
  reports only while `health.json` is fresh.

## 8. Fewer features

No new feature before item 4 works. The log so far shows about 30 of his 136 actions in use. After a month of item 3, what nobody
used is removed.

## Looked at and dropped

| Idea | Why not |
|---|---|
| Paying the provider to keep the start of the prompt ready | Saves under US$0.20 on the busiest day so far (estimate). The free kind comes with [no guarantee](https://ai.google.dev/gemini-api/docs/caching): a bonus, nothing to build on |
| Zalo's official account for the class groups | It works only in [groups it owns](https://docs.zaloplatforms.com/docs/OA/phu-luc/ma-loi) (error -403) and needs [a paid package](https://docs.zaloplatforms.com/docs/OA/nhom-chat-gmf/general), so every class would have to move to a new group. Zalo locking the personal account stays the biggest risk |
| A second model that checks his replies | Slower, dearer and [poor at it](https://arxiv.org/abs/2606.09863) |
| A vector store, separate services | One centre, one small database |
