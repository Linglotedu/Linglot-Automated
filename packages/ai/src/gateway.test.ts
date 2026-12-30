import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { aiIsAway, coreMigrations, migrate, openDatabase, SettingsRegistry, type AlertEvent, type Db, type Tier } from "@linglot/core";
import { FakeClock } from "@linglot/testkit";
import { aiMigrations } from "./migrations.js";
import { AiBudgetError, AiPromptError, AiSchemaError, AiUnavailableError } from "./errors.js";
import { createAiGateway, type AiGateway } from "./gateway.js";
import { registerAiSettings, type ProviderConfig } from "./settings.js";

type Body = { model: string; system?: string; top_k?: number; reasoning_effort?: string; reasoning?: unknown; temperature?: number; provider?: unknown; response_format?: { type: string }; messages: { role: string; content: unknown }[] };
type Req = { url: string; headers: Record<string, string>; json: Body };
type Handler = (req: Req) => Response | Promise<Response>;

const json = (obj: unknown, status = 200): Response => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
const chat = (text: string, usage?: { prompt_tokens: number; completion_tokens: number }): Response =>
  json({ choices: [{ message: { role: "assistant", content: text } }], ...(usage ? { usage } : {}) });

const P = (name: string, extra: Partial<ProviderConfig> = {}): ProviderConfig => ({
  name, enabled: true, type: "openai", baseUrl: `https://${name}.test/v1`, model: "m", keyName: "K", extra: {}, tiers: ["fast", "vision", "writer"], ...extra,
});

const OPTS = { tier: "fast", feature: "test-feature", prompt: "t" } as const;

let dir: string;
let db: Db;
let clock: FakeClock;
let settings: SettingsRegistry;
let alerts: AlertEvent[];
let seen: Req[];
let routes: Record<string, Handler>;
let secrets: Record<string, string>;
let warnings: unknown[];
let pauses: number[];

const fetchImpl: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  const req: Req = { url, headers, json: (typeof init?.body === "string" ? JSON.parse(init.body) : null) as Body };
  seen.push(req);
  const host = new URL(url).hostname.split(".")[0]!;
  const handler = routes[host];
  if (!handler) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  return handler(req);
};

function gateway(emit?: (e: AlertEvent) => Promise<void>, secondAfterMs?: number): AiGateway {
  return createAiGateway({
    db, clock, settings, fetchImpl, promptsRoot: dir, mediaRoot: dir,
    getSecret: (n) => Promise.resolve(secrets[n]),
    log: { warn: (o) => void warnings.push(o) },
    events: { emit: (_k, e) => (emit ? emit(e) : (alerts.push(e), Promise.resolve())) },
    pause: (ms) => (pauses.push(ms), Promise.resolve()),
    ...(secondAfterMs === undefined ? {} : { secondAfterMs }),
  });
}

