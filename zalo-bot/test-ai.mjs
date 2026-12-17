// Offline check of the AI gateway against a fake local server. Run: node test-ai.mjs
import http from "node:http";
import assert from "node:assert/strict";
import { createGateway, createChatMemory, loadKeys, loadConfig } from "./ai.mjs";

const seen = [];
const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const json = body ? JSON.parse(body) : null;
    seen.push({ url: req.url, headers: req.headers, json });
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    const chat = (text) => send(200, { choices: [{ message: { role: "assistant", content: text } }] });
    if (req.url.startsWith("/limit/")) return send(429, { error: { message: "quota exceeded" } });
    if (req.url.startsWith("/badkey/")) return send(401, { error: { message: "invalid key" } });
    if (req.url.startsWith("/empty/")) return chat("");
    if (req.url.startsWith("/slow/")) return setTimeout(() => chat("too late"), 1500);
    if (req.url === "/good/models") return send(200, { data: [{ id: "b-model" }, { id: "a-model" }] });
    if (req.url.startsWith("/good/")) return chat(" hello from good ");
    if (req.url === "/claude/v1/messages") return send(200, { content: [{ type: "thinking", thinking: "x" }, { type: "text", text: "hi from claude" }] });
    send(404, {});
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const cfg = (providers) => ({ systemPrompt: "SYS", maxTokens: 50, temperature: 0, timeoutMs: 800, historyTurns: 2, providers });
const P = (name, extra = {}) => ({ name, enabled: true, type: "openai", baseUrl: `${base}/${name}`, model: "m", keyName: "K", ...extra });
const keys = { K: "secret-key" };
let pass = 0;
const ok = (label) => { pass++; console.log("ok  ", label); };

// 1. Falls through rate limit, bad key, empty answer and timeout to the working provider.
{
    const logs = [];
    const gw = createGateway({ config: cfg([P("limit"), P("badkey"), P("empty"), P("slow"), P("good")]), keys, log: (m) => logs.push(m) });
    seen.length = 0;
    const r = await gw.ask([{ role: "user", content: "hi" }]);
    assert.equal(r.provider, "good");
    assert.equal(r.text, "hello from good");
    assert.equal(logs.length, 4);
    assert.match(logs.join("\n"), /HTTP 429/); assert.match(logs.join("\n"), /HTTP 401/);
    assert.match(logs.join("\n"), /empty answer/); assert.match(logs.join("\n"), /timed out/);
    const req = seen.find((s) => s.url === "/good/chat/completions");
    assert.equal(req.headers.authorization, "Bearer secret-key");
    assert.deepEqual(req.json.messages[0], { role: "system", content: "SYS" });
    assert.equal(req.json.model, "m");
    ok("fallback past 429, 401, empty answer and timeout; sends key, system prompt, model");
}

// 2. Skips disabled providers, ones with no model and ones with no key; passes extra fields.
{
    const gw = createGateway({ config: cfg([
        P("limit", { enabled: false }), P("badkey", { model: "" }), P("empty", { keyName: "MISSING" }),
        P("good", { extra: { reasoning_effort: "low" } }),
    ]), keys });
    seen.length = 0;
    assert.equal((await gw.ask([{ role: "user", content: "hi" }])).provider, "good");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].json.reasoning_effort, "low");
    assert.deepEqual(gw.status().map((s) => s.state), ["disabled", "no model set", "no key (MISSING in keys.env)", "ready"]);
    ok("skips disabled / no model / no key without calling them; status explains why; extra fields sent");
}

// 3. Anthropic adapter: own headers, system prompt moved out, text blocks only.
{
    const gw = createGateway({ config: cfg([{ name: "claude", type: "anthropic", baseUrl: `${base}/claude`, model: "c", keyName: "K" }]), keys });
    seen.length = 0;
    const r = await gw.ask([{ role: "user", content: "hi" }]);
    assert.equal(r.text, "hi from claude");
    const s = seen[0];
    assert.equal(s.headers["x-api-key"], "secret-key");
    assert.equal(s.headers["anthropic-version"], "2023-06-01");
    assert.equal(s.json.system, "SYS");
    assert.deepEqual(s.json.messages, [{ role: "user", content: "hi" }]);
    ok("Claude adapter: headers, system prompt, text-only answer");
}

// 4. Keyless local provider (Ollama-style) sends no auth header.
{
    const gw = createGateway({ config: cfg([P("good", { keyName: "" })]), keys: {} });
    seen.length = 0;
    await gw.ask([{ role: "user", content: "hi" }]);
    assert.equal(seen[0].headers.authorization, undefined);
    ok("keyless provider works and sends no auth header");
}

// 5. Clear errors when nothing is ready or everything fails.
{
    await assert.rejects(createGateway({ config: cfg([P("good")]), keys: {} }).ask([]), /No AI provider is ready/);
    await assert.rejects(createGateway({ config: cfg([P("limit"), P("badkey")]), keys }).ask([]), /Every AI provider failed[\s\S]*429[\s\S]*401/);
    await assert.rejects(createGateway({ config: cfg([{ ...P("good"), baseUrl: "http://127.0.0.1:1" }]), keys }).ask([]), /Every AI provider failed/);
    ok("clear errors: no key at all, all failing, server not running");
}

// 6. Model listing, chat memory, keys file parsing, shipped config.
{
    assert.deepEqual(await createGateway({ config: cfg([P("good")]), keys }).models("good"), ["a-model", "b-model"]);
    const mem = createChatMemory(2);
    for (let i = 1; i <= 3; i++) { mem.add("t", "user", "q" + i); mem.add("t", "assistant", "a" + i); }
    assert.deepEqual(mem.history("t").map((m) => m.content), ["q2", "a2", "q3", "a3"]);
    mem.clear("t"); assert.deepEqual(mem.history("t"), []);
    const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
    const f = path.join(os.tmpdir(), "zbot-keys-test.env");
    fs.writeFileSync(f, "# comment\r\nA_KEY=abc\r\nB_KEY=\r\n  C_KEY = \"q\" \r\n#D_KEY=no\n");
    assert.deepEqual(loadKeys(f), { A_KEY: "abc", C_KEY: "q" });
    fs.unlinkSync(f);
    const shipped = loadConfig();
    assert.ok(shipped.providers.length >= 5 && shipped.providers.every((p) => p.name && p.type && p.baseUrl));
    ok("model list, chat memory trimming, keys.env parsing (CRLF, quotes, comments), shipped config valid");
}

server.close();
console.log(`\nAll ${pass} checks passed.`);
