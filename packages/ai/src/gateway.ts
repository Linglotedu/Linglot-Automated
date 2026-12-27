import { readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, relative } from "node:path";
import { z } from "zod";
import { currentCorrelationId, type AiAnswer, type AiCallOpts, type AiClient, type AiInput, type AlertEvent, type Clock, type Db, type SettingsRegistry, type Tier } from "@linglot/core";
import { Breaker } from "./breaker.js";
import { AiBudgetError, AiSchemaError, AiUnavailableError } from "./errors.js";
import { Ledger } from "./ledger.js";
import { createPrompts, type Prompts } from "./prompts.js";
import { apiOf, complete, listModels, type Completion, ProviderError, type Image, type Turn } from "./providers.js";
import type { AiSettings, ProviderConfig } from "./settings.js";
import { providersForTier, providerState, type ProviderState } from "./tiers.js";

type AiGatewayDeps = {
  db: Db;
  clock: Clock;
  settings: SettingsRegistry;
  getSecret: (name: string) => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
  log: { warn(obj: Record<string, unknown>, msg?: string): void };
  events: { emit(key: "alert.raised", event: AlertEvent): Promise<void> };
  /** Folder with `<id>.v<N>.md` prompt files. */
  promptsRoot: string;
  /** Image paths must resolve to a file inside this folder. */
  mediaRoot: string;
};

type ProviderStatus = {
  name: string;
  model: string;
  tiers: Tier[];
  state: ProviderState;
  /** "default" when the provider has no price of its own and `ai.defaultPrice` is used. */
  price: "set" | "default";
};

export interface AiGateway extends AiClient {
  status(): Promise<ProviderStatus[]>;
  /** Cheap health check: lists the models of the first ready provider. */
  probe(): Promise<{ ok: boolean; detail: string }>;
  models(provider: string): Promise<string[]>;
  readonly prompts: Prompts;
}

const IMAGE_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" };

/** Reads an image from inside `mediaRoot` (symlinks resolved), up to `maxBytes`. Data URLs pass through. */
async function loadImage(path: string, mediaRoot: string, maxBytes: number): Promise<Image> {
  const data = /^data:([^;,]+);base64,(.*)$/s.exec(path);
  if (data) return { mime: data[1]!, base64: data[2]! };
  if (path.startsWith("\\\\") || path.startsWith("//")) throw new Error("Image path must not be a network path");
  const mime = IMAGE_TYPES[extname(path).toLowerCase()];
  if (!mime) throw new Error(`Unsupported image type "${extname(path)}"`);
  const [root, real] = await Promise.all([realpath(mediaRoot), realpath(path)]);
  const rel = relative(root, real);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error("Image is outside the media folder");
  if ((await stat(real)).size > maxBytes) throw new Error(`Image is larger than ${maxBytes} bytes`);
  return { mime, base64: (await readFile(real)).toString("base64") };
}