const useProviders = (list: ProviderConfig[]): void => settings.setOverride("ai", "providers", list, "test", "test");
const callsOf = (host: string): Req[] => seen.filter((r) => r.url.startsWith(`https://${host}.test`));
const rows = (): { provider: string; ok: number; feature: string; tier: string; prompt_id: string; prompt_version: number; cost_usd: number; input_tokens: number; output_tokens: number; prompt_tokens: number | null; cached_tokens: number | null; ms: number; error: string | null }[] =>
  db.prepare("SELECT * FROM ai_calls ORDER BY id").all() as never;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-ai-dữ liệu-"));
  writeFileSync(join(dir, "t.v1.md"), "OLD");
  writeFileSync(join(dir, "t.v2.md"), "SYS PROMPT\n");
  db = openDatabase(":memory:");
  clock = new FakeClock(new Date("2026-12-18T03:00:00Z"));
  migrate(db, [...coreMigrations(), ...aiMigrations()], { ownerOrder: ["core", "ai"], clock });
  settings = new SettingsRegistry(db, { now: () => clock.now(), logger: { warn: () => {} } });
  registerAiSettings(settings);
  alerts = [];
  seen = [];
  routes = {};
  secrets = { K: "secret-key" };
  warnings = [];
  pauses = [];
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("fallback and provider selection", () => {
  it("falls through 429, 401, an empty answer, a tool call written as text and a timeout to the working provider", async () => {
    routes.limit = () => json({ error: { message: "quota" } }, 429);
    routes.badkey = () => json({}, 401);
    routes.empty = () => chat("");
    routes.written = () => chat("<tool_call> open_skill {} </tool_call>");
    routes.named = () => chat('<open_skill name="staff"/>');
    routes.good = () => chat(" hello from good ");
    routes.slow = () => new Promise(() => {}); // never answers; the abort signal ends the call
    const f = fetchImpl;
    const hanging: typeof fetch = (input, init) =>
      new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).hostname.startsWith("slow")
        ? new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
        : f(input, init);
    useProviders([P("limit"), P("badkey"), P("empty"), P("written"), P("named"), P("slow"), P("good", { extra: { reasoning_effort: "low" } })]);
    const gw = createAiGateway({ db, clock, settings, fetchImpl: hanging, promptsRoot: dir, mediaRoot: dir, getSecret: (n) => Promise.resolve(secrets[n]), log: { warn: () => {} }, events: { emit: () => Promise.resolve() } });

    // A small check waits less long than the settings say, for each of them.
    expect(await gw.write({ text: "hi", system: "EXTRA" }, { ...OPTS, timeoutMs: 40 })).toBe("hello from good");

    const req = callsOf("good")[0]!;
    expect(req.headers.authorization).toBe("Bearer secret-key");
    expect(req.json.model).toBe("m");
    expect(req.json.reasoning_effort).toBe("low");
    expect(req.json.messages[0]).toEqual({ role: "system", content: "SYS PROMPT\n\nEXTRA" });
    expect(req.json.messages[1]).toEqual({ role: "user", content: "hi" });
    expect(rows().map((r) => [r.provider, r.ok])).toEqual([["limit", 0], ["badkey", 0], ["empty", 0], ["written", 0], ["named", 0], ["slow", 0], ["good", 1]]);
  });

  it("skips disabled, model-less and key-less providers without calling them, and status says why", async () => {
    routes.a = () => chat("no");
    routes.b = () => chat("no");
    routes.c = () => chat("no");
    routes.good = () => chat("yes");
    useProviders([P("a", { enabled: false }), P("b", { model: "" }), P("c", { keyName: "MISSING" }), P("good")]);
    const gw = gateway();
    expect(await gw.write({ text: "hi" }, OPTS)).toBe("yes");
    expect(seen).toHaveLength(1);
    expect((await gw.status()).map((s) => s.state)).toEqual(["disabled", "no-model", "no-key", "ready"]);
  });

  it("uses only providers that list the requested tier, with an image too", async () => {
    routes.fastonly = () => chat("fast");
    routes.seer = () => chat("saw it");
    useProviders([P("fastonly", { tiers: ["fast"] }), P("seer", { tiers: ["vision"] })]);
    const gw = gateway();
    expect(await gw.write({ text: "x" }, OPTS)).toBe("fast");
    const img = join(dir, "ảnh thử.png");
    writeFileSync(img, Buffer.from([1, 2, 3]));
    expect(await gw.write({ text: "what is this", images: [img] }, { ...OPTS, tier: "vision" })).toBe("saw it");
    const body = callsOf("seer")[0]!.json;
    expect(body.messages[1]!.content).toEqual([
      { type: "text", text: "what is this" },
      { type: "image_url", image_url: { url: `data:image/png;base64,${Buffer.from([1, 2, 3]).toString("base64")}` } },
    ]);
    expect(rows().at(-1)!.tier).toBe("vision");
    await expect(gw.write({ text: "x" }, { ...OPTS, tier: "writer" })).rejects.toThrow(AiUnavailableError);
    // The level is the one the caller names: a talk about a picture stays with the model that talks.
    expect(await gw.write({ images: [img] }, OPTS)).toBe("fast");
  });

  it("sends Anthropic requests with their own headers, system field, image blocks and text-only answer", async () => {
    routes.claude = () => json({ content: [{ type: "thinking", thinking: "x" }, { type: "text", text: "hi from claude" }], usage: { input_tokens: 10, output_tokens: 4 } });
    useProviders([P("claude", { type: "anthropic", baseUrl: "https://claude.test", extra: { top_k: 5 } })]);
    const img = join(dir, "a.jpg");
    writeFileSync(img, Buffer.from([9]));
    expect(await gateway().write({ text: "hi", images: [img] }, OPTS)).toBe("hi from claude");
    const r = seen[0]!;
    expect(r.url).toBe("https://claude.test/v1/messages");
    expect(r.headers["x-api-key"]).toBe("secret-key");
    expect(r.headers["anthropic-version"]).toBe("2023-06-01");
    expect(r.json.system).toBe("SYS PROMPT");
    expect(r.json.top_k).toBe(5);
    expect(r.json.messages).toEqual([{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: Buffer.from([9]).toString("base64") } },
      { type: "text", text: "hi" },
    ] }]);
    expect(rows()[0]).toMatchObject({ input_tokens: 10, output_tokens: 4 });
  });

  it("a keyless provider sends no auth header", async () => {
    routes.good = () => chat("ok");
    useProviders([P("good", { keyName: "" })]);
    secrets = {};
    await gateway().write({ text: "hi" }, OPTS);
    expect(seen[0]!.headers.authorization).toBeUndefined();
  });

  it("asks the next model as well when the writer has been silent for long: the first answer counts, and the other call is counted when it ends", async () => {
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
    const used = { prompt_tokens: 100, completion_tokens: 10 };
    routes.slow = async () => (await wait(200), chat("late", used));
    routes.next = async () => (await wait(10), chat("in time", used));
    routes.third = () => chat("third");
    useProviders([P("slow"), P("next"), P("third")]);
    const gw = gateway(undefined, 50);
    expect(await gw.write({ text: "hi" }, { ...OPTS, tier: "writer" })).toBe("in time");
    await wait(250);
    expect(rows().map((r) => [r.provider, r.ok, r.output_tokens])).toEqual([["next", 1, 10], ["slow", 1, 10]]);
    // The second gives no answer: the first one's is waited for, and nobody else is asked.
    routes.next = () => chat("");
    expect(await gw.write({ text: "hi" }, { ...OPTS, tier: "writer" })).toBe("late");
    // Both give none: the third is asked.
    routes.slow = async () => (await wait(200), json({}, 503));
    expect(await gw.write({ text: "hi" }, { ...OPTS, tier: "writer" })).toBe("third");
    // An answer in time is one call; other work waits for its own model as before.
    seen = [];
    routes.slow = () => chat("at once");
    expect(await gw.write({ text: "hi" }, { ...OPTS, tier: "writer" })).toBe("at once");
    routes.slow = async () => (await wait(120), chat("late"));
    expect(await gw.write({ text: "hi" }, OPTS)).toBe("late");
    expect(seen.map((r) => new URL(r.url).hostname)).toEqual(["slow.test", "slow.test"]);
  });

  it("asks a busy model once more after a pause when nobody else does its work, and always with handwriting", async () => {
    let n = 0;
    routes.busy = () => (n++ === 0 ? json({}, 429) : chat("at last"));
    routes.other = () => chat("other");
    useProviders([P("busy"), P("other", { keyName: "NOT_THERE" })]);
    await expect(gateway().write({ text: "x" }, OPTS)).resolves.toBe("at last");
    expect([pauses, rows().map((r) => [r.provider, r.ok])]).toEqual([[8000], [["busy", 0], ["busy", 1]]]);
    n = 0;
    useProviders([P("busy"), P("other")]);
    await expect(gateway().write({ text: "x" }, OPTS)).resolves.toBe("other");
    // A child's handwriting is worth the wait: whoever stands in reads it less well.
    n = 0;
    useProviders([P("busy"), P("other")]);
    await expect(gateway().write({ text: "x" }, { ...OPTS, tier: "vision" })).resolves.toBe("at last");
    routes.busy = () => json({}, 429);
    await expect(gateway().write({ text: "x" }, { ...OPTS, tier: "vision" })).resolves.toBe("other");
    useProviders([P("busy")]);
    await expect(gateway().write({ text: "x" }, OPTS)).rejects.toThrow(/429[\s\S]*429/);
    expect(pauses).toEqual([8000, 8000, 8000, 8000]);
  });

  it("gives a busy model its second try also after two failures, and as the one trial after the breaker's rest", async () => {
    const replies = [500, 500, 429, 200, 500, 500, 500, 429, 200, 200];
    routes.busy = () => (replies[0] === 200 ? (replies.shift(), chat("ok")) : json({}, replies.shift()));
    useProviders([P("busy")]);
    const g = gateway();
    const ask = async (times: number): Promise<string[]> => {
      const said: string[] = [];
      for (let i = 0; i < times; i++) said.push(await g.write({ text: "x" }, OPTS).catch(() => "failed"));
      return said;
    };
    expect(await ask(3)).toEqual(["failed", "failed", "ok"]);
    expect(await ask(4)).toEqual(["failed", "failed", "failed", "failed"]);
    expect(replies).toEqual([429, 200, 200]);
    await clock.leap(11 * 60_000);
    expect(await ask(2)).toEqual(["ok", "ok"]);
  });

  describe("a free model before the paid one", () => {
    let refusals: number;
    const free = (perMinute: number, perDay = 1000): void => useProviders([P("free", { model: "f", only: ["t"], free: { perMinute, perDay }, tiers: ["fast", "look", "vision", "writer"] }), P("paid", { tiers: ["fast", "look", "vision", "writer"] })]);
    const asked = (): string[] => rows().map((r) => `${r.provider}${r.ok ? "" : " refused"}`);
    beforeEach(() => {
      refusals = 0;
      routes.free = () => (refusals-- > 0 ? json({}, 429) : chat("for nothing"));
      routes.paid = () => chat("paid");
    });

    it("answers first; when it refuses somebody who waits, the paid one does at once, and it is asked again the next time, however often it refused", async () => {
      free(50);
      const gw = gateway();
      expect(await gw.write({ text: "x" }, OPTS)).toBe("for nothing");
      refusals = 5;
      await clock.advance(2000);
      for (let i = 0; i < 5; i++, await clock.advance(2000)) expect(await gw.write({ text: "x" }, { ...OPTS, tier: "writer" })).toBe("paid");
      expect(await gw.write({ text: "x" }, { ...OPTS, tier: "writer" })).toBe("for nothing");
      expect(pauses).toEqual([]);
      expect(asked()).toEqual(["free", ...Array.from({ length: 5 }, () => ["free refused", "paid"]).flat(), "free"]);
    });

    it("is passed over for a question it is worse at", async () => {
      free(50);
      expect(await gateway().write({ text: "x" }, { ...OPTS, tier: "vision", exactPlaces: true })).toBe("paid");
      expect(asked()).toEqual(["paid"]);
    });

    it("is asked once more where nobody waits: background work, pictures, handwriting", async () => {
      free(50);
      const gw = gateway();
      for (const o of [{ background: true }, { tier: "look" }, { tier: "vision" }] as const) {
        refusals = 1;
        expect(await gw.write({ text: "x" }, { ...OPTS, ...o })).toBe("for nothing");
        await clock.advance(60_000);
      }
      expect(pauses).toEqual([1200, 1200, 1200]);
      refusals = 2;
      expect(await gw.write({ text: "x" }, { ...OPTS, background: true })).toBe("paid");
      expect(asked().slice(-3)).toEqual(["free refused", "free refused", "paid"]);
    });

    it("is asked no oftener a minute and a day than its account allows, which counts the calls of all its free models", async () => {
      const T = { tiers: ["fast"] as Tier[], only: ["t"], free: { perMinute: 2, perDay: 3 } };
      useProviders([P("free", { model: "f", ...T, tiers: ["fast", "writer"] }), P("other", { model: "o", ...T, tiers: ["look"] }), P("paid", { tiers: ["fast", "look", "writer"] })]);
      routes.other = () => chat("for nothing too");
      const gw = gateway();
      for (const tier of ["fast", "look", "fast"] as const) await gw.write({ text: "x" }, { ...OPTS, tier });
      await clock.advance(61_000);
      for (let i = 0; i < 2; i++) await gw.write({ text: "x" }, OPTS);
      expect(asked()).toEqual(["free", "other", "paid", "free", "paid"]);
      await clock.advance(24 * 3_600_000);
      expect(await gw.write({ text: "x" }, OPTS)).toBe("for nothing");
    });

    it("is asked one after another, evenly over the minute, where nobody waits; whoever waits, or would have to for too long, gets the paid one", async () => {
      free(4);
      const gw = gateway(), together = await Promise.all(Array.from({ length: 12 }, () => gw.write({ text: "x" }, { ...OPTS, tier: "vision" })));
      expect(pauses).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => n * 15_000));
      expect(together.filter((x) => x === "for nothing")).toHaveLength(9);
      expect(await gw.write({ text: "x" }, OPTS)).toBe("paid");
    });

    it("is counted model by model where its account does, in a day that begins in California, and is not asked twice there", async () => {
      const T = { tiers: ["vision"] as Tier[], only: ["t"], free: { perMinute: 5, perDay: 2, perModel: true } };
      useProviders([P("free", { model: "f", ...T }), P("other", { model: "o", ...T }), P("paid", { tiers: ["vision"] })]);
      routes.other = () => chat("for nothing too");
      const gw = gateway(), ask = (): Promise<string> => gw.write({ text: "x" }, { ...OPTS, tier: "vision" });
      for (const answer of ["for nothing", "for nothing", "for nothing too"]) expect(await ask()).toBe(answer);
      // Refused before its number is reached: used up elsewhere, and left alone until its next day.
      const rest = asked().length;
      routes.other = () => json({}, 429);
      for (let i = 0; i < 3; i++) expect(await ask()).toBe("paid");
      expect(asked().slice(rest)).toEqual(["other refused", "paid", "paid", "paid"]);
      await clock.set(new Date("2026-12-18T07:59:00Z")); // 23:59 there
      expect(await ask()).toBe("paid");
      await clock.set(new Date("2026-12-18T08:01:00Z")); // for UTC the same day
      expect(await ask()).toBe("for nothing");
    });

    it("is asked only what it was tried on", async () => {
      writeFileSync(join(dir, "new.v1.md"), "NEW");
      free(50);
      expect(await gateway().write({ text: "x" }, { ...OPTS, prompt: "new" })).toBe("paid");
      expect(asked()).toEqual(["paid"]);
    });

    it("is not locked out for good when the one call after its rest is refused", async () => {
      free(50);
      const gw = gateway();
      routes.free = () => json({}, 500);
      for (let i = 0; i < 3; i++) await gw.write({ text: "x" }, OPTS);
      await clock.advance(11 * 60_000);
      refusals = 1;
      routes.free = () => (refusals-- > 0 ? json({}, 429) : chat("for nothing"));
      expect(await gw.write({ text: "x" }, OPTS)).toBe("paid");
      await clock.advance(2000);
      expect(await gw.write({ text: "x" }, OPTS)).toBe("for nothing");
    });

    it("rests like any other when it fails for a reason of its own, and what it answers never makes the paid one look dead", async () => {
      free(50);
      const gw = gateway();
      await gw.write({ text: "x" }, OPTS);
      await clock.advance(2000);
      routes.free = () => json({}, 500);
      for (let i = 0; i < 4; i++, await clock.advance(2000)) expect(await gw.write({ text: "x" }, OPTS)).toBe("paid");
      expect(asked().filter((x) => x === "free refused")).toHaveLength(3);
      routes.free = () => chat("for nothing");
      for (let i = 0; i < 10; i++) {
        await clock.advance(11 * 60_000);
        expect(await gw.write({ text: "x" }, OPTS)).toBe("for nothing");
      }
      // One bad call of the paid one after two hours without any: no "has not answered since".
      refusals = 9;
      routes.free = () => json({}, 429);
      routes.paid = () => json({}, 500);
      await expect(gw.write({ text: "x" }, OPTS)).rejects.toThrow("Every AI provider failed");
      expect(alerts).toEqual([]);
    });
  });

  it("tells of no model as down because another one answers other questions of the same kind", async () => {
    writeFileSync(join(dir, "other.v1.md"), "OTHER");
    useProviders([P("close", { model: "c", only: ["t"], tiers: ["vision"] }), P("paid", { tiers: ["vision"] })]);
    routes.close = () => chat("close");
    routes.paid = () => chat("paid");
    const gw = gateway(), ask = (prompt: string): Promise<string> => gw.write({ text: "x" }, { ...OPTS, tier: "vision", prompt });
    const often = async (prompt: string, answer: string): Promise<void> => { for (let i = 0; i < 10; i++, await clock.advance(11 * 60_000)) expect(await ask(prompt)).toBe(answer); };
    // Two hours of work for one of them, then the other fails at its own.
    await often("t", "close");
    await often("other", "paid");
    routes.close = () => json({}, 500);
    expect(await ask("t")).toBe("paid");
    routes.close = () => chat("close");
    await clock.advance(11 * 60_000);
    await often("t", "close");
    routes.paid = () => json({}, 500);
    await expect(ask("other")).rejects.toThrow("Every AI provider failed");
    expect(alerts).toEqual([]);
  });

  it("gives clear errors: nothing ready, everything failing, server not running", async () => {
    useProviders([P("good")]);
    secrets = {};
    await expect(gateway().write({ text: "x" }, OPTS)).rejects.toThrow(/No AI provider is ready/);
    secrets = { K: "k" };
    routes.limit = () => json({}, 429);
    routes.badkey = () => json({}, 401);
    useProviders([P("limit"), P("badkey")]);
    await expect(gateway().write({ text: "x" }, OPTS)).rejects.toThrow(/Every AI provider failed[\s\S]*429[\s\S]*401/);
    useProviders([P("down")]);
    await expect(gateway().write({ text: "x" }, OPTS)).rejects.toThrow(/Every AI provider failed[\s\S]*down/);
  });

  it("tells a person once a day when the account is refused, not when a server is only busy", async () => {
    useProviders([P("unpaid")]);
    routes.unpaid = () => json({}, 503);
    await expect(gateway().write({ text: "x" }, OPTS)).rejects.toThrow(/503/);
    expect(alerts).toEqual([]);
    routes.unpaid = () => json({}, 402);
    for (let n = 0; n < 2; n++) await expect(gateway().write({ text: "x" }, OPTS)).rejects.toMatchObject({ name: "AiUnavailableError", called: true });
    expect(alerts).toMatchObject([{ level: "critical", key: "ai-unpaid", titleVi: "Tài khoản AI “unpaid” cần thanh toán" }]);
  });

  it("names the account that is refused also while another one does its work, so that it does not stay unseen", async () => {
    useProviders([P("unpaid"), P("good")]);
    routes.unpaid = () => json({}, 402);
    routes.good = () => chat("ok");
    for (let n = 0; n < 2; n++) expect(await gateway().write({ text: "x" }, OPTS)).toBe("ok");
    expect(alerts).toMatchObject([{ level: "warn", key: "ai-unpaid:unpaid", titleVi: "Tài khoản AI “unpaid” cần thanh toán", detailVi: expect.stringContaining("Vinh đang chạy bằng “good”") as string }]);
    // The other one is refused too: now he stands still, which is another message.
    routes.good = () => json({}, 401);
    await expect(gateway().write({ text: "x" }, OPTS)).rejects.toThrow(AiUnavailableError);
    expect(alerts.map((a) => [a.level, a.key])).toEqual([["warn", "ai-unpaid:unpaid"], ["critical", "ai-unpaid"]]);
  });

  it("tells once about an account several models share, and by name about each model that is gone", async () => {
    const R = (name: string, tier: Tier) => P(name, { baseUrl: "https://openrouter.ai/api/v1", model: `maker/${name}`, tiers: [tier] });
    useProviders([R("words", "fast"), R("words-2", "fast"), R("eyes", "vision"), P("good")]);
    routes.good = () => chat("ok");
    routes.openrouter = () => json({}, 402);
    for (const tier of ["fast", "vision"] as const) expect(await gateway().write({ text: "x" }, { ...OPTS, tier })).toBe("ok");
    expect(alerts).toMatchObject([{ level: "warn", key: "ai-unpaid:OpenRouter", titleVi: "Tài khoản AI “OpenRouter” cần thanh toán" }]);
    alerts.length = 0;
    routes.openrouter = (r) => (r.json.model === "maker/words-2" ? chat("second") : json({}, 404));
    for (const tier of ["fast", "vision", "fast"] as const) await gateway().write({ text: "x" }, { ...OPTS, tier });
    expect(alerts.map((a) => [a.level, a.key, a.detailVi])).toEqual([
      ["warn", "ai-gone:words", expect.stringMatching(/chạy bằng “words-2”.*thay cho maker\/words\.$/u)],
      ["warn", "ai-gone:eyes", expect.stringMatching(/chạy bằng “good”.*thay cho maker\/eyes\.$/u)],
    ]);
  });

  it("says what waits when only one kind of work has nobody left, and that all of it stands still once nobody is", async () => {
    useProviders([P("unpaid", { tiers: ["vision"] }), P("good", { tiers: ["writer"] })]);
    routes.unpaid = () => json({}, 402);
    const fails = (tier: Tier) => expect(gateway().write({ text: "x" }, { ...OPTS, tier })).rejects.toThrow(/402/);
    await fails("vision");
    expect(alerts).toMatchObject([{ level: "warn", key: "ai-unpaid:unpaid", detailVi: expect.stringContaining("nên Vinh chưa chấm bài được") as string }]);
    routes.good = () => json({}, 402);
    useProviders([P("unpaid"), P("good")]);
    await fails("fast");
    expect(alerts.slice(1)).toMatchObject([{ level: "critical", key: "ai-unpaid", detailVi: expect.stringContaining("nên Vinh chưa trả lời hay đọc ảnh được") as string }]);
  });

  it("a whole account that does not answer: said when it is still so a minute later, once a day, and once that it is back", async () => {
    const R = (name: string, tier: Tier) => P(name, { baseUrl: "https://openrouter.ai/api/v1", model: `maker/${name}`, tiers: [tier] });
    useProviders([R("words", "fast"), R("words-2", "fast"), R("eyes", "look"), P("good", { tiers: ["fast", "look"] })]);
    routes.good = () => chat("ok");
    const ai = gateway();
    /** What was said of accounts: the models that are down have their own messages beside these. */
    const ofAccounts = () => alerts.filter((x) => !/^ai-(?:odd|back):(?:words|eyes)/u.test(x.key));
    const ask = (tier: Tier = "fast") => ai.write({ text: "x" }, { ...OPTS, tier });
    const later = (min: number) => clock.leap(min * 60_000);
    // One of its models is down, or one kind of work for hours, or one picture was too much: the account is there.
    routes.openrouter = (r) => (r.json.model === "maker/words-2" ? chat("second") : json({}, 503));
    for (const tier of ["look", "fast", "look", "fast"] as const) {
      await ask(tier);
      await later(120);
    }
    routes.openrouter = () => json({}, 400);
    for (let n = 0; n < 2; n++) {
      await ask();
      await later(2);
    }
    expect(ofAccounts()).toEqual([]);
    // At night he is asked something every now and then only: the second time in a row is enough.
    routes.openrouter = () => json({}, 503);
    await ask();
    await later(20);
    for (let n = 0; n < 2; n++) expect(await ask("look")).toBe("ok");
    expect(ofAccounts()).toMatchObject([{ level: "warn", key: "ai-away:OpenRouter", titleVi: "AI “OpenRouter” không trả lời (HTTP 503), Vinh đang chạy bằng “good”" }]);
    // The reserve gives up as well: now he stands still, which is another message; then it answers again, and later the usual one.
    routes.good = () => json({}, 502);
    for (let n = 0; n < 3; n++) {
      await expect(ask()).rejects.toMatchObject({ away: true });
      await later(1);
    }
    routes.good = () => chat("ok");
    await later(11);
    await ask();
    routes.openrouter = () => chat("first");
    await later(11);
    for (let n = 0; n < 2; n++) expect(await ask()).toBe("first");
    expect(ofAccounts().slice(1).map((a) => [a.level, a.key])).toEqual([["critical", "ai-away"], ["info", "ai-back:good"], ["info", "ai-back:OpenRouter"]]);
    // Away once more the same day: that is not said again.
    routes.openrouter = () => json({}, 503);
    for (let n = 0; n < 2; n++) {
      await ask();
      await later(2);
    }
    expect(ofAccounts()).toHaveLength(4);
  });

  it("nobody left who marks has its own words, said with the account when that is away; an unpaid account has only its own", async () => {
    useProviders([P("eyes", { tiers: ["vision"] }), P("words", { tiers: ["writer"] }), P("good", { tiers: ["writer"] })]);
    const ai = gateway();
    const ask = (tier: Tier) => ai.write({ text: "x" }, { ...OPTS, tier });
    const twice = async (tier: Tier) => {
      for (let n = 0; n < 2; n++) {
        await ask(tier).catch(() => {});
        await clock.leap(60_000);
      }
    };
    routes.eyes = () => json({}, 502);
    routes.words = routes.good = () => chat("ok");
    await twice("vision");
    await twice("writer");
    routes.eyes = () => chat("ok");
    await twice("vision");
    expect(alerts.map((a) => [a.level, a.key, a.titleVi])).toEqual([["warn", "ai-away:marking", "AI chấm bài “eyes” không trả lời (HTTP 502)"], ["info", "ai-back:marking", "AI chấm bài “eyes” chạy lại rồi"]]);
    // The next day the whole account is away: that marking waits stands in its message.
    alerts.length = 0;
    await clock.leap(24 * 3_600_000);
    const R = (name: string, tier: Tier) => P(name, { baseUrl: "https://openrouter.ai/api/v1", tiers: [tier] });
    useProviders([R("eyes", "vision"), R("words", "writer"), P("good", { tiers: ["writer"] })]);
    routes.openrouter = () => json({}, 503);
    await twice("writer");
    await twice("vision");
    expect(alerts.map((a) => a.key)).toEqual(["ai-away:OpenRouter"]);
    alerts.length = 0;
    useProviders([P("unpaid", { tiers: ["writer"] }), P("good", { tiers: ["writer"] })]);
    routes.unpaid = () => json({}, 402);
    for (let n = 0; n < 3; n++) await twice("writer");
    expect(alerts.map((a) => a.key)).toEqual(["ai-unpaid:unpaid"]);
  });

  it("a first choice silent for long while another answers for it: said once, and once that it is back", async () => {
    const R = (name: string) => P(name, { baseUrl: "https://openrouter.ai/api/v1", model: `maker/${name}`, tiers: ["fast"] });
    useProviders([R("words"), R("words-2")]);
    routes.openrouter = (r) => (r.json.model === "maker/words-2" ? chat("second") : json({}, 503));
    const ai = gateway();
    for (let n = 0; n <= 10; n++) {
      expect(await ai.write({ text: "x" }, OPTS)).toBe("second");
      await clock.leap(4 * 60_000);
    }
    expect(alerts).toMatchObject([{ level: "warn", key: "ai-odd:words", titleVi: "AI “words” (kiểm tra nhanh) không trả lời từ 10:00", detailVi: expect.stringContaining("“words-2” đang làm thay") as string }]);
    routes.openrouter = () => chat("first");
    await clock.leap(11 * 60_000);
    for (let n = 0; n < 2; n++) expect(await ai.write({ text: "x" }, OPTS)).toBe("first");
    expect(alerts.slice(1).map((a) => [a.level, a.key])).toEqual([["info", "ai-back:words"]]);
  });

  it("a first choice whose answers are often empty: said once a day, though the next one covers for each", async () => {
    useProviders([P("one"), P("two", { model: "m2" })]);
    let n = 0;
    routes.one = () => chat(++n % 4 === 0 ? "" : "ok");
    routes.two = () => chat("ok");
    const ai = gateway();
    for (let i = 0; i < 40; i++) {
      await ai.write({ text: "x" }, OPTS);
      await clock.leap(2 * 60_000);
    }
    expect(alerts).toMatchObject([{ level: "warn", key: "ai-odd:one", titleVi: "AI “one” (kiểm tra nhanh) đang trục trặc", detailVi: expect.stringMatching(/^4 trong 16 lần.*“two” đã làm thay/u) as string }]);
  });

  it("tells an AI that is away from one that could not answer this", async () => {
    const failed = async (reply: () => Response): Promise<unknown> => {
      routes.one = reply;
      useProviders([P("one")]);
      return gateway().write({ text: "x" }, OPTS).catch((e: unknown) => e);
    };
    for (const status of [401, 402, 403, 404, 429, 503]) expect(aiIsAway(await failed(() => json({}, status))), String(status)).toBe(true);
    for (const status of [400, 500]) expect(aiIsAway(await failed(() => json({}, status))), String(status)).toBe(false);
    expect(aiIsAway(await failed(() => chat("")))).toBe(false);
    expect(aiIsAway(await failed(() => json({ choices: [{ finish_reason: "length", message: { role: "assistant", content: "Half an ans" } }] })))).toBe(false);
    useProviders([P("nowhere")]);
    expect(aiIsAway(await gateway().write({ text: "x" }, OPTS).catch((e: unknown) => e))).toBe(true);
    expect(aiIsAway(new AiBudgetError("day", 10, 10))).toBe(true);
    expect(aiIsAway(new AiUnavailableError("No AI provider is ready"))).toBe(false);
  });

  it("error messages never carry the reply body", async () => {
    routes.limit = () => json({ error: { message: "Incorrect API key provided: sk-abc123" } }, 401);
    useProviders([P("limit")]);
    const err = await gateway().write({ text: "x" }, OPTS).catch((e: Error) => e);
    expect((err as Error).message).not.toContain("sk-abc123");
  });

  it("logs what a host sent back instead of an answer, with no key and nobody's words in it", async () => {
    const said = (): unknown[] => warnings.splice(0).map((w) => (w as { said?: string }).said);
    useProviders([P("one")]);
    routes.one = () => json({ error: { message: "No endpoint of this model takes pictures, secret-key, bài của Lê Na", code: 404 } }, 404);
    await expect(gateway().write({ text: "bài của Lê Na đây" }, OPTS)).rejects.toThrow("HTTP 404");
    expect(warnings).toMatchObject([{ provider: "one", model: "m", error: "one: HTTP 404" }]);
    expect(said()).toEqual(['{"error":{"message":"No endpoint of this model takes pictures, …","code":404}}']);
    routes.one = () => json({ provider: "Some Host", choices: [{ finish_reason: "stop", message: { role: "assistant", content: "", reasoning: "Na wrote it" } }] });
    await expect(gateway().write({ text: "x" }, OPTS)).rejects.toThrow("empty answer");
    expect(said()).toEqual(['{"provider":"Some Host","choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"","reasoning":"…"}}]}']);
    routes.one = () => chat("Na has 9");
    await expect(gateway().extract(z.object({ mark: z.number() }), { text: "x" }, OPTS)).rejects.toThrow(AiSchemaError);
    expect(said()).toEqual(["… has 0", "… has 0"]);
  });

  it("a reply that breaks off on its way is what it is: time ran out, or the line broke and the work can wait", async () => {
    const broken = (err: object) => () => {
      let n = 0;
      return new Response(new ReadableStream({ pull: (c) => (n++ === 0 ? c.enqueue(new TextEncoder().encode("\n\n")) : c.error(err)) }));
    };
    useProviders([P("one")]);
    const failed = async (): Promise<unknown> => await gateway().write({ text: "x" }, OPTS).catch((e: unknown) => e);
    routes.one = broken(new DOMException("late", "TimeoutError"));
    const late = await failed();
    expect([(late as Error).message, aiIsAway(late)]).toEqual([expect.stringContaining("one: error timed out"), false]);
    expect(warnings).toMatchObject([{ said: "(2 blanks)" }]);
    routes.one = broken(Object.assign(new TypeError("terminated"), { cause: { code: "UND_ERR_SOCKET" } }));
    const gone = await failed();
    expect([(gone as Error).message, aiIsAway(gone)]).toEqual([expect.stringContaining("UND_ERR_SOCKET"), true]);
  });

  it("lists models sorted, and probe uses the first ready provider", async () => {
    routes.a = () => json({ data: [{ id: "b-model" }, { id: "a-model" }] });
    routes.b = () => json({ data: [] });
    useProviders([P("a"), P("b")]);
    const gw = gateway();
    expect(await gw.models("a")).toEqual(["a-model", "b-model"]);
    expect(await gw.probe()).toEqual({ ok: true, detail: "a: 2 models" });
    expect(callsOf("b")).toHaveLength(0);
    routes.a = () => json({}, 500);
    expect((await gw.probe()).ok).toBe(false);
    secrets = {};
    expect(await gw.probe()).toEqual({ ok: false, detail: "no AI provider is ready" });
  });
});

