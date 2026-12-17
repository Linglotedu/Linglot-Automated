// AI gateway: one ask() function in front of several AI providers.
// Providers and their order live in ai-config.json, keys in keys.env.
//
// Command line:
//   node ai.mjs status               which providers are ready
//   node ai.mjs test "xin chào"      ask a question, show which provider answered
//   node ai.mjs models <provider>    list the model IDs a provider offers
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function loadKeys(file = path.join(HERE, "keys.env")) {
    const keys = {};
    if (!fs.existsSync(file)) return keys;
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m && m[2] && !line.trim().startsWith("#")) keys[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
    return keys;
}

export function loadConfig(file = path.join(HERE, "ai-config.json")) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

class ProviderError extends Error {
    constructor(provider, status, detail) {
        super(`${provider}: ${status ? "HTTP " + status : "error"} ${detail}`.trim());
        this.status = status;
    }
}

async function post(url, headers, body, timeoutMs, name) {
    let res;
    try {
        res = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json", ...headers },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (e) {
        throw new ProviderError(name, 0, e.name === "TimeoutError" ? "timed out" : e.cause?.code || e.message);
    }
    const text = await res.text();
    if (!res.ok) throw new ProviderError(name, res.status, text.slice(0, 200).replace(/\s+/g, " "));
    try { return JSON.parse(text); } catch { throw new ProviderError(name, res.status, "reply was not JSON"); }
}

// OpenAI-style chat API: Gemini, Groq, OpenRouter, DeepSeek, Ollama and most others.
async function callOpenAI(p, key, messages, cfg) {
    const headers = key ? { authorization: `Bearer ${key}` } : {};
    const data = await post(`${p.baseUrl.replace(/\/$/, "")}/chat/completions`, headers, {
        model: p.model,
        messages,
        max_tokens: cfg.maxTokens,
        temperature: cfg.temperature,
        ...(p.extra || {}),
    }, cfg.timeoutMs, p.name);
    return data.choices?.[0]?.message?.content;
}

// Anthropic's own API (Claude).
async function callAnthropic(p, key, messages, cfg) {
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const data = await post(`${p.baseUrl.replace(/\/$/, "")}/v1/messages`, {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
    }, {
        model: p.model,
        max_tokens: cfg.maxTokens,
        temperature: cfg.temperature,
        ...(system ? { system } : {}),
        messages: messages.filter((m) => m.role !== "system"),
        ...(p.extra || {}),
    }, cfg.timeoutMs, p.name);
    return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
}

const ADAPTERS = { openai: callOpenAI, anthropic: callAnthropic };

export function createGateway({ config = loadConfig(), keys = loadKeys(), log = () => {} } = {}) {
    const ready = () => config.providers.filter((p) =>
        p.enabled !== false && p.model && ADAPTERS[p.type] && (!p.keyName || keys[p.keyName]));

    function status() {
        return config.providers.map((p) => {
            let state = "ready";
            if (p.enabled === false) state = "disabled";
            else if (!ADAPTERS[p.type]) state = `unknown type "${p.type}"`;
            else if (!p.model) state = "no model set";
            else if (p.keyName && !keys[p.keyName]) state = `no key (${p.keyName} in keys.env)`;
            return { name: p.name, model: p.model, state };
        });
    }

    // messages: [{ role: "user" | "assistant", content }]. Returns { text, provider }.
    async function ask(messages) {
        const list = ready();
        if (!list.length) throw new Error("No AI provider is ready. Put a key in keys.env (node ai.mjs status shows what is missing).");
        const full = config.systemPrompt ? [{ role: "system", content: config.systemPrompt }, ...messages] : messages;
        const errors = [];
        for (const p of list) {
            try {
                const text = (await ADAPTERS[p.type](p, keys[p.keyName], full, config))?.trim();
                if (!text) throw new ProviderError(p.name, 0, "empty answer");
                return { text, provider: p.name };
            } catch (e) {
                errors.push(e.message);
                log(`AI ${p.name} failed, trying the next one: ${e.message}`);
            }
        }
        throw new Error("Every AI provider failed:\n  " + errors.join("\n  "));
    }

    async function models(name) {
        const p = config.providers.find((x) => x.name === name);
        if (!p) throw new Error(`No provider called "${name}" in ai-config.json`);
        const key = keys[p.keyName];
        const headers = p.type === "anthropic"
            ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
            : key ? { authorization: `Bearer ${key}` } : {};
        const url = `${p.baseUrl.replace(/\/$/, "")}${p.type === "anthropic" ? "/v1/models" : "/models"}`;
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(config.timeoutMs) });
        if (!res.ok) throw new Error(`${name}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
        return ((await res.json()).data || []).map((m) => m.id).sort();
    }

    return { ask, status, models };
}

// Keeps a short memory per chat, so follow-up questions make sense.
export function createChatMemory(turns = 6) {
    const threads = new Map();
    return {
        history(id) { return threads.get(id) || []; },
        add(id, role, content) {
            const h = [...(threads.get(id) || []), { role, content }];
            threads.set(id, h.slice(-turns * 2));
        },
        clear(id) { threads.delete(id); },
    };
}

// ---- command line ----------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [cmd, ...rest] = process.argv.slice(2);
    const gw = createGateway({ log: (m) => console.log(m) });
    try {
        if (cmd === "test") {
            const q = rest.join(" ") || "Xin chào! Bạn là ai?";
            const t = Date.now();
            const { text, provider } = await gw.ask([{ role: "user", content: q }]);
            console.log(`[${provider}, ${((Date.now() - t) / 1000).toFixed(1)}s]\n${text}`);
        } else if (cmd === "models") {
            console.log((await gw.models(rest[0])).join("\n"));
        } else {
            for (const s of gw.status()) console.log(`${s.name.padEnd(11)} ${String(s.model || "-").padEnd(26)} ${s.state}`);
            if (cmd !== "status") console.log('\nAlso: node ai.mjs test "question"   |   node ai.mjs models <provider>');
        }
    } catch (e) {
        console.error(e.message);
        process.exitCode = 1;
    }
}