/** Parses a model's JSON answer, tolerating a Markdown fence or text around the JSON. */
function parseJson(text: string): unknown {
  const t = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  const body = fenced ? fenced[1]! : t;
  try {
    return JSON.parse(body);
  } catch (first) {
    const start = body.search(/[{[]/);
    const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
    if (start === -1 || end <= start) throw first;
    return JSON.parse(body.slice(start, end + 1));
  }
}

const describe = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Errors that have nothing to do with what was asked: refused, busy, not reached. "Empty answer", "timed out" and a 400 or 500 may be about that one picture. */
const AWAY = /HTTP (?:401|402|403|429|502|503|504)\b|circuit breaker open|: error (?!empty answer|timed out)/u;

/** Tokens a model that cannot answer without thinking may spend on it. */
const THINKS_ANYWAY = 1024;

export function createAiGateway(deps: AiGatewayDeps): AiGateway {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const breaker = new Breaker(deps.clock);
  const ledger = new Ledger(deps.db, deps.clock);
  const prompts = createPrompts(deps.promptsRoot);
  const cfg = (): AiSettings => deps.settings.effective<AiSettings>("ai");

  /** Keys read lately. On Windows each reading starts a program that unlocks the key, which on a busy computer takes too long. */
  const keys = new Map<string, { value: string; at: number }>();
  const KEY_FRESH_MS = 10 * 60_000;
  /** Forms of answer a model turned out not to take (providers.ts): found out once, not with every call. */
  const notTaken = new Set<string>();

  async function secret(name: string): Promise<string | undefined> {
    if (name === "") return undefined;
    const had = keys.get(name);
    const now = deps.clock.now().getTime();
    if (had && now - had.at < KEY_FRESH_MS) return had.value;
    try {
      const value = (await deps.getSecret(name)) || undefined;
      if (value !== undefined) keys.set(name, { value, at: now });
      else keys.delete(name);
      return value;
    } catch (e) {
      deps.log.warn({ secret: name, err: e }, "Could not read an AI key");
      // The one that worked before is better than none.
      return had?.value;
    }
  }

  /** The calling feature's share of the month, when `ai.featureMonthlyUsd` gives it one. */
  const shareOf = (s: AiSettings, feature: string): number | undefined => (Object.hasOwn(s.featureMonthlyUsd, feature) ? s.featureMonthlyUsd[feature] : undefined);

  /** The month cap and a feature's share hold for every call; an essential call passes only the day cap, and background work has half of it. */
  function assertBudget(s: AiSettings, o: AiCallOpts): void {
    const { day, month } = ledger.periods();
    const monthSpent = ledger.spentSince(month.since);
    if (monthSpent >= s.monthlyUsd) throw new AiBudgetError("month", monthSpent, s.monthlyUsd);
    const share = shareOf(s, o.feature);
    if (share !== undefined) {
      const featureSpent = ledger.spentSince(month.since, o.feature);
      if (featureSpent >= share) throw new AiBudgetError("feature", featureSpent, share, o.feature);
    }
    if (o.essential === true) return;
    const daySpent = ledger.spentSince(day.since);
    const cap = o.background === true ? s.dailyUsd / 2 : s.dailyUsd;
    if (daySpent >= cap) throw new AiBudgetError("day", daySpent, cap);
  }

  async function warnAt80(s: AiSettings, feature: string): Promise<void> {
    const { day, month } = ledger.periods();
    const checks = [
      { period: day.key, alertKey: "ai-budget-80", spent: ledger.spentSince(day.since), cap: s.dailyUsd, vi: "Chi phí AI hôm nay", en: "AI spending today" },
      { period: month.key, alertKey: "ai-budget-80", spent: ledger.spentSince(month.since), cap: s.monthlyUsd, vi: "Chi phí AI tháng này", en: "AI spending this month" },
    ];
    const share = shareOf(s, feature);
    if (share !== undefined) {
      checks.push({
        period: `feature:${feature}:${month.key}`, alertKey: `ai-budget-80:${feature}`, spent: ledger.spentSince(month.since, feature), cap: share,
        vi: `Chi phí AI tháng này của tính năng “${feature}”`, en: `AI spending this month by the feature “${feature}”`,
      });
    }
    for (const c of checks) {
      if (c.spent < 0.8 * c.cap || ledger.alertRaised(c.period)) continue;
      await deps.events.emit("alert.raised", {
        level: "warn",
        key: c.alertKey,
        titleVi: "Chi phí AI sắp chạm giới hạn",
        detailVi: `${c.vi} đã dùng ${c.spent.toFixed(2)} trong ${c.cap.toFixed(2)} USD (từ 80%).`,
        titleEn: "AI spending is close to its limit",
        detailEn: `${c.en} is ${c.spent.toFixed(2)} of ${c.cap.toFixed(2)} USD (80% or more).`,
      });
      ledger.markAlertRaised(c.period);
    }
  }

  /** A failing alert must never cost the caller a paid answer. */
  async function warnSafely(s: AiSettings, feature: string): Promise<void> {
    try {
      await warnAt80(s, feature);
    } catch (e) {
      deps.log.warn({ err: e }, "Could not raise the AI budget warning");
    }
  }

  /**
   * An account is refused (not paid, or a bad key): nothing gets better by itself, so a person hears it at once, once a day. `other`: the
   * provider that answered instead, so that he still works and it can wait for the morning.
   */
  async function warnRefused(errors: readonly string[], other?: string): Promise<void> {
    const [name, status] = errors.map((e) => /^(.+): HTTP (401|402|403)\b/u.exec(e)?.slice(1)).find((x) => x !== undefined) ?? [];
    const period = `refused:${other === undefined ? "" : `${name}:`}${status}:${ledger.periods().day.key}`;
    if (name === undefined || ledger.alertRaised(period)) return;
    const unpaid = status === "402";
    try {
      await deps.events.emit("alert.raised", {
        level: other === undefined ? "critical" : "warn",
        key: `${unpaid ? "ai-unpaid" : "ai-refused"}${other === undefined ? "" : `:${name}`}`,
        titleVi: unpaid ? `Tài khoản AI “${name}” cần thanh toán` : `Khoá AI “${name}” bị từ chối`,
        detailVi: `Nhà cung cấp AI từ chối mọi yêu cầu (HTTP ${status}), ${other === undefined ? "nên Vinh chưa trả lời hay đọc ảnh được" : `Vinh đang chạy bằng “${other}”`}. ${unpaid ? "Kiểm tra phần thanh toán của tài khoản AI." : "Kiểm tra khoá AI trong mục Cài đặt."}`,
        titleEn: unpaid ? `The AI account “${name}” needs a payment` : `The AI key “${name}” is refused`,
        detailEn: `The AI provider refuses every request (HTTP ${status}), ${other === undefined ? "so Vinh cannot answer or read pictures" : `and Vinh runs on “${other}”`}. ${unpaid ? "Check the billing of the AI account." : "Check the AI key under Settings."}`,
      });
      ledger.markAlertRaised(period);
    } catch (e) {
      deps.log.warn({ err: e }, "Could not raise the alert about the refused AI account");
    }
  }

  /** How hard it thinks when nobody says: `reasoning_effort` in its settings, or OpenRouter's `reasoning.effort`; undefined for one that cannot be told. */
  const ownEffort = (p: ProviderConfig): unknown => p.extra.reasoning_effort ?? (p.extra.reasoning as { effort?: unknown } | undefined)?.effort;
  /** "none" goes only to a model set up with it: the others refuse the whole call, so they get their own least ("low"). */
  const effortFor = (p: ProviderConfig, effort: AiCallOpts["effort"]): AiCallOpts["effort"] => (effort === "none" && ownEffort(p) !== "none" ? "low" : effort);
  /** The provider asked to think as hard as this call needs, when it is one that can be told. */
  const thinking = (p: ProviderConfig, asked: AiCallOpts["effort"]): ProviderConfig => {
    if (asked === undefined || ownEffort(p) === undefined) return p;
    const effort = effortFor(p, asked);
    return { ...p, extra: { ...p.extra, ...(p.extra.reasoning_effort !== undefined ? { reasoning_effort: effort } : { reasoning: { ...(p.extra.reasoning as object), effort } }) } };
  };
  /** A small answer asked for without thinking needs room for the little a model thinks all the same. */
  const roomFor = (p: ProviderConfig, o: AiCallOpts, max: number): number => (o.effort !== effortFor(p, o.effort) ? max + THINKS_ANYWAY : max);

  const cost = (s: AiSettings, p: ProviderConfig, i: number, o: number): number => {
    const price = p.price ?? s.defaultPrice;
    return (i * price.inputPerM + o * price.outputPerM) / 1e6;
  };

  /** Tries the providers of the tier in order. Returns the first non-empty answer. */
  async function run(system: string, turns: Turn[], o: AiCallOpts, tier: Tier, prompt: { id: string; version: number }, json?: { room: number; schema?: object; onCut: () => void }, agent?: Pick<Parameters<AiClient["converse"]>[0], "tools" | "steps" | "mustCall">): Promise<Completion & { api: string }> {
    const s = cfg();
    assertBudget(s, o);
    const candidates = providersForTier(s.providers, tier);
    const errors: string[] = [];
    let tried = 0;
    const inChars = system.length + turns.reduce((n, t) => n + t.text.length, 0) + (agent ? JSON.stringify([agent.tools, agent.steps.map((x) => ({ ...x, raw: undefined }))]).length : 0);
    const imageCount = turns.reduce((n, t) => n + (t.images?.length ?? 0), 0);
    for (const p of candidates) {
      const key = await secret(p.keyName);
      if (p.keyName !== "" && key === undefined) continue;
      if (!breaker.tryAcquire(p.name)) {
        errors.push(`${p.name}: skipped, circuit breaker open`);
        continue;
      }
      tried++;
      const row = { at: deps.clock.now(), feature: o.feature, tier, provider: p.name, model: p.model, promptId: prompt.id, promptVersion: prompt.version };
      const took = (): number => deps.clock.now().getTime() - row.at.getTime();
      const correlationId = currentCorrelationId();
      try {
        const r = await complete(thinking(p, o.effort), key, system, turns, { ...s, ...agent, ...(json ? { json: true, ...(json.schema ? { schema: json.schema } : {}) } : {}), maxTokens: roomFor(p, o, (o.maxTokens ?? s.maxTokens) * (json?.room ?? 1)), timeoutMs: Math.max(s.timeoutMs, o.timeoutMs ?? 0) }, fetchImpl, notTaken);
        const text = r.text.trim();
        const inputTokens = r.inputTokens ?? Math.ceil(inChars / 4) + imageCount * 1000;
        const outputTokens = r.outputTokens ?? Math.ceil((text.length + JSON.stringify(r.calls ?? "").length) / 4);
        const costUsd = r.costUsd ?? cost(s, p, inputTokens, outputTokens);
        const counted = { inputTokens, outputTokens, costUsd, ...(r.promptTokens !== undefined ? { promptTokens: r.promptTokens } : {}), ...(r.cachedTokens !== undefined ? { cachedTokens: r.cachedTokens } : {}), ms: took() };
        if (!text && !r.calls?.length) {
          // The provider still charged for the tokens it used.
          const msg = new ProviderError(p.name, 0, "empty answer").message;
          errors.push(msg);
          breaker.recordFailure(p.name);
          ledger.record({ ...row, ...counted, ok: false, error: msg, ...(correlationId ? { correlationId } : {}) });
          continue;
        }
        breaker.recordSuccess(p.name);
        ledger.record({ ...row, ...counted, ok: true, ...(correlationId ? { correlationId } : {}) });
        await warnSafely(s, o.feature);
        await warnRefused(errors, p.name);
        if (r.cut === true) json?.onCut();
        return { ...r, text, api: apiOf(p) };
      } catch (e) {
        const msg = describe(e);
        errors.push(msg);
        // Refused: the key may have been changed since it was read.
        if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) keys.delete(p.keyName);
        breaker.recordFailure(p.name);
        ledger.record({ ...row, inputTokens: 0, outputTokens: 0, costUsd: e instanceof ProviderError ? e.costUsd : 0, ms: took(), ok: false, error: msg.slice(0, 200), ...(correlationId ? { correlationId } : {}) });
        deps.log.warn({ provider: p.name, feature: o.feature }, "AI provider failed, trying the next one");
      }
    }
    if (tried === 0 && errors.length === 0) throw new AiUnavailableError(`No AI provider is ready for tier "${tier}". Check the keys and models in the AI settings.`);
    await warnRefused(errors);
    throw Object.assign(new AiUnavailableError(`Every AI provider failed:\n  ${errors.join("\n  ")}`), { called: true, away: errors.every((e) => AWAY.test(e)) });
  }

  async function prepare(input: AiInput, o: AiCallOpts, extraSystem: string[]) {
    const prompt = prompts.get(o.prompt);
    const images = await Promise.all((input.images ?? []).map((i) => loadImage(i, deps.mediaRoot, cfg().maxImageBytes)));
    const system = [prompt.text, input.system, ...extraSystem].filter((x): x is string => !!x).join("\n\n");
    const text = input.text ?? "";
    const turns: Turn[] = [{ role: "user", text: text === "" && images.length === 0 ? "(empty)" : text, ...(images.length ? { images } : {}) }];
    // A picture never goes to a model that only reads.
    return { prompt, system, turns, tier: images.length > 0 && o.tier !== "look" ? ("vision" as const) : o.tier };
  }

  async function structured<T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts, hint: string): Promise<T> {
    const { prompt, system, turns, tier } = await prepare(input, o, [hint]);
    const form = describedSchema(schema);
    let lastError = "";
    let room = 1;
    let asked = turns;
    // One retry: told what was wrong (or given double room if cut off). No third attempt burning extra tokens.
    for (let attempt = 1; attempt <= 2; attempt++) {
      let cut = false;
      const { text: reply } = await run(system, asked, o, tier, prompt, { room, ...(form ? { schema: form } : {}), onCut: () => (cut = true) });
      let hint: string;
      try {
        const parsed = schema.safeParse(parseJson(reply));
        if (parsed.success) return parsed.data;
        lastError = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
        hint = lastError;
      } catch (e) {
        // The parser's own message can quote the reply, so it goes only into the retry prompt.
        lastError = cut ? "the answer was cut off: it ran out of room" : "reply was not valid JSON";
        hint = `not valid JSON (${describe(e)})`;
      }
      deps.log.warn({ feature: o.feature, prompt: prompt.id, attempt, cut, chars: reply.length, problem: lastError.slice(0, 200) }, "AI answer not usable");
      // Cut off: the same question again with twice the room, not the half answer to go on from.
      if (cut) room *= 2;
      asked = cut ? turns : [...turns, { role: "assistant", text: reply }, { role: "user", text: `Your previous answer was rejected: ${hint}. Reply again with the corrected JSON only.` }];
    }
    throw new AiSchemaError(o.feature, lastError);
  }

  /**
   * True when the form has a place for names nobody lists beforehand (the arguments of a tool). Held to such a form the model can only
   * leave that place empty: every tool was called with nothing. It is told the schema in words then, and any JSON is taken.
   */
  function isOpen(x: unknown): boolean {
    if (Array.isArray(x)) return x.some(isOpen);
    if (typeof x !== "object" || x === null) return false;
    const o = x as Record<string, unknown>;
    if (o.type === "object" && o.properties === undefined) return true;
    // `{}` says "anything".
    return Object.entries(o).some(([k, v]) => (k === "properties" ? Object.values(v as object).some((p) => isOpen(p) || Object.keys(p as object).length === 0) : k !== "additionalProperties" && isOpen(v)));
  }

  /**
   * The form without its limits (how long, how many, how much): Gemini refuses one with many of them ("too many states"), and they are
   * checked here anyway. What stays is what a long answer gets wrong: the names, the nesting, every bracket.
   */
  function withoutLimits(x: unknown): unknown {
    if (Array.isArray(x)) return x.map(withoutLimits);
    if (typeof x !== "object" || x === null) return x;
    const drop = new Set(["minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "pattern", "format", "default", "additionalProperties"]);
    // Under `properties` the keys are names people chose, not rules.
    return Object.fromEntries(Object.entries(x).flatMap(([k, v]) => (k === "properties" ? [[k, Object.fromEntries(Object.entries(v as object).map(([n, p]) => [n, withoutLimits(p)]))]] : drop.has(k) ? [] : [[k, withoutLimits(v)]])));
  }

  /**
   * The schema as JSON Schema, or undefined for one that cannot be described (with transforms). What has a default here is asked for
   * all the same: a question the form leaves open is one the model skips.
   */
  function describedSchema(schema: z.ZodType): object | undefined {
    try {
      const form = z.toJSONSchema(schema, { io: "output" }) as Record<string, unknown>;
      delete form.$schema;
      return isOpen(form) ? undefined : (withoutLimits(form) as object);
    } catch {
      return undefined;
    }
  }

  function schemaHint(schema: z.ZodType): string {
    let described = "";
    try {
      described = ` Schema: ${JSON.stringify(z.toJSONSchema(schema))}`;
    } catch {
      // Schemas that cannot be described (for example with transforms) are sent without the description.
    }
    return `Reply with a single JSON value only, with no Markdown and no commentary.${described}`;
  }

  async function firstReady(): Promise<{ p: ProviderConfig; key: string | undefined } | undefined> {
    // As they are now: somebody may have just entered or taken one out.
    keys.clear();
    for (const p of cfg().providers) {
      const key = await secret(p.keyName);
      if (providerState(p, key !== undefined, breaker.isOpen(p.name)) === "ready") return { p, key };
    }
    return undefined;
  }

  return {
    prompts,

    async extract<T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts): Promise<T> {
      return structured(schema, input, o, schemaHint(schema));
    },

    async write(input, o) {
      const { prompt, system, turns, tier } = await prepare(input, o, []);
      return (await run(system, turns, o, tier, prompt)).text;
    },

    async converse(input, o): Promise<AiAnswer> {
      const { prompt, system, turns, tier } = await prepare(input, o, []);
      const r = await run(system, turns, o, tier, prompt, undefined, { tools: input.tools.map((t) => ({ ...t, parameters: withoutLimits(t.parameters) as Record<string, unknown> })), steps: input.steps, ...(input.mustCall === true ? { mustCall: true } : {}) });
      return { text: r.text, calls: r.calls ?? [], ...(r.message !== undefined ? { raw: { api: r.api, message: r.message } } : {}) };
    },

    async classify<K extends string>(options: K[], input: AiInput, o: AiCallOpts) {
      if (options.length === 0) throw new Error("classify needs at least one option");
      const schema = z.object({ choice: z.enum(options as [K, ...K[]]), confidence: z.number().min(0).max(1) });
      const hint = `Choose exactly one of: ${options.map((x) => JSON.stringify(x)).join(", ")}. Reply with JSON only: {"choice": <one option>, "confidence": <number from 0 to 1>}.`;
      return structured(schema, input, o, hint);
    },

    spend() {
      const { day, month } = ledger.periods();
      return { monthUsd: ledger.spentSince(month.since), capUsd: cfg().monthlyUsd, byFeature: ledger.spentByFeatureSince(month.since), dayUsd: ledger.spentSince(day.since) };
    },

    async status() {
      const out: ProviderStatus[] = [];
      for (const p of cfg().providers) {
        const key = await secret(p.keyName);
        out.push({ name: p.name, model: p.model, tiers: p.tiers, state: providerState(p, key !== undefined, breaker.isOpen(p.name)), price: p.price ? "set" : "default" });
      }
      return out;
    },

    async models(name) {
      const s = cfg();
      const p = s.providers.find((x) => x.name === name);
      if (!p) throw new Error(`No AI provider called "${name}"`);
      return listModels(p, await secret(p.keyName), s.timeoutMs, fetchImpl);
    },

    async probe() {
      const ready = await firstReady();
      if (!ready) return { ok: false, detail: "no AI provider is ready" };
      try {
        const list = await listModels(ready.p, ready.key, cfg().timeoutMs, fetchImpl);
        return { ok: true, detail: `${ready.p.name}: ${list.length} models` };
      } catch (e) {
        return { ok: false, detail: describe(e) };
      }
    },
  };
}