describe("extract and classify", () => {
  const schema = z.object({ name: z.string(), age: z.number() });

  it("parses fenced JSON and validates with the schema", async () => {
    routes.good = () => chat('```json\n{"name":"Mai","age":9}\n```');
    useProviders([P("good")]);
    expect(await gateway().extract(schema, { text: "Mai is 9" }, OPTS)).toEqual({ name: "Mai", age: 9 });
    expect(seen[0]!.json.messages[0]!.content).toContain("JSON");
  });

  it("retries once with the validation error appended, then succeeds", async () => {
    const replies = ['{"name":"Mai","age":"nine"}', '{"name":"Mai","age":9}'];
    routes.good = () => chat(replies.shift()!);
    useProviders([P("good")]);
    expect(await gateway().extract(schema, { text: "x" }, OPTS)).toEqual({ name: "Mai", age: 9 });
    const second = callsOf("good")[1]!.json.messages;
    expect(second.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(second[3]!.content).toMatch(/age/);
    expect(rows()).toHaveLength(2);
  });

  it("throws AiSchemaError after the retry also fails, without quoting the reply", async () => {
    routes.good = () => chat("not json at all");
    useProviders([P("good")]);
    const err = await gateway().extract(schema, { text: "x" }, OPTS).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiSchemaError);
    expect((err as AiSchemaError).detail).toBe("reply was not valid JSON");
    expect((err as AiSchemaError).message).not.toContain("not json at all");
    expect(callsOf("good")).toHaveLength(2);
  });

  it("asks a cut-off answer again from the start with more room, and wants strict JSON from the provider that can promise it", async () => {
    settings.setOverride("ai", "providers", [P("generativelanguage", { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" })], "test", "test");
    const bodies: Record<string, unknown>[] = [];
    routes.generativelanguage = (req) => {
      bodies.push(req.json);
      return bodies.length === 1 ? json({ choices: [{ finish_reason: "length", message: { content: '{"name":"M' } }] }) : chat('{"name":"Mai","age":9}');
    };
    expect(await gateway().extract(schema, { text: "x" }, OPTS)).toEqual({ name: "Mai", age: 9 });
    expect(bodies.map((b) => [(b.messages as unknown[]).length, b.response_format])).toMatchObject([[2, { type: "json_schema", json_schema: { schema: { required: ["name", "age"] } } }], [2, { type: "json_schema" }]]);
    // A model that thinks first may use up the whole room before it writes a word.
    bodies.length = 0;
    routes.generativelanguage = (req) => {
      bodies.push(req.json);
      return bodies.length === 1 ? json({ choices: [{ finish_reason: "length", message: { content: "" } }] }) : chat('{"name":"Mai","age":9}');
    };
    expect(await gateway().extract(schema, { text: "x" }, { ...OPTS, maxTokens: 500 })).toEqual({ name: "Mai", age: 9 });
    expect(bodies.map((b) => b.max_tokens)).toEqual([500, 1000]);
    // A form the provider refuses: any JSON then.
    bodies.length = 0;
    routes.generativelanguage = (req) => {
      bodies.push(req.json);
      return bodies.length === 1 ? json({}, 400) : chat('{"name":"Mai","age":9}');
    };
    expect(await gateway().extract(schema, { text: "x" }, OPTS)).toEqual({ name: "Mai", age: 9 });
    expect(bodies[1]?.response_format).toEqual({ type: "json_object" });
  });

  it("never holds the model to a form with an open place in it: a tool's arguments would come back empty", async () => {
    settings.setOverride("ai", "providers", [P("generativelanguage", { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" })], "test", "test");
    const formats: unknown[] = [];
    routes.generativelanguage = (req) => {
      formats.push((req.json as unknown as Record<string, unknown>).response_format);
      return chat('{"tools":[{"action":"a","args":{"classId":"B1.9"}}]}');
    };
    const turn = z.object({ reply: z.string().nullable().optional(), tools: z.array(z.object({ action: z.string(), args: z.record(z.string(), z.unknown()).nullable().optional() })).optional() });
    expect(await gateway().extract(turn, { text: "x" }, OPTS)).toEqual({ tools: [{ action: "a", args: { classId: "B1.9" } }] });
    expect(formats).toEqual([{ type: "json_object" }]);
  });

  it("asks for every field, and takes out again what was only filled because of that", async () => {
    settings.setOverride("ai", "providers", [P("generativelanguage", { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" })], "test", "test");
    const line = z.object({ note: z.string().optional(), box: z.array(z.number()).nullish(), right: z.number().nullable(), name: z.string() });
    const page = z.object({ unreadable: z.boolean().optional(), more: z.array(line).optional(), rows: z.array(line) });
    let format: unknown;
    routes.generativelanguage = (req) => {
      format = req.json.response_format;
      expect(req.json.messages[0]!.content).toContain('"required":["unreadable","more","rows"]');
      return chat('{"unreadable":null,"more":[{"note":null,"box":null,"right":null,"name":"Bo"}],"rows":[{"note":null,"box":[1],"right":2,"name":"An"},{"right":null,"name":"Mai"}]}');
    };
    expect(await gateway().extract(page, { text: "x" }, OPTS)).toEqual({ more: [{ right: null, name: "Bo" }], rows: [{ box: [1], right: 2, name: "An" }, { right: null, name: "Mai" }] });
    const [text, number, none] = [{ type: "string" }, { type: "number" }, { type: "null" }];
    const asked = {
      type: "object", required: ["note", "box", "right", "name"],
      properties: { note: { anyOf: [text, none] }, box: { anyOf: [{ type: "array", items: number }, none] }, right: { type: ["number", "null"] }, name: text },
    };
    expect(format).toEqual({ type: "json_schema", json_schema: { name: "answer", schema: {
      type: "object", required: ["unreadable", "more", "rows"],
      properties: { unreadable: { anyOf: [{ type: "boolean" }, none] }, more: { anyOf: [{ type: "array", items: asked }, none] }, rows: { type: "array", items: asked } },
    } } });
  });

  it("classify returns the choice and confidence, and rejects options outside the list", async () => {
    const replies = ['{"choice":"b","confidence":0.8}', '{"choice":"zzz","confidence":1}', '{"choice":"a","confidence":0.5}'];
    routes.good = () => chat(replies.shift()!);
    useProviders([P("good")]);
    const gw = gateway();
    expect(await gw.classify(["a", "b"], { text: "x" }, OPTS)).toEqual({ choice: "b", confidence: 0.8 });
    expect(await gw.classify(["a", "b"], { text: "x" }, OPTS)).toEqual({ choice: "a", confidence: 0.5 });
    expect(callsOf("good")[0]!.json.messages[0]!.content).toContain('"a", "b"');
  });
});

describe("circuit breaker", () => {
  it("opens after 3 failures within 5 minutes, skips the provider for 10 minutes, then lets it try again", async () => {
    routes.flaky = () => json({}, 500);
    routes.good = () => chat("ok");
    useProviders([P("flaky"), P("good")]);
    const gw = gateway();
    for (let i = 0; i < 3; i++) await gw.write({ text: "x" }, OPTS);
    expect(callsOf("flaky")).toHaveLength(3);
    expect((await gw.status())[0]!.state).toBe("breaker-open");

    await gw.write({ text: "x" }, OPTS);
    expect(callsOf("flaky")).toHaveLength(3);

    await clock.advance(9 * 60_000);
    await gw.write({ text: "x" }, OPTS);
    expect(callsOf("flaky")).toHaveLength(3);

    await clock.advance(61_000);
    expect((await gw.status())[0]!.state).toBe("ready");
    await gw.write({ text: "x" }, OPTS);
    expect(callsOf("flaky")).toHaveLength(4);
    // One failure after the trial re-opens it at once.
    await gw.write({ text: "x" }, OPTS);
    expect(callsOf("flaky")).toHaveLength(4);
  });

  it("lets only one trial call through after the breaker was open", async () => {
    let release!: () => void;
    routes.flaky = () => new Promise<Response>((resolve) => { release = () => resolve(json({}, 500)); });
    routes.good = () => chat("ok");
    useProviders([P("flaky"), P("good")]);
    const gw = gateway();
    const quick = (): void => { routes.flaky = () => json({}, 500); };
    quick();
    for (let i = 0; i < 3; i++) await gw.write({ text: "x" }, OPTS);
    await clock.advance(11 * 60_000);
    routes.flaky = () => new Promise<Response>((resolve) => { release = () => resolve(json({}, 500)); });
    const first = gw.write({ text: "x" }, OPTS);
    await new Promise((r) => setImmediate(r));
    await gw.write({ text: "x" }, OPTS);
    expect(callsOf("flaky")).toHaveLength(4);
    release();
    await first;
  });

  it("does not open when the failures are spread over more than 5 minutes", async () => {
    routes.flaky = () => json({}, 500);
    routes.good = () => chat("ok");
    useProviders([P("flaky"), P("good")]);
    const gw = gateway();
    for (let i = 0; i < 4; i++) {
      await gw.write({ text: "x" }, OPTS);
      await clock.advance(3 * 60_000);
    }
    expect(callsOf("flaky")).toHaveLength(4);
  });
});

describe("ledger and budget", () => {
  it("writes a ledger row per call with prompt id and version, tokens and cost", async () => {
    routes.good = () => chat("ok", { prompt_tokens: 1000, completion_tokens: 2000 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 5 } })]);
    await gateway().write({ text: "x" }, OPTS);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ provider: "good", ok: 1, feature: "test-feature", tier: "fast", prompt_id: "t", prompt_version: 2, input_tokens: 1000, output_tokens: 2000 });
    expect(rows()[0]!.cost_usd).toBeCloseTo(0.011, 6);
  });

  it("charges the default price to a provider without its own and flags it in status", async () => {
    routes.good = () => chat("ok", { prompt_tokens: 1000, completion_tokens: 1000 });
    useProviders([P("good"), P("priced", { price: { inputPerM: 2, outputPerM: 2 } })]);
    const gw = gateway();
    await gw.write({ text: "x" }, OPTS);
    expect(rows()[0]!.cost_usd).toBeCloseTo(0.006, 6);
    expect((await gw.status()).map((s) => s.price)).toEqual(["default", "set"]);
  });

  it("records tokens and cost even when the answer is empty, and counts images in the token estimate", async () => {
    routes.empty = () => chat("", { prompt_tokens: 1000, completion_tokens: 0 });
    routes.good = () => chat("ok");
    useProviders([P("empty"), P("good")]);
    const img = join(dir, "a.png");
    writeFileSync(img, Buffer.from([1]));
    await gateway().write({ text: "x", images: [img] }, OPTS);
    expect(rows()[0]).toMatchObject({ provider: "empty", ok: 0, input_tokens: 1000 });
    expect(rows()[0]!.cost_usd).toBeGreaterThan(0);
    expect(rows()[1]!.input_tokens).toBeGreaterThanOrEqual(1000);
  });

  it("still returns the answer, with one ok row and the breaker untouched, when raising the alert throws", async () => {
    settings.setOverride("ai", "dailyUsd", 1, "test", "test");
    routes.good = () => chat("ok", { prompt_tokens: 900_000, completion_tokens: 0 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 0 } })]);
    const gw = gateway(() => Promise.reject(new Error("bus down")));
    expect(await gw.write({ text: "x" }, OPTS)).toBe("ok");
    expect(callsOf("good")).toHaveLength(1);
    expect(rows().map((r) => r.ok)).toEqual([1]);
    expect((await gw.status())[0]!.state).toBe("ready");
    expect(warnings.length).toBeGreaterThan(0);
    // The warning was not marked as raised, so the next call tries again.
    const again = gateway();
    await again.write({ text: "x" }, OPTS);
    expect(alerts).toHaveLength(1);
  });

  it("raises one warning at 80 % of the daily cap and refuses non-essential calls at 100 %", async () => {
    settings.setOverride("ai", "dailyUsd", 1, "test", "test");
    // 1 USD a day; each call costs 0.4.
    routes.good = () => chat("ok", { prompt_tokens: 400_000, completion_tokens: 0 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 0 } })]);
    const gw = gateway();
    await gw.write({ text: "x" }, OPTS); // 0.4
    expect(alerts).toHaveLength(0);
    await expect(gw.write({ text: "x" }, { ...OPTS, background: true })).resolves.toBe("ok"); // 0.8, below half before the call
    await expect(gw.write({ text: "x" }, { ...OPTS, background: true })).rejects.toMatchObject({ name: "AiBudgetError", period: "day", capUsd: 0.5 });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ level: "warn", key: "ai-budget-80" });
    await gw.write({ text: "x" }, OPTS); // 1.2
    expect(alerts).toHaveLength(1);
    await expect(gw.write({ text: "x" }, OPTS)).rejects.toThrow(AiBudgetError);
    expect(await gw.write({ text: "x" }, { ...OPTS, essential: true })).toBe("ok");
    expect(callsOf("good")).toHaveLength(4);
  });

  it("starts a new budget period at the Vietnam midnight and warns again", async () => {
    settings.setOverride("ai", "dailyUsd", 1, "test", "test");
    routes.good = () => chat("ok", { prompt_tokens: 900_000, completion_tokens: 0 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 0 } })]);
    const gw = gateway();
    await gw.write({ text: "x" }, OPTS); // 10:00 Vietnam time, 0.9
    expect(alerts).toHaveLength(1);
    await clock.set(new Date("2026-12-18T16:59:00Z")); // 23:59 Vietnam time
    await expect(gw.write({ text: "x" }, OPTS)).resolves.toBe("ok"); // 1.8, was below the cap before the call
    await clock.set(new Date("2026-12-18T17:01:00Z")); // 00:01 next Vietnam day
    await gw.write({ text: "x" }, OPTS);
    expect(alerts).toHaveLength(2);
  });

  it("refuses an essential call at the month cap, though it still passes the day cap", async () => {
    settings.setOverride("ai", "dailyUsd", 1, "test", "test");
    settings.setOverride("ai", "monthlyUsd", 2, "test", "test");
    routes.good = () => chat("ok", { prompt_tokens: 1_000_000, completion_tokens: 0 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 0 } })]);
    const gw = gateway();
    await gw.write({ text: "x" }, OPTS); // 1.0: the day cap is used up
    await expect(gw.write({ text: "x" }, OPTS)).rejects.toMatchObject({ name: "AiBudgetError", period: "day" });
    expect(await gw.write({ text: "x" }, { ...OPTS, essential: true })).toBe("ok"); // 2.0: the month cap is used up
    await expect(gw.write({ text: "x" }, { ...OPTS, essential: true })).rejects.toMatchObject({ name: "AiBudgetError", period: "month" });
    expect(callsOf("good")).toHaveLength(2);
  });

  it("refuses grading at its share while another feature still runs, even an essential grading call", async () => {
    settings.setOverride("ai", "dailyUsd", 100, "test", "test");
    // Grading has US$20 of the US$30 month by default; each call costs 10.
    routes.good = () => chat("ok", { prompt_tokens: 10_000_000, completion_tokens: 0 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 0 } })]);
    const gw = gateway();
    const GRADING = { tier: "vision", feature: "grading", prompt: "t" } as const;
    await gw.write({ text: "x" }, GRADING);
    await gw.write({ text: "x" }, GRADING);
    const refused = gw.write({ text: "x" }, GRADING);
    await expect(refused).rejects.toBeInstanceOf(AiBudgetError);
    await expect(gw.write({ text: "x" }, { ...GRADING, essential: true })).rejects.toMatchObject({ period: "feature", feature: "grading", spentUsd: 20, capUsd: 20 });
    expect(await gw.write({ text: "x" }, OPTS)).toBe("ok"); // another feature: 30 of 30
    expect(callsOf("good")).toHaveLength(3);
  });

  it("raises the 80 % alert of a feature's share once per feature and month", async () => {
    settings.setOverride("ai", "dailyUsd", 100, "test", "test");
    settings.setOverride("ai", "monthlyUsd", 100, "test", "test");
    settings.setOverride("ai", "featureMonthlyUsd", { grading: 10, "answer-keys": 10 }, "test", "test");
    routes.good = () => chat("ok", { prompt_tokens: 4_000_000, completion_tokens: 0 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 0 } })]);
    const gw = gateway();
    const as = (feature: string) => ({ tier: "fast", feature, prompt: "t" }) as const;
    await gw.write({ text: "x" }, as("grading")); // 4 of 10
    await gw.write({ text: "x" }, OPTS); // no share: never a feature alert
    await gw.write({ text: "x" }, OPTS);
    expect(alerts).toHaveLength(0);
    await gw.write({ text: "x" }, as("grading")); // 8 of 10
    await gw.write({ text: "x" }, as("grading")); // 12: over, still one alert
    await gw.write({ text: "x" }, as("answer-keys")); // 4 of 10
    await gw.write({ text: "x" }, as("answer-keys")); // 8 of 10
    expect(alerts.map((a) => a.key)).toEqual(["ai-budget-80:grading", "ai-budget-80:answer-keys"]);
    expect(alerts[0]!.detailVi).toContain("“grading”");
    expect(alerts[0]!.detailEn).toContain("8.00 of 10.00 USD");
    await clock.set(new Date("2027-01-01T03:00:00Z")); // a new Vietnam month
    await gw.write({ text: "x" }, as("grading"));
    await gw.write({ text: "x" }, as("grading"));
    expect(alerts.map((a) => a.key)).toEqual(["ai-budget-80:grading", "ai-budget-80:answer-keys", "ai-budget-80:grading"]);
  });

  it("reads the spending from the ledger: the month, today and each feature", async () => {
    settings.setOverride("ai", "dailyUsd", 100, "test", "test");
    routes.good = () => chat("ok", { prompt_tokens: 1_000_000, completion_tokens: 0 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 0 } })]);
    const gw = gateway();
    expect(gw.spend()).toEqual({ monthUsd: 0, capUsd: 30, byFeature: {}, dayUsd: 0 });
    await gw.write({ text: "x" }, { ...OPTS, feature: "grading" });
    await clock.set(new Date("2026-12-19T03:00:00Z")); // the next Vietnam day
    await gw.write({ text: "x" }, { ...OPTS, feature: "grading" });
    await gw.write({ text: "x" }, OPTS);
    expect(gw.spend()).toEqual({ monthUsd: 3, capUsd: 30, byFeature: { grading: 2, "test-feature": 1 }, dayUsd: 2 });
    expect(alerts).toHaveLength(0);
  });

  it("enforces the monthly cap", async () => {
    settings.setOverride("ai", "dailyUsd", 100, "test", "test");
    settings.setOverride("ai", "monthlyUsd", 1, "test", "test");
    routes.good = () => chat("ok", { prompt_tokens: 1_000_000, completion_tokens: 0 });
    useProviders([P("good", { price: { inputPerM: 1, outputPerM: 0 } })]);
    const gw = gateway();
    await gw.write({ text: "x" }, OPTS);
    await expect(gw.write({ text: "x" }, OPTS)).rejects.toMatchObject({ name: "AiBudgetError", period: "month" });
  });
});

