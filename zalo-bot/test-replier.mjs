// Offline check of the reply logic, with a fake AI and a fake Zalo. Run: node test-replier.mjs
import assert from "node:assert/strict";
import { createReplier } from "./replier.mjs";
import { createChatMemory } from "./ai.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
const ok = (label) => { pass++; console.log("ok  ", label); };

function setup({ fail = false, aiDelay = 0, perMinute = 5, perDay = 100 } = {}) {
    const asked = [], sent = [], logs = [];
    const ai = {
        async ask(messages) {
            asked.push(messages);
            await sleep(aiDelay);
            if (fail) throw new Error("Every AI provider failed");
            return { text: "answer to: " + messages.at(-1).content, provider: "fake" };
        },
    };
    const r = createReplier({
        ai, memory: createChatMemory(6), log: (...a) => logs.push(a.join(" ")),
        settings: { delayMs: [50, 60], maxRepliesPerMinute: perMinute, maxAiRepliesPerDay: perDay },
        send: async (text, raw) => { sent.push({ text, thread: raw.threadId }); },
    });
    const msg = (threadId, text) => r.onMessage({ threadId, text, raw: { threadId } });
    return { r, msg, asked, sent, logs };
}

// 1. A normal message (no /ai needed) gets an answer, after the delay, not before.
{
    const s = setup();
    s.msg("A", "Shop mở cửa mấy giờ?");
    await sleep(30);
    assert.equal(s.sent.length, 0);
    await sleep(80);
    assert.deepEqual(s.sent, [{ text: "answer to: Shop mở cửa mấy giờ?", thread: "A" }]);
    ok("plain message answered, after waiting for the pause");
}

// 2. A burst of messages becomes one question and one reply.
{
    const s = setup();
    s.msg("A", "chào shop"); await sleep(20);
    s.msg("A", "cho mình hỏi"); await sleep(20);
    s.msg("A", "giá áo bao nhiêu?");
    await sleep(120);
    assert.equal(s.asked.length, 1);
    assert.equal(s.asked[0].at(-1).content, "chào shop\ncho mình hỏi\ngiá áo bao nhiêu?");
    assert.equal(s.sent.length, 1);
    ok("burst of 3 messages -> one AI call, one reply");
}

// 3. Separate chats are answered separately, with their own memory.
{
    const s = setup();
    s.msg("A", "q1"); s.msg("B", "q2");
    await sleep(120);
    assert.deepEqual(s.sent.map((x) => x.thread).sort(), ["A", "B"]);
    s.msg("A", "follow-up");
    await sleep(120);
    const lastAsk = s.asked.at(-1);
    assert.deepEqual(lastAsk.map((m) => m.content), ["q1", "answer to: q1", "follow-up"]);
    ok("chats kept apart; follow-up sees that chat's history only");
}

// 4. Message arriving while the AI is busy gets its own reply afterwards.
{
    const s = setup({ aiDelay: 100 });
    s.msg("A", "first");
    await sleep(80);           // AI is now working on "first"
    s.msg("A", "second");
    await sleep(400);
    assert.deepEqual(s.sent.map((x) => x.text), ["answer to: first", "answer to: second"]);
    ok("message during a slow AI answer is answered next, not lost or merged wrongly");
}

// 5. AI failure: silent to the contact, logged.
{
    const s = setup({ fail: true });
    s.msg("A", "hello");
    await sleep(120);
    assert.equal(s.sent.length, 0);
    assert.match(s.logs.join("\n"), /No reply sent: Every AI provider failed/);
    ok("AI down -> no error message sent to the contact, just a log line");
}

// 6. Per-minute and daily limits: silent beyond them.
{
    const s = setup({ perMinute: 2 });
    for (const t of ["A", "B", "C"]) s.msg(t, "hi");
    await sleep(120);
    assert.equal(s.sent.length, 2);
    assert.match(s.logs.join("\n"), /Per-minute limit/);
    const d = setup({ perDay: 1 });
    d.msg("A", "hi"); d.msg("B", "hi");
    await sleep(120);
    assert.equal(d.sent.length, 1);
    assert.match(d.logs.join("\n"), /Daily AI limit/);
    ok("per-minute and daily caps respected, silently");
}

// 7. Stickers/images (non-text) and blank messages are ignored.
{
    const s = setup();
    s.r.onMessage({ threadId: "A", text: { type: "sticker" }, raw: { threadId: "A" } });
    s.msg("A", "   ");
    await sleep(120);
    assert.equal(s.asked.length, 0);
    ok("non-text and blank messages ignored");
}

console.log(`\nAll ${pass} checks passed.`);
