# Improvements

What to change next, in this order, and why. Nothing here is built yet. Once an item is built, its facts move to the page it
concerns and it leaves this list. The first is decided, the rest are proposals.

The figures come from the live bot, 19 to 24/12/2026: one class, much of it testing. They show a direction, no more.

| Change | What people notice |
|---|---|
| [The last book answers](#the-last-book-answers) (decided 24/12/2026) | Nothing; no page of a book is read by the AI any more |
| [A record of every turn](#a-record-of-every-turn) | A wrong answer can be explained |
| [Real conversations decide what is installed](#real-conversations-decide-what-is-installed) | He does not get worse overnight |
| [He says only what he did](#he-says-only-what-he-did) | "Em ghi rồi" is true |
| [One place for what he is told](#one-place-for-what-he-is-told) | What he is told is kept, and in the right place |
| [An alarm from outside](#an-alarm-from-outside) | Tri hears when Vinh is down |
| [Fewer features](#fewer-features) | Less that can go wrong |

## The last book answers

**Now.** Books come [prepared by hand](server.md#adding-a-book), and the Workbooks of Prepare 2, 4, 6 and 8 have their answers. The
Student's Book does not: 110 pages of Prepare 4's have theirs only as a picture in the Teacher's Book. When homework comes from such a
page, the photo model reads them (prompt `book-key`).

**Change.** Those answers are copied out and checked by hand, and the book is loaded again. Then `book-key` goes, with the code
that looks for the right picture (`packs/linglot/src/grading/printed-key.ts`).

## A record of every turn

**Now.** `ai_calls` holds no time and no cached tokens, `intent_log` only one action per turn. When an answer is wrong or slow,
nobody can see why.

**Change.** One row per turn: version, model, milliseconds, tokens, cached tokens, each tool called and how it ended. No message
text; kept 30 days. An entry on the problem list points to its turn.

## Real conversations decide what is installed

**Now.** CI answers with a scripted AI, and the server installs the newest version at 03:00, tried or not. On 24/12/2026 two
things that the tests and documents called done were wrong on the real AI.

**Change.**

- About 30 conversations taken from what really went wrong, with invented names, join the eval in `apps/bot/test/eval/`. They
  check the result (which tool ran, what changed, who was written to), never the wording.
- What must never happen (another child's data, "done" with nothing done, the wrong group) has to hold in 3 runs of 3. The rest
  runs once and only a failure is repeated, because one miss proves little: if each conversation goes right 95% of the time, all
  30 pass together only one time in five.
- `release.yml` runs them after its self-test, when a prompt, a tool, `SKILLS` or a model changed since the last release. If they
  fail, nothing is published and Tri is told. This needs an AI key with its own small limit in GitHub, which Tri adds.
- `linglot-update` remembers a version it rolled back and does not try it again the next night. This part needs no key, so it can
  come first.

**Costs** under US$1 a run (estimate).

## He says only what he did

**Now.** In trials he said "em nhớ rồi" and "để thầy chuyển" without calling a tool, and nothing catches that. The check of
family replies (`grounding.ts`) finds promises by word lists, which [AGENTS.md](../AGENTS.md) rules out; staff replies are not
checked.

**Change.** Before the text of his last reply he names what he did in this turn, or "nothing". Code compares that with the calls
that succeeded, and a mismatch gets one more try. The word lists go; comparing dates, times, amounts and links with the facts
stays.

**Evidence.** Having to state a status before answering cut made-up answers from 14% to under 1% in
[a test with 1,024 tool questions](https://neurips.cc/virtual/2026/179495). **Risk:** there the tools had failed, here they were
never called, so it is tried on the real conversations first.

## One place for what he is told

**Now.** Memories, the problem list, knowledge notes, titles, staff names and settings each hold a part, behind 21 tools. Three of
them (`notebook.adjust`, `notebook.learn`, `notebook.note`) mostly write to the same list, and he has to choose.

**Change.** One store with four kinds: a person, a fact about a class or the centre, a setting, a problem. One tool to note, one to
look up, one to forget. Code decides where a note goes and answers what happened. Who may read what stays as strict as now.

**Risk:** the data has to move, and he can still name the wrong kind. It comes after the
real conversations.

## An alarm from outside

**Now.** The bot sends its own alerts. If the bot or the server stops, nobody is told.

**Change.** Both parts need Tri's accounts:

- Cloudflare's [tunnel alert](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/monitor-tunnels/notifications/)
  by e-mail covers the server and its connection. No code.
- A service that expects a regular sign of life, such as [Healthchecks](https://healthchecks.io/docs/), covers the bot: the server
  reports only while `health.json` is fresh.

## Fewer features

No new feature before the real conversations work. The log so far shows about 30 of his 136 actions in use. After a month of the
record of turns, what nobody used is removed.

## Looked at and dropped

| Idea | Why not |
|---|---|
| Paying the provider to keep the start of the prompt ready | Saves under US$0.20 on the busiest day so far (estimate). The free kind comes with [no guarantee](https://ai.google.dev/gemini-api/docs/caching): a bonus, nothing to build on |
| Zalo's official account for the class groups | It works only in [groups it owns](https://docs.zaloplatforms.com/docs/OA/phu-luc/ma-loi) (error -403) and needs [a paid package](https://docs.zaloplatforms.com/docs/OA/nhom-chat-gmf/general), so every class would have to move to a new group. Zalo locking the personal account stays the biggest risk |
| A second model that checks his replies | Slower, dearer and [poor at it](https://arxiv.org/abs/2606.09863) |
| A vector store, separate services | One centre, one small database |
