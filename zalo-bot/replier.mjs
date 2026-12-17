// Decides when and what the bot replies. Kept apart from bot.mjs so it can be
// tested without a Zalo login (see test-replier.mjs).
//
// Every text message gets an AI answer. Messages sent close together in one chat
// are answered once, after the person pauses. If the AI cannot answer, or a limit
// is reached, the bot stays silent instead of sending an error to the contact.
export function createReplier({ ai, memory, send, log = () => {}, settings }) {
    const { delayMs, maxRepliesPerMinute, maxAiRepliesPerDay } = settings;
    const threads = new Map(); // threadId -> { pending: [], timer, busy, last }
    const sent = [];
    const day = { date: "", count: 0 };

    function underLimits() {
        const now = Date.now();
        while (sent.length && now - sent[0] > 60_000) sent.shift();
        if (sent.length >= maxRepliesPerMinute) return log("Per-minute limit reached, not replying."), false;
        const today = new Date().toDateString();
        if (day.date !== today) Object.assign(day, { date: today, count: 0 });
        if (day.count >= maxAiRepliesPerDay) return log("Daily AI limit reached, not replying."), false;
        sent.push(now);
        day.count++;
        return true;
    }

    async function flush(threadId) {
        const t = threads.get(threadId);
        if (!t || t.busy || !t.pending.length) return;
        t.busy = true;
        const text = t.pending.splice(0).join("\n");
        const last = t.last;
        try {
            if (!underLimits()) return;
            const { text: answer, provider } = await ai.ask([...memory.history(threadId), { role: "user", content: text }]);
            memory.add(threadId, "user", text);
            memory.add(threadId, "assistant", answer);
            await send(answer, last);
            log(`Replied in ${threadId} via ${provider} (${day.count}/${maxAiRepliesPerDay} today)`);
        } catch (e) {
            log("No reply sent:", e?.message || e);
        } finally {
            t.busy = false;
            // Messages that arrived while the AI was answering get their own turn.
            if (t.pending.length) schedule(threadId);
            else threads.delete(threadId);
        }
    }

    function schedule(threadId) {
        const t = threads.get(threadId);
        clearTimeout(t.timer);
        const wait = delayMs[0] + Math.random() * (delayMs[1] - delayMs[0]);
        t.timer = setTimeout(() => flush(threadId), wait);
    }

    // msg: { threadId, text, raw } where raw is whatever send() needs to reply.
    function onMessage({ threadId, text, raw }) {
        if (typeof text !== "string" || !text.trim()) return;
        const t = threads.get(threadId) || { pending: [], timer: null, busy: false, last: null };
        threads.set(threadId, t);
        t.pending.push(text.trim());
        t.last = raw;
        if (!t.busy) schedule(threadId);
    }

    return { onMessage, stats: () => ({ today: day.count, waiting: threads.size }) };
}