describe("images", () => {
  const png = Buffer.from([1, 2, 3]);

  it("rejects a path outside the media folder, a network path and an oversize file", async () => {
    routes.good = () => chat("ok");
    useProviders([P("good")]);
    const gw = gateway();
    const other = mkdtempSync(join(tmpdir(), "linglot-other-"));
    try {
      writeFileSync(join(other, "x.png"), png);
      await expect(gw.write({ text: "x", images: [join(other, "x.png")] }, OPTS)).rejects.toThrow(/outside the media folder/);
      await expect(gw.write({ text: "x", images: [join(dir, "..", "x.png")] }, OPTS)).rejects.toThrow();
      await expect(gw.write({ text: "x", images: ["\\\\server\\share\\a.png"] }, OPTS)).rejects.toThrow(/network path/);
      await expect(gw.write({ text: "x", images: ["//server/share/a.png"] }, OPTS)).rejects.toThrow(/network path/);
      settings.setOverride("ai", "maxImageBytes", 2, "test", "test");
      writeFileSync(join(dir, "big.png"), png);
      await expect(gw.write({ text: "x", images: [join(dir, "big.png")] }, OPTS)).rejects.toThrow(/larger than/);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
    expect(seen).toHaveLength(0);
  });

  it("keeps the newest questions as they were asked, with picture and answer, but no handwriting; one it cannot keep costs no answer", async () => {
    routes.good = (r) => chat(JSON.stringify({ kind: `k${seen.length}`, model: r.json.model }));
    useProviders([P("good", { tiers: ["look", "vision"] })]);
    settings.setOverride("ai", "samples", 2, "test", "test");
    writeFileSync(join(dir, "a.png"), png);
    const kept = join(dir, "ai-samples", "t");
    const gw = gateway();
    const ask = async (text: string, tier: "look" | "vision" = "look"): Promise<unknown> => {
      await clock.advance(1000);
      return gw.extract(z.object({ kind: z.string() }), { text, system: "s", images: [join(dir, "a.png")] }, { ...OPTS, tier });
    };
    for (const text of ["one", "two", "three"]) await ask(text);
    await ask("a child's page", "vision");
    const files = readdirSync(kept).sort();
    const notes = files.filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(kept, f), "utf8")) as { text: string; images: string[]; answer: unknown });
    expect(notes).toMatchObject([{ tier: "look", prompt: "t", system: "s", text: "two", answer: { kind: "k2" } }, { text: "three", answer: { kind: "k3" } }]);
    expect(notes.flatMap((n) => n.images)).toEqual(files.filter((f) => f.endsWith(".png")));
    expect(readFileSync(join(kept, notes[1]?.images[0] ?? ""))).toEqual(png);
    settings.setOverride("ai", "samples", 0, "test", "test");
    await ask("four");
    expect(readdirSync(kept)).toHaveLength(4);
    settings.setOverride("ai", "samples", 2, "test", "test");
    rmSync(join(dir, "ai-samples"), { recursive: true });
    writeFileSync(join(dir, "ai-samples"), "in the way");
    await expect(ask("five")).resolves.toEqual({ kind: "k6" });
    expect(warnings).toHaveLength(1);
  });

  it("passes data URLs through", async () => {
    routes.good = () => chat("ok");
    useProviders([P("good")]);
    await gateway().write({ text: "x", images: ["data:image/png;base64,AAAA"] }, OPTS);
    expect(JSON.stringify(seen[0]!.json)).toContain("data:image/png;base64,AAAA");
  });
});

