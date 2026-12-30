import type { z } from "zod";
import { LATER, NEW_MESSAGE, TOOL_RESULT, type AiAnswer, type AiCallOpts, type AiClient, type AiInput, type AiSpend, type AiStep, type AiTool, type Tier } from "@linglot/core";

type Matcher = RegExp | ((input: AiInput) => boolean);
/** `out` as a function reads the input too (a conversation turn answers differently once its tool has run). */
type Rule = { match: Matcher; out: unknown };

export type FakeAiCall = { method: "extract" | "write" | "classify"; input: AiInput; tier: Tier; exactPlaces?: true };

/** Runs `fn` and turns its result or its throw into a promise, so callers see failures the way they would from a real client. */
function settle<T>(fn: () => T): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (err) {
    return Promise.reject(err instanceof Error ? err : new Error(String(err)));
  }
}

/** A conversation turn where nobody told him he must answer. */
const overheard = (i: AiInput): boolean => (i.text ?? "").includes(`\n\n${NEW_MESSAGE}:\n`) && !(i.text ?? "").includes("phải trả lời");

/** A scripted AI: the first rule whose matcher accepts the input supplies the answer. */
export class FakeAi implements AiClient {
  calls: FakeAiCall[] = [];
  /** Whether his answer to a colleague claims something nobody did, or only that he wrote it down (`claimed-done`). Not among `calls`; no answer does unless a test says so. */
  doubts: (heard: string) => boolean | "noted" = () => false;
  /** Whether the person only asked about the step he is about to take (`told-to`). Not among `calls`; he was told to unless a test says so. */
  onlyAsked: (heard: string) => boolean = () => false;
  /** What else a message asks for that says yes to his question in other words (`agreed`), "" when nothing; or how that check reads it. Not among `calls`; the turn judges it unless a test says so. */
  agrees: (heard: string) => string | { change: string; yes: string } | undefined = () => undefined;
  private rules: Rule[] = [];
  private failure: Error | undefined;
  private spent: AiSpend = { monthUsd: 0, capUsd: 30, byFeature: {}, dayUsd: 0 };

  reply(match: Matcher, out: unknown): this {
    this.rules.push({ match, out });
    return this;
  }

  /** Every later call rejects with `err`, and `probe()` reports the failure. */
  failWith(err: Error): this {
    this.failure = err;
    return this;
  }

  /** Ends `failWith`: calls are answered again. */
  recover(): this {
    this.failure = undefined;
    return this;
  }

  /** What `spend()` reports from now on (nothing spent, a US$30 cap, until set). */
  setSpend(s: Partial<AiSpend>): this {
    this.spent = { ...this.spent, ...s };
    return this;
  }

  spend(): AiSpend {
    return { ...this.spent, byFeature: { ...this.spent.byFeature } };
  }

  /** The health check the bot runs every hour, like the AI gateway's (not recorded in `calls`). */
  probe(): Promise<{ ok: boolean; detail: string }> {
    return Promise.resolve(this.failure ? { ok: false, detail: this.failure.message } : { ok: true, detail: "fake AI" });
  }

  extract<T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts): Promise<T> {
    if (o.prompt === "told-to") {
      const heard = input.text ?? "";
      return settle(() => schema.parse({ told: this.onlyAsked(heard) ? [] : [...(heard.split("STEPS:")[1] ?? "").matchAll(/^(\d+)\./gmu)].map((m) => Number(m[1])) }));
    }
    if (o.prompt === "agreed") {
      const heard = input.text ?? "";
      const read = this.agrees(heard);
      return settle(() => schema.parse(typeof read === "object" ? { ...read, rest: "" } : { change: "", yes: read === undefined ? "" : heard.split("MESSAGE:\n")[1], rest: read ?? "" }));
    }
    return settle(() => schema.parse(this.answer("extract", input, o)));
  }

  write(input: AiInput, o: AiCallOpts): Promise<string> {
    return settle(() => {
      const out = this.answer("write", input, o);
      if (typeof out !== "string") throw new Error("FakeAi: write expects a string reply");
      return out;
    });
  }

  classify<K extends string>(options: K[], input: AiInput, o: AiCallOpts): Promise<{ choice: K; confidence: number }> {
    return settle(() => {
      if (o.prompt === "claimed-done") {
        const doubt = this.doubts(input.text ?? "");
        return { choice: (doubt === "noted" ? "noted" : doubt ? "not_done" : "fine") as K, confidence: 1 };
      }
      const out = this.answer("classify", input, o);
      const reply = typeof out === "string" ? { choice: out, confidence: 1 } : (out as { choice: string; confidence: number });
      if (!options.includes(reply.choice as K)) throw new Error(`FakeAi: "${reply.choice}" is not one of the options`);
      return { choice: reply.choice as K, confidence: reply.confidence };
    });
  }

  /**
   * A step of the agent, scripted like the rest: what the tools returned is put behind the message in words, and a script
   * answers `{ reply, tools, silent, agreed }`. The last two are tools of the turn (`stay_silent`, `they_agree`).
   */
  converse(input: AiInput & { tools: AiTool[]; steps: readonly AiStep[] }, o: AiCallOpts): Promise<AiAnswer> {
    return settle(() => {
      const after = input.steps.flatMap((x) => (x.kind === "results" ? x.results.filter((r) => r.text !== LATER).map((r) => `${TOOL_RESULT} ${r.name} ${r.text}`) : x.kind === "note" ? [x.text] : []));
      const out = this.answer("extract", { ...input, text: [input.text ?? "", ...after].join("\n\n"), system: [input.system ?? "", "CÔNG CỤ:", ...input.tools.map((t) => `- ${t.name}: ${t.description}`)].join("\n") }, o) as { reply?: string | null; tools?: { action: string; args?: Record<string, unknown> | null }[] | null; silent?: boolean | null; agreed?: boolean | null };
      const asked = [...(out.tools ?? []), ...(out.silent === true ? [{ action: "stay_silent" }] : []), ...(out.agreed === true ? [{ action: "they_agree" }] : [])];
      return { text: out.reply ?? "", calls: asked.map((t, i) => ({ id: `c${input.steps.length}-${i}`, name: t.action, args: ("args" in t ? t.args : undefined) ?? {} })) };
    });
  }

  private answer(method: FakeAiCall["method"], input: AiInput, o: AiCallOpts): unknown {
    this.calls.push({ method, input, tier: o.tier, ...(o.exactPlaces === true ? { exactPlaces: true as const } : {}) });
    if (this.failure) throw this.failure;
    const rule = this.rules.find((r) => (typeof r.match === "function" ? r.match(input) : r.match.test(input.text ?? "")));
    // Talk nobody scripted, that he need not answer, he leaves alone, as the real model does with chatter.
    if (!rule && method === "extract" && overheard(input)) return { silent: true };
    if (!rule) throw new Error(`FakeAi: no reply set up for ${method} "${input.text ?? ""}"`);
    return typeof rule.out === "function" ? (rule.out as (i: AiInput) => unknown)(input) : rule.out;
  }
}
