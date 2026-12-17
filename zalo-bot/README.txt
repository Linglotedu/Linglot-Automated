Zalo Bot (test bot on a personal Zalo account, using zca-js)
===========================================================

Start:   double-click "Zalo Bot.cmd". A black window shows what the bot is doing.
Stop:    press Ctrl+C in that window, or close it.

First start
  A QR image opens. On the phone signed in to the account you want the bot on
  (Zalo 3's account), open Zalo > the QR scanner, scan it and confirm.
  The session is then saved in credentials.json, so later starts need no QR.

What it answers
  Every text message in a direct chat gets an AI answer (needs one key in keys.env).
  - If someone sends several messages in a row, it waits until they pause for a
    few seconds and answers them all in one reply.
  - It remembers the last few exchanges per chat until the bot is restarted.
  - Stickers, photos and files are ignored. Groups are ignored unless
    ANSWER_GROUPS is set to true at the top of bot.mjs.
  - If the AI fails or a limit is reached, it stays silent (the black window
    says why) rather than sending an error message to the contact.

Turning on AI (the "gateway")
  1. Get ONE key. Cheapest first:
       Gemini   free, no card       https://aistudio.google.com/apikey
       Groq     free plan           https://console.groq.com/keys
       OpenRouter free ":free" models, small daily limit   https://openrouter.ai/keys
       DeepSeek paid, very cheap    https://platform.deepseek.com/api_keys
       Claude   paid                https://console.anthropic.com/settings/keys
  2. Open keys.env in Notepad and paste it after the matching "=".
  3. Check it: open a terminal in this folder and run
       node ai.mjs status          shows which providers are ready
       node ai.mjs test "xin chào"  asks a question and shows who answered
  4. Restart the bot. Without any key the bot signs in but never replies.
  With several keys, the bot uses the first ready provider in ai-config.json and
  falls back to the next one if it hits a limit or fails. Change the order, models,
  the bot's personality (systemPrompt) or answer length (maxTokens) in ai-config.json.
  "node ai.mjs models gemini" lists the model names a provider currently offers.
  Free tiers may use your messages to improve their products (Gemini says so).

Things to know
  - It runs as that account's "Zalo Web" session. The Zalo 3 PC app keeps working,
    but opening the same account at chat.zalo.me in a browser stops the bot.
  - credentials.json (the Zalo login) and keys.env (the AI keys) are private.
    Do not share or upload them; .gitignore keeps both out of git. keys.env.example
    is the blank template that is committed, and the launcher copies it to keys.env
    if keys.env is missing. Delete credentials.json to force a new QR sign-in.
  - This is unofficial: Zalo can lock accounts that use it. The bot waits 3-8 seconds
    after the last message before replying, sends at most 5 replies a minute and
    100 a day (settings at the top of bot.mjs).
  - It also answers chats you are having yourself from the Zalo 3 app or phone,
    since it cannot tell you are there.
  - "node test-ai.mjs" and "node test-replier.mjs" check the gateway and the reply
    logic offline, with a fake AI and a fake Zalo.
  - Needs Node.js 18 or newer (this PC has 20). Library: zca-js 2.4.0.