describe("settings", () => {
  it("accepts only https base URLs, except localhost", () => {
    const bad = () => useProviders([P("x", { baseUrl: "http://example.com/v1" })]);
    expect(bad).toThrow();
    expect(() => useProviders([P("x", { baseUrl: "http://localhost:11434/v1" })])).not.toThrow();
    expect(() => useProviders([P("x", { baseUrl: "http://127.0.0.1:1/v1" })])).not.toThrow();
  });
});

describe("one address with models of many makers", () => {
  const ROUTER = "https://openrouter.ai/api/v1";
  const schema = z.object({ name: z.string() });

  it("sends each model's own fields, thinks as hard as asked, and counts what the call really cost", async () => {
    useProviders([P("router", { baseUrl: ROUTER, extra: { temperature: null, reasoning: { effort: "none" }, provider: { zdr: true } }, price: { inputPerM: 100, outputPerM: 100 } })]);
    routes.openrouter = () => json({ choices: [{ message: { role: "assistant", content: "ok" } }], usage: { prompt_tokens: 1000, completion_tokens: 10, cost: 0.00015 } });
    await gateway().write({ text: "x" }, { ...OPTS, effort: "none" });
    await gateway().write({ text: "x" }, { ...OPTS, effort: "low" });
    expect(seen.map((r) => [r.json.temperature, r.json.reasoning, r.json.reasoning_effort, r.json.provider])).toEqual([
      [undefined, { effort: "none" }, undefined, { zdr: true }],
      [undefined, { effort: "low" }, undefined, { zdr: true }],
    ]);
    expect(rows()[0]!.cost_usd).toBe(0.00015);
  });

  it("takes half an answer with an error beside it for none, and asks the next model", async () => {
    useProviders([P("router", { baseUrl: ROUTER }), P("next")]);
    routes.openrouter = () => json({ choices: [{ message: { role: "assistant", content: "Dạ, lịch học" }, finish_reason: "error", error: { code: 502, message: "x" } }], usage: { cost: 0.002 } });
    routes.next = () => chat("Dạ, lịch học là 20h.");
    expect(await gateway().write({ text: "x" }, OPTS)).toBe("Dạ, lịch học là 20h.");
    // The half is paid for, so it counts against the day.
    expect(rows().map((r) => [r.provider, r.ok, r.error, r.cost_usd])).toEqual([["router", 0, "router: HTTP 502 stopped while answering", 0.002], ["next", 1, null, expect.any(Number)]]);
    // The error alone: an AI that is away, so what was sent waits for it.
    useProviders([P("router", { baseUrl: ROUTER })]);
    routes.openrouter = () => json({ error: { code: 429, message: "x" } });
    await expect(gateway().write({ text: "x" }, OPTS)).rejects.toMatchObject({ away: true });
  });

  it("asks for a looser form of answer when no host of the model takes the strict one", async () => {
    useProviders([P("router", { baseUrl: ROUTER })]);
    const forms: (string | undefined)[] = [];
    routes.openrouter = (r) => {
      forms.push(r.json.response_format?.type);
      return forms.length < 3 ? json({}, 404) : chat('{"name":"Mai"}');
    };
    const gw = gateway();
    expect(await gw.extract(schema, { text: "x" }, OPTS)).toEqual({ name: "Mai" });
    expect(forms).toEqual(["json_schema", "json_object", undefined]);
    // The model is there, only not for that form: nobody is told that it is gone.
    expect(alerts).toEqual([]);
    // From then on it is asked in the form it takes.
    expect(await gw.extract(schema, { text: "x" }, OPTS)).toEqual({ name: "Mai" });
    expect(forms).toEqual(["json_schema", "json_object", undefined, undefined]);
    // With no form taken at all it was not the form: nothing is remembered.
    forms.length = 0;
    routes.openrouter = (r) => (forms.push(r.json.response_format?.type), json({}, 404));
    const other = gateway();
    await expect(other.extract(schema, { text: "x" }, OPTS)).rejects.toThrow(/404/);
    await expect(other.extract(schema, { text: "x" }, OPTS)).rejects.toThrow(/404/);
    expect(forms).toEqual(["json_schema", "json_object", undefined, "json_schema", "json_object", undefined]);
    // Any other refusal is one.
    forms.length = 0;
    routes.openrouter = (r) => (forms.push(r.json.response_format?.type), json({}, 402));
    await expect(gateway().extract(schema, { text: "x" }, OPTS)).rejects.toThrow(/402/);
    expect(forms).toEqual(["json_schema"]);
  });
});

