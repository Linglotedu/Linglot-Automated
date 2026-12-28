import { randomUUID } from "node:crypto";
import type { AiStep, AiTool, AiToolCall } from "@linglot/core";
import { hostSaid } from "./said.js";
import type { ProviderConfig } from "./settings.js";

/** A provider call failed. The message carries the provider and status only: reply bodies can echo keys or user text. What may be shown of one is in `said`. */
export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    detail: string,
    /** What the call cost all the same, when the provider says so. */
    readonly costUsd = 0,
    /** The beginning of what came back, for the log. */
    readonly said?: string,
  ) {
    super(`${provider}: ${status ? `HTTP ${status}` : "error"}${detail ? ` ${detail}` : ""}`);
    this.name = "ProviderError";
  }
}

export type Image = { mime: string; base64: string };
export type Turn = { role: "user" | "assistant"; text: string; images?: Image[] };
/** `json`: only a JSON object is wanted, of the form `schema`; a provider that can promise that is asked to. */
type CallSettings = { timeoutMs: number; maxTokens: number; temperature: number; json?: boolean; schema?: object; tools?: readonly AiTool[]; steps?: readonly AiStep[]; mustCall?: boolean };
/** `cut`: the answer stopped because it ran out of room, not because it was finished. */
export type Completion = { text: string; calls?: AiToolCall[]; /** The provider's own message, to be given back unchanged. */ message?: unknown; cut?: boolean; /** What is paid for: the cached part of `promptTokens` at its lower price. */ inputTokens?: number; promptTokens?: number; cachedTokens?: number; outputTokens?: number; /** What the provider itself says it took for this call. */ costUsd?: number; /** A call no tool can run as it stands (`fits`), and its shape for the log. */ garbled?: { tool: string; said: string }; /** The beginning of what came back, for the log: of the whole reply, or of the model's own words. */ said: (what: "reply" | "answer") => string };

type Obj = Record<string, unknown>;

async function request(fetchImpl: typeof fetch, name: string, url: string, init: { method: string; headers: Record<string, string>; key: string | undefined; body?: Obj }, timeoutMs: number): Promise<{ data: Obj; raw: string }> {
  const why = (e: unknown): string => {
    const err = e as { name?: string; cause?: { code?: string } };
    return err.name === "TimeoutError" || err.name === "AbortError" ? "timed out" : (err.cause?.code ?? "network error");
  };
  let raw = "";
  const said = (what: "error" | "reply"): string => hostSaid(raw, what, init.body ?? {}, init.key);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: init.method,
      headers: { "content-type": "application/json", ...init.headers },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new ProviderError(name, 0, why(e));
  }
  try {
    const text = new TextDecoder();
    for await (const part of res.body ?? []) raw += text.decode(part as Uint8Array, { stream: true });
  } catch (e) {
    // A host may say 200 at once and then work on: time can run out, or the line break, while its answer is on the way.
    if (res.ok) throw new ProviderError(name, 0, why(e), 0, said("reply"));
  }
  if (!res.ok) throw new ProviderError(name, res.status, "", 0, said("error"));
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data === "object" && data !== null) return { data: data as Obj, raw };
  } catch {
    // Said below.
  }
  throw new ProviderError(name, res.status, "reply was not JSON", 0, said("reply"));
}

const base = (p: ProviderConfig): string => p.baseUrl.replace(/\/$/, "");
const GOOGLE = "generativelanguage.googleapis.com";
const OPENROUTER = "openrouter.ai";
const hostOf = (p: ProviderConfig): string => new URL(p.baseUrl).hostname;
/** Whose bill it goes on: all the models at OpenRouter share one account. */
export const accountOf = (p: ProviderConfig): string => (hostOf(p) === OPENROUTER ? "OpenRouter" : hostOf(p) === GOOGLE ? "Google AI Studio" : p.name);
/**
 * The models behind one address take each other's messages, signatures and all: another one there can go on with a talk. At OpenRouter they come
 * from many makers, so there each takes only its own.
 */
