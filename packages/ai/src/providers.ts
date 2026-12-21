import type { ProviderConfig } from "./settings.js";

/** A provider call failed. The message carries the provider and status only: reply bodies can echo keys or user text. */
export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    detail: string,
  ) {
    super(`${provider}: ${status ? `HTTP ${status}` : "error"}${detail ? ` ${detail}` : ""}`);
    this.name = "ProviderError";
  }
}

export type Image = { mime: string; base64: string };
export type Turn = { role: "user" | "assistant"; text: string; images?: Image[] };
/** `json`: only a JSON object is wanted, of the form `schema`; a provider that can promise that is asked to. */
export type CallSettings = { timeoutMs: number; maxTokens: number; temperature: number; json?: boolean; schema?: object };
/** `cut`: the answer stopped because it ran out of room, not because it was finished. */
export type Completion = { text: string; cut?: boolean; inputTokens?: number; outputTokens?: number };

type Obj = Record<string, unknown>;

async function request(fetchImpl: typeof fetch, name: string, url: string, init: { method: string; headers: Record<string, string>; body?: unknown }, timeoutMs: number): Promise<Obj> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: init.method,
      headers: { "content-type": "application/json", ...init.headers },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const err = e as { name?: string; cause?: { code?: string }; message?: string };
    const timedOut = err.name === "TimeoutError" || err.name === "AbortError";
    throw new ProviderError(name, 0, timedOut ? "timed out" : (err.cause?.code ?? "network error"));
  }
  if (!res.ok) throw new ProviderError(name, res.status, "");
  try {
    return (await res.json()) as Obj;
  } catch {
    throw new ProviderError(name, res.status, "reply was not JSON");
  }
}

const base = (p: ProviderConfig): string => p.baseUrl.replace(/\/$/, "");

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

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** One chat completion against `p`. `key` is undefined for a keyless provider. */
export async function complete(p: ProviderConfig, key: string | undefined, system: string, turns: Turn[], s: CallSettings, fetchImpl: typeof fetch): Promise<Completion> {
  if (p.type === "anthropic") {
    const data = await request(fetchImpl, p.name, `${base(p)}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" },
      body: {
        model: p.model,
        max_tokens: s.maxTokens,
        temperature: s.temperature,
        ...(system ? { system } : {}),
        messages: turns.map((t) => ({ role: t.role, content: anthropicContent(t) })),
        ...p.extra,
      },
    }, s.timeoutMs);
    const blocks = Array.isArray(data.content) ? (data.content as Obj[]) : [];
    const usage = (data.usage ?? {}) as Obj;
    return {
      ...(data.stop_reason === "max_tokens" ? { cut: true } : {}),
      text: blocks.filter((b) => b.type === "text").map((b) => typeof b.text === "string" ? b.text : "").join(""),
      ...(num(usage.input_tokens) !== undefined ? { inputTokens: num(usage.input_tokens)! } : {}),
      ...(num(usage.output_tokens) !== undefined ? { outputTokens: num(usage.output_tokens)! } : {}),
    };
  }
  const strict = s.json === true && new URL(p.baseUrl).hostname === "generativelanguage.googleapis.com";
  const ask = (format: object | undefined): Promise<Obj> => request(fetchImpl, p.name, `${base(p)}/chat/completions`, {
    method: "POST",
    headers: key ? { authorization: `Bearer ${key}` } : {},
    body: {
      model: p.model,
      messages: [...(system ? [{ role: "system", content: system }] : []), ...turns.map((t) => ({ role: t.role, content: openAiContent(t) }))],
      max_tokens: s.maxTokens,
      temperature: s.temperature,
      ...(format ? { response_format: format } : {}),
      ...p.extra,
    },
  }, s.timeoutMs);
  let data: Obj;
  try {
    data = await ask(!strict ? undefined : s.schema ? { type: "json_schema", json_schema: { name: "answer", schema: s.schema } } : { type: "json_object" });
  } catch (e) {
    // A form the provider does not take: any JSON then, checked here as always.
    if (!(strict && s.schema && e instanceof ProviderError && e.status === 400)) throw e;
    data = await ask({ type: "json_object" });
  }
  const choice = Array.isArray(data.choices) ? ((data.choices[0] ?? {}) as Obj) : {};
  const content = ((choice.message ?? {}) as Obj).content;
  const usage = (data.usage ?? {}) as Obj;
  return {
    ...(choice.finish_reason === "length" ? { cut: true } : {}),
    text: typeof content === "string" ? content : "",
    ...(num(usage.prompt_tokens) !== undefined ? { inputTokens: num(usage.prompt_tokens)! } : {}),
    // Gemini leaves what it thought out of the answer's tokens and bills it all the same: it is in the total.
    ...(num(usage.completion_tokens) !== undefined ? { outputTokens: Math.max(num(usage.completion_tokens)!, (num(usage.total_tokens) ?? 0) - (num(usage.prompt_tokens) ?? 0)) } : {}),
  };
}

/** The model ids a provider offers, sorted. */
export async function listModels(p: ProviderConfig, key: string | undefined, timeoutMs: number, fetchImpl: typeof fetch): Promise<string[]> {
  const anthropic = p.type === "anthropic";
  const headers: Record<string, string> = anthropic ? { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" } : key ? { authorization: `Bearer ${key}` } : {};
  const data = await request(fetchImpl, p.name, `${base(p)}${anthropic ? "/v1/models" : "/models"}`, { method: "GET", headers }, timeoutMs);
  const list = Array.isArray(data.data) ? (data.data as Obj[]) : [];
  return list.map((m) => String(m.id)).sort();
}