describe("prompts", () => {
  it("loads the highest version of a prompt file and rejects unknown or unsafe ids", () => {
    const gw = gateway();
    expect(gw.prompts.get("t")).toEqual({ id: "t", version: 2, text: "SYS PROMPT" });
    expect(() => gw.prompts.get("missing")).toThrow(AiPromptError);
    expect(() => gw.prompts.get("../t")).toThrow(AiPromptError);
  });
});

describe("converse: the model calls tools by itself", () => {
  const tools = [{ name: "class.open", description: "opens a class", parameters: { type: "object", properties: { classId: { type: "string", maxLength: 9 } }, required: ["classId"] } }];
  const asked = { role: "assistant", content: null, tool_calls: [{ id: "a1", type: "function", function: { name: "class__open", arguments: '{"classId":"C1.3"}' }, extra_content: { google: { thought_signature: "sig" } } }] };

  it("sends the tools, reads the call, and gives the provider's own message back unchanged with the result", async () => {
    useProviders([P("one")]);
    let n = 0;
    routes.one = () => (n++ === 0 ? json({ choices: [{ message: asked }] }) : chat("tối nay 20h"));
    const ai = gateway();
    const first = await ai.converse({ text: "tối nay học không", tools, steps: [] }, OPTS);
    expect(first).toMatchObject({ text: "", calls: [{ id: "a1", name: "class.open", args: { classId: "C1.3" } }] });
    const steps = [{ kind: "asked" as const, ...first }, { kind: "results" as const, results: [{ id: "a1", name: "class.open", text: "20h" }] }];
    expect((await ai.converse({ text: "tối nay học không", tools, steps }, OPTS)).text).toBe("tối nay 20h");
    const sent = callsOf("one")[1]!.json as unknown as { messages: unknown[]; tools: unknown[] };
    expect(sent.messages.slice(-2)).toEqual([asked, { role: "tool", tool_call_id: "a1", content: "20h" }]);
    expect(sent.tools).toEqual([{ type: "function", function: { name: "class__open", description: "opens a class", parameters: { type: "object", properties: { classId: { type: "string" } }, required: ["classId"] } } }]);
  });

  it("asks for a call and nothing else when words will not do, in each provider's own form", async () => {
    useProviders([P("one"), P("two", { type: "anthropic" })]);
    routes.one = () => json({ choices: [{ message: asked }] });
    const ai = gateway();
    await ai.converse({ text: "nhắc lớp đi", tools, steps: [] }, OPTS);
    await ai.converse({ text: "nhắc lớp đi", tools, steps: [], mustCall: true }, OPTS);
    expect(callsOf("one").map((c) => (c.json as { tool_choice?: unknown }).tool_choice)).toEqual([undefined, "required"]);
    routes.one = () => json({}, 503);
    routes.two = () => json({ content: [{ type: "tool_use", id: "b1", name: "class__open", input: {} }] });
    await ai.converse({ text: "nhắc lớp đi", tools, steps: [], mustCall: true }, OPTS);
    expect((callsOf("two")[0]!.json as { tool_choice?: unknown }).tool_choice).toEqual({ type: "any" });
  });

  it("gives another model at the same address the first one's message unchanged, signature and all", async () => {
    useProviders([P("seer", { baseUrl: "https://one.test/v1/", model: "big", tiers: ["vision"] }), P("quick", { baseUrl: "https://one.test/v1", model: "small", tiers: ["writer"] })]);
    routes.one = (r) => (r.json.model === "big" ? json({ choices: [{ message: asked }] }) : chat("xong"));
    writeFileSync(join(dir, "a.png"), "PNG");
    const ai = gateway();
    const first = await ai.converse({ text: "trong ảnh có gì", images: [join(dir, "a.png")], tools, steps: [] }, { ...OPTS, tier: "vision" });
    const steps = [{ kind: "asked" as const, ...first }, { kind: "results" as const, results: [{ id: "a1", name: "class.open", text: "20h" }] }];
    expect((await ai.converse({ text: "trong ảnh có gì", tools, steps }, { ...OPTS, tier: "writer" })).text).toBe("xong");
    expect(callsOf("one").map((c) => c.json.model)).toEqual(["big", "small"]);
    expect(callsOf("one")[1]!.json.messages.at(-2)).toEqual(asked);
  });

  it("goes on after another maker's model: its message is written anew, and Google gets the stand-in for the signature it asks for", async () => {
    const google = "https://generativelanguage.googleapis.com/v1beta/openai";
    const steps = (api: string) => [{ kind: "asked" as const, text: "", calls: [{ id: "a1", name: "class.open", args: { classId: "C1.3" } }, { id: "a2", name: "class.open", args: { classId: "C1.4" } }], raw: { api, message: { role: "assistant", reasoning: "of its own" } } }];
    const plain = (id: string, classId: string) => ({ id, type: "function", function: { name: "class__open", arguments: JSON.stringify({ classId }) } });
    routes.openrouter = () => chat("ok");
    routes.generativelanguage = () => chat("ok");
    const last = () => seen.at(-1)!.json.messages.at(-1);
    useProviders([P("router", { baseUrl: "https://openrouter.ai/api/v1", model: "small" })]);
    await gateway().converse({ text: "x", tools, steps: steps("openai https://openrouter.ai/api/v1 small") }, OPTS);
    expect(last()).toEqual({ role: "assistant", reasoning: "of its own" });
    await gateway().converse({ text: "x", tools, steps: steps("openai https://openrouter.ai/api/v1 big") }, OPTS);
    expect(last()).toEqual({ role: "assistant", content: "", tool_calls: [plain("a1", "C1.3"), plain("a2", "C1.4")] });
    useProviders([P("google", { baseUrl: google })]);
    await gateway().converse({ text: "x", tools, steps: steps("openai https://openrouter.ai/api/v1 small") }, OPTS);
    expect(last()).toEqual({ role: "assistant", content: "", tool_calls: [{ ...plain("a1", "C1.3"), extra_content: { google: { thought_signature: "skip_thought_signature_validator" } } }, plain("a2", "C1.4")] });
  });

  it("goes on with another provider in that provider's own form when the first one fails halfway", async () => {
    useProviders([P("one"), P("two", { type: "anthropic" })]);
    routes.one = () => json({}, 503);
    routes.two = () => json({ content: [{ type: "tool_use", id: "b1", name: "class__open", input: { classId: "C1.4" } }] });
    const steps = [{ kind: "asked" as const, text: "", calls: [{ id: "a1", name: "class.open", args: { classId: "C1.3" } }], raw: { api: "openai https://one.test/v1", message: asked } }, { kind: "results" as const, results: [{ id: "a1", name: "class.open", text: "20h" }] }];
    expect((await gateway().converse({ text: "x", tools, steps }, OPTS)).calls).toEqual([{ id: "b1", name: "class.open", args: { classId: "C1.4" } }]);
    expect(callsOf("two")[0]!.json.messages.slice(-2)).toEqual([
      { role: "assistant", content: [{ type: "tool_use", id: "a1", name: "class__open", input: { classId: "C1.3" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "a1", content: "20h" }] },
    ]);
  });

  it("takes words broken off halfway for no answer and asks the next model; a call that came with them stands", async () => {
    useProviders([P("one"), P("two")]);
    const cut = (message: unknown) => json({ choices: [{ finish_reason: "length", message }] });
    routes.one = () => cut({ role: "assistant", content: "timetable. So they want to know the day of" });
    routes.two = () => chat("tối nay 20h");
    expect((await gateway().converse({ text: "tối nay học không", tools, steps: [] }, OPTS)).text).toBe("tối nay 20h");
    expect(rows().map((r) => [r.provider, r.ok, r.error])).toEqual([["one", 0, expect.stringContaining("answer cut off")], ["two", 1, null]]);
    routes.one = () => cut(asked);
    expect((await gateway().converse({ text: "tối nay học không", tools, steps: [] }, OPTS)).calls).toMatchObject([{ name: "class.open" }]);
  });

  it("never hands on a call that is no JSON or names what its tool does not have: the next model is asked, and the log shows the names", async () => {
    const marks = [{ name: "marks.fix", description: "", parameters: { type: "object", properties: { changes: { type: "array", items: { type: "object", properties: { student: { type: "string" }, page: { type: "integer" } } } }, note: { type: "object" } } } }];
    const call = (args: unknown) => json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "a1", type: "function", function: { name: "marks__fix", arguments: typeof args === "string" ? args : JSON.stringify(args) } }] } }] });
    const ask = () => gateway().converse({ text: "x", tools: marks, steps: [] }, OPTS);
    const good = { changes: [{ student: "Lê Na", page: 58 }], note: { any: "thing" } };
    useProviders([P("one"), P("two")]);
    routes.two = () => call(good);
    for (const [bad, said] of [
      [{ changes: [{ student: "Lê Na", "page.x": 58 }] }, '{"changes":[{"student":"…","page.x":00}]}'],
      [{ changed: [] }, '{"changed":[]}'],
      ['{"changes":[{"student":"Lê Na"', '{"changes":[{"student":"…"'],
      ["[]", "[]"],
    ] as const) {
      routes.one = () => call(bad);
      expect((await ask()).calls).toEqual([{ id: "a1", name: "marks.fix", args: good }]);
      expect(warnings.pop()).toMatchObject({ provider: "one", error: "one: error unusable call of marks.fix", said });
    }
    routes.two = () => call({ changes: [{ page_2: 1 }] });
    await expect(ask()).rejects.toMatchObject({ called: true, away: false });
    // A call without arguments, and one of a tool nobody has: what is wrong with those is said in the talk.
    routes.one = () => json({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "a1", type: "function", function: { name: "marks__fix" } }, { id: "a2", type: "function", function: { name: "marks__lose", arguments: '{"x":1}' } }] } }] });
    expect((await ask()).calls).toEqual([{ id: "a1", name: "marks.fix", args: {} }, { id: "a2", name: "marks.lose", args: { x: 1 } }]);
  });

  it("marks Anthropic system prompt and last tool cacheable for multi-turn agent calls and discounts cached reads", async () => {
    useProviders([P("claude", { type: "anthropic", baseUrl: "https://claude.test" })]);
    routes.claude = () => json({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 20 } });
    await gateway().converse({ text: "hi", tools, steps: [] }, OPTS);
    const body = callsOf("claude")[0]!.json as unknown as { system: unknown; tools: { cache_control?: unknown }[] };
    expect(body.system).toEqual([{ type: "text", text: "SYS PROMPT", cache_control: { type: "ephemeral" } }]);
    expect(body.tools.at(-1)?.cache_control).toEqual({ type: "ephemeral" });
    expect(rows()[0]).toMatchObject({ input_tokens: 200, prompt_tokens: 1100, cached_tokens: 1000 });
  });

  it("discounts prompt_tokens_details.cached_tokens for OpenAI-compatible providers in the ledger, which keeps what was counted and how long each call took", async () => {
    useProviders([P("busy"), P("gemini")]);
    routes.busy = async () => { await clock.advance(300); return json({}, 503); };
    routes.gemini = async () => { await clock.advance(1_500); return json({ choices: [{ message: { role: "assistant", content: "ok" } }], usage: { prompt_tokens: 1000, prompt_tokens_details: { cached_tokens: 800 }, completion_tokens: 20 } }); };
    await gateway().converse({ text: "hi", tools, steps: [] }, OPTS);
    expect(rows()).toMatchObject([{ provider: "busy", ok: 0, prompt_tokens: null, ms: 300 }, { provider: "gemini", ok: 1, input_tokens: 400, prompt_tokens: 1000, cached_tokens: 800, ms: 1_500 }]);
  });

  it("asks for no thinking only where the model allows it; another one gets its least, with room for it", async () => {
    routes.good = () => chat("ok");
    for (const [own, sent, room] of [["none", "none", 128], ["low", "low", 128 + 1024]] as const) {
      useProviders([P("good", { extra: { reasoning_effort: own } })]);
      await gateway().write({ text: "x" }, { ...OPTS, effort: "none", maxTokens: 128 });
      const body = callsOf("good").at(-1)!.json as unknown as { reasoning_effort: string; max_tokens?: number; max_completion_tokens?: number };
      expect(body.reasoning_effort).toBe(sent);
      expect(body.max_tokens ?? body.max_completion_tokens).toBe(room);
    }
  });
});
