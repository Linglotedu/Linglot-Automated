import type { z } from "zod";
import { NEW_MESSAGE, type AiCallOpts, type AiClient, type AiInput, type AiSpend, type Tier } from "@linglot/core";

type Matcher = RegExp | ((input: AiInput) => boolean);
/** `out` as a function reads the input too (a conversation turn answers differently once its tool has run). */
type Rule = { match: Matcher; out: unknown };

export type FakeAiCall = { method: "extract" | "write" | "classify"; input: AiInput; tier: Tier };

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
      const out = this.answer("classify", input, o);
      const reply = typeof out === "string" ? { choice: out, confidence: 1 } : (out as { choice: string; confidence: number });
      if (!options.includes(reply.choice as K)) throw new Error(`FakeAi: "${reply.choice}" is not one of the options`);
      return { choice: reply.choice as K, confidence: reply.confidence };
    });
  }

  private answer(method: FakeAiCall["method"], input: AiInput, o: AiCallOpts): unknown {
    this.calls.push({ method, input, tier: o.tier });
    if (this.failure) throw this.failure;
    const rule = this.rules.find((r) => (typeof r.match === "function" ? r.match(input) : r.match.test(input.text ?? "")));
    // Talk nobody scripted, that he need not answer, he leaves alone, as the real model does with chatter.
    if (!rule && method === "extract" && overheard(input)) return { silent: true };
    if (!rule) throw new Error(`FakeAi: no reply set up for ${method} "${input.text ?? ""}"`);
    return typeof rule.out === "function" ? (rule.out as (i: AiInput) => unknown)(input) : rule.out;
  }
}