export const apiOf = (p: ProviderConfig): string => `${p.type} ${base(p)}${hostOf(p) === OPENROUTER ? ` ${p.model}` : ""}`;
/** Google refuses a call without the signature it gave, also one another maker's model asked for; this one, by its own rules, stands in for it. */
const UNSIGNED = { extra_content: { google: { thought_signature: "skip_thought_signature_validator" } } };
/** `null` in `extra` takes a field out. */
const withExtra = (p: ProviderConfig, body: Obj): Obj => Object.fromEntries(Object.entries({ ...body, ...p.extra }).filter(([, v]) => v !== null));

function openAiContent(t: Turn): unknown {
  if (!t.images?.length) return t.text;
  return [
    ...(t.text ? [{ type: "text", text: t.text }] : []),
    ...t.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mime};base64,${i.base64}` } })),
  ];
}

function anthropicContent(t: Turn): unknown {
  if (!t.images?.length) return t.text;
  return [
    ...t.images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.base64 } })),
    ...(t.text ? [{ type: "text", text: t.text }] : []),
  ];
}

/** Tool names may hold no dot at the providers: "class.open" travels as "class__open". */
const sent = (name: string): string => name.replaceAll(".", "__");
const received = (name: string): string => name.replaceAll("__", ".");

/** A model's arguments: an object, or undefined for what is none. */
function argsFrom(v: unknown): Obj | undefined {
  let x: unknown = v ?? {};
  if (typeof x === "string") {
    try {
      x = JSON.parse(x === "" ? "{}" : x);
    } catch {
      return undefined;
    }
  }
  return typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Obj) : undefined;
}

/** Whether every name in `v` is one its form has. A form that names none takes any. */
function fits(form: unknown, v: unknown): boolean {
  if (typeof form !== "object" || form === null || typeof v !== "object" || v === null) return true;
  const { properties, items } = form as { properties?: Obj; items?: unknown };
  if (Array.isArray(v)) return v.every((x) => fits(items, x));
  return properties === undefined || Object.entries(v).every(([k, x]) => Object.hasOwn(properties, k) && fits(properties[k], x));
}

/**
 * The calls of a reply. One host's decoder could not write the names inside a list and wrote others beside them ("page.x"): the tool then ran on
 * what was left. So a call that is no JSON, or has a name its tool does not know, is told apart here and not run.
 */
function callsOf(asked: readonly { id: string; name: unknown; args: unknown }[], tools: readonly AiTool[] | undefined, hide: (args: string) => string): Pick<Completion, "calls" | "garbled"> {
  const calls: AiToolCall[] = [];
  let garbled: Completion["garbled"];
  for (const c of asked) {
    const name = received(String(c.name));
    const args = argsFrom(c.args);
    if (args === undefined || !fits(tools?.find((t) => t.name === name)?.parameters, args)) garbled ??= { tool: name, said: hide(typeof c.args === "string" ? c.args : JSON.stringify(c.args)) };
    calls.push({ id: c.id, name, args: args ?? {} });
  }
  return { ...(calls.length > 0 ? { calls } : {}), ...(garbled ? { garbled } : {}) };
}

function openAiSteps(p: ProviderConfig, steps: readonly AiStep[]): unknown[] {
  return steps.flatMap((s): unknown[] => {
    if (s.kind === "note") return [{ role: "user", content: s.text }];
    if (s.kind === "results") return s.results.map((r) => ({ role: "tool", tool_call_id: r.id, content: r.text }));
    if (s.raw?.api === apiOf(p)) return [s.raw.message];
    const unsigned = (i: number): object => (i === 0 && hostOf(p) === GOOGLE ? UNSIGNED : {});
    return [{ role: "assistant", content: s.text, ...(s.calls.length > 0 ? { tool_calls: s.calls.map((c, i) => ({ id: c.id, type: "function", function: { name: sent(c.name), arguments: JSON.stringify(c.args) }, ...unsigned(i) })) } : {}) }];
  });
}

function anthropicSteps(api: string, steps: readonly AiStep[]): unknown[] {
  return steps.map((s): unknown => {
    if (s.kind === "note") return { role: "user", content: s.text };
    if (s.kind === "results") return { role: "user", content: s.results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.text })) };
    if (s.raw?.api === api) return s.raw.message;
    return { role: "assistant", content: [...(s.text !== "" ? [{ type: "text", text: s.text }] : []), ...s.calls.map((c) => ({ type: "tool_use", id: c.id, name: sent(c.name), input: c.args }))] };
  });
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** One chat completion against `p`. `key` is undefined for a keyless provider. */
export async function complete(p: ProviderConfig, key: string | undefined, system: string, turns: Turn[], s: CallSettings, fetchImpl: typeof fetch, notTaken = new Set<string>()): Promise<Completion> {
  if (p.type === "anthropic") {
    const cacheable = (s.tools?.length ?? 0) > 0;
    const tools = s.tools?.map((t, i) => ({
      name: sent(t.name), description: t.description, input_schema: t.parameters,
      ...(i === (s.tools?.length ?? 0) - 1 ? { cache_control: { type: "ephemeral" } } : {}),
    }));
    const body = withExtra(p, {
      model: p.model,
      max_tokens: s.maxTokens,
      temperature: s.temperature,
      ...(system ? { system: cacheable ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] : system } : {}),
      messages: [...turns.map((t) => ({ role: t.role, content: anthropicContent(t) })), ...anthropicSteps(apiOf(p), s.steps ?? [])],
      ...(tools?.length ? { tools, ...(s.mustCall === true ? { tool_choice: { type: "any" } } : {}) } : {}),
    });
    const { data, raw } = await request(fetchImpl, p.name, `${base(p)}/v1/messages`, { method: "POST", headers: { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" }, key, body }, s.timeoutMs);
    const blocks = Array.isArray(data.content) ? (data.content as Obj[]) : [];
    const usage = (data.usage ?? {}) as Obj;
    const made = callsOf(blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: String(b.id), name: b.name, args: b.input })), s.tools, (args) => hostSaid(args, "answer", body, key));
    const rawIn = num(usage.input_tokens);
    const cachedIn = num(usage.cache_read_input_tokens) ?? 0;
    const text = blocks.filter((b) => b.type === "text").map((b) => typeof b.text === "string" ? b.text : "").join("");
    return {
      ...made,
      ...(made.calls ? { message: { role: "assistant", content: blocks } } : {}),
      ...(data.stop_reason === "max_tokens" ? { cut: true } : {}),
      text,
      said: (what) => hostSaid(what === "answer" ? text : raw, what, body, key),
      ...(rawIn !== undefined ? { inputTokens: rawIn + Math.round(cachedIn * 0.1), promptTokens: rawIn + cachedIn, cachedTokens: cachedIn } : {}),
      ...(num(usage.output_tokens) !== undefined ? { outputTokens: num(usage.output_tokens)! } : {}),
    };
  }
  let body: Obj = {};
  let raw = "";
  const ask = async (format: object | undefined): Promise<Obj> => {
    body = withExtra(p, {
      model: p.model,
      messages: [...(system ? [{ role: "system", content: system }] : []), ...turns.map((t) => ({ role: t.role, content: openAiContent(t) })), ...openAiSteps(p, s.steps ?? [])],
      ...(s.tools?.length ? { tools: s.tools.map((t) => ({ type: "function", function: { name: sent(t.name), description: t.description, parameters: t.parameters } })), ...(s.mustCall === true ? { tool_choice: "required" } : {}) } : {}),
      max_tokens: s.maxTokens,
      temperature: s.temperature,
      ...(format ? { response_format: format } : {}),
    });
    const got = await request(fetchImpl, p.name, `${base(p)}/chat/completions`, { method: "POST", headers: key ? { authorization: `Bearer ${key}` } : {}, key, body }, s.timeoutMs);
    raw = got.raw;
    const reply = got.data;
    // OpenRouter says 200 as soon as a host takes the call. What goes wrong after that stands in the reply, beside the half of an answer there was.
    const failed = (reply.error ?? (Array.isArray(reply.choices) ? (reply.choices[0] as Obj | undefined)?.error : undefined)) as Obj | null | undefined;
    if (failed) throw new ProviderError(p.name, num(failed.code) ?? 0, "stopped while answering", num((reply.usage as Obj | undefined)?.cost), hostSaid(JSON.stringify(failed), "error", body, key));
    return reply;
  };
  const router = hostOf(p) === OPENROUTER;
  const named = (form: { type: string }): string => `${apiOf(p)} ${form.type}`;
  const forms: ({ type: string } | undefined)[] = s.json !== true || !(router || hostOf(p) === GOOGLE)
    ? [undefined]
    : [...[...(s.schema ? [{ type: "json_schema", json_schema: { name: "answer", schema: s.schema } }] : []), { type: "json_object" }].filter((f) => !notTaken.has(named(f))), ...(router ? [undefined] : [])];
  let data: Obj = {};
  const refused: string[] = [];
  for (const [i, form] of forms.entries()) {
    try {
      data = await ask(form);
      // A looser one was taken, so it was the form and not the call: the stricter one is not asked for again.
      for (const f of refused) notTaken.add(f);
      break;
    } catch (e) {
      // A form the provider does not take (OpenRouter says 404: no host of this model takes it): the next looser one, checked here as always.
      if (i === forms.length - 1 || !(e instanceof ProviderError && (e.status === 400 || (router && e.status === 404)))) throw e;
      if (form && e.status === 404) refused.push(named(form));
    }
  }
  const choice = Array.isArray(data.choices) ? ((data.choices[0] ?? {}) as Obj) : {};
  const message = (choice.message ?? {}) as Obj;
  const content = message.content;
  // A call without an id gets one, in the message given back too: results are matched to calls by it.
  const asked = (Array.isArray(message.tool_calls) ? (message.tool_calls as Obj[]) : []).map((c) => (typeof c.id === "string" && c.id !== "" ? c : { ...c, id: randomUUID() }));
  const made = callsOf(asked.map((c) => ({ id: c.id as string, name: (c.function as Obj | undefined)?.name, args: (c.function as Obj | undefined)?.arguments })), s.tools, (args) => hostSaid(args, "answer", body, key));
  const usage = (data.usage ?? {}) as Obj;
  const promptTokens = num(usage.prompt_tokens);
  const details = (usage.prompt_tokens_details ?? {}) as Obj;
  const cachedTokens = Math.min(promptTokens ?? 0, num(details.cached_tokens) ?? 0);
  const text = typeof content === "string" ? content : "";
  // Cached prefix tokens are billed at ~10–25% of input price across Gemini/OpenAI/DeepSeek; count them at 25% conservatively.
  return {
    ...made,
    ...(made.calls ? { message: { ...message, role: "assistant", tool_calls: asked } } : {}),
    ...(choice.finish_reason === "length" ? { cut: true } : {}),
    text,
    said: (what) => hostSaid(what === "answer" ? text : raw, what, body, key),
    ...(promptTokens !== undefined ? { inputTokens: promptTokens - Math.round(cachedTokens * 0.75), promptTokens, cachedTokens } : {}),
    ...(num(usage.cost) !== undefined ? { costUsd: num(usage.cost)! } : {}),
    // Gemini leaves what it thought out of the answer's tokens and bills it all the same: it is in the total.
    ...(num(usage.completion_tokens) !== undefined ? { outputTokens: Math.max(num(usage.completion_tokens)!, (num(usage.total_tokens) ?? 0) - (promptTokens ?? 0)) } : {}),
  };
}

/** The model ids a provider offers, sorted. */
export async function listModels(p: ProviderConfig, key: string | undefined, timeoutMs: number, fetchImpl: typeof fetch): Promise<string[]> {
  const anthropic = p.type === "anthropic";
  const headers: Record<string, string> = anthropic ? { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" } : key ? { authorization: `Bearer ${key}` } : {};
  const { data } = await request(fetchImpl, p.name, `${base(p)}${anthropic ? "/v1/models" : "/models"}`, { method: "GET", headers, key }, timeoutMs);
  const list = Array.isArray(data.data) ? (data.data as Obj[]) : [];
  return list.map((m) => String(m.id)).sort();
}
