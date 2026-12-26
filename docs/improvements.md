# Improvements

What to change next, in this order, and why. Nothing here is built yet. Once an item is built, its facts move to the page it
concerns and it leaves this list. All of them are proposals.

The figures come from the live bot, 19 to 26/12/2026: one class, two since 25/12, much of it testing. They show a direction,
no more.

| Change | What people notice |
|---|---|
| [Real conversations decide what is installed](#real-conversations-decide-what-is-installed) | He does not get worse overnight |
| [An alarm from outside](#an-alarm-from-outside) | Tri hears when Vinh is down |
| [Fewer features](#fewer-features) | Less that can go wrong |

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

**Costs** about 0.30 USD a run (0.01 USD a conversation), more than [AGENTS.md](../AGENTS.md#before-changing-how-he-thinks) allows for
tests, so it waits until Tri agrees to the price.

## An alarm from outside

**Now.** The bot sends its own alerts. If the bot or the server stops, nobody is told.

**Change.** Both parts need Tri's accounts:

- Cloudflare's [tunnel alert](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/monitor-tunnels/notifications/)
  by e-mail covers the server and its connection. No code.
- A service that expects a regular sign of life, such as [Healthchecks](https://healthchecks.io/docs/), covers the bot: the server
  reports only while `health.json` is fresh.

## Fewer features

No new feature before the real conversations work. The log so far shows 56 of his 143 actions in use. After a month of
[turns on record](server.md#why-an-answer-was-wrong-or-slow) (from the end of January 2027), what nobody used is removed. What is switched off on purpose stays: answering families, and his own
comments under marked work.

No class is switched on for answering families ([conduct](conduct.md#in-families-groups)), and
its check of what he promises (`grounding.ts`) goes by word lists, which [AGENTS.md](../AGENTS.md) rules out. Before a class is
switched on, the lists go; comparing dates, times, amounts and links with the facts stays.

## Looked at and dropped

| Idea | Why not |
|---|---|
| Paying the provider to keep the start of the prompt ready | Saves under US$0.20 on the busiest day so far (estimate). The free kind comes with [no guarantee](https://ai.google.dev/gemini-api/docs/caching): a bonus, nothing to build on |
| Zalo's official account for the class groups | It works only in [groups it owns](https://docs.zaloplatforms.com/docs/OA/phu-luc/ma-loi) (error -403) and needs [a paid package](https://docs.zaloplatforms.com/docs/OA/nhom-chat-gmf/general), so every class would have to move to a new group. Zalo locking the personal account stays the biggest risk |
| A second model that checks his replies | Slower, dearer and [poor at it](https://arxiv.org/abs/2606.09863). The one narrow question that is asked, whether he did what he says, is [built](architecture.md#4-how-a-message-flows) |
| A vector store, splitting the bot into services | One centre, one small database |
