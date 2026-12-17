import type { GroupKind } from "../directory/directory.js";
import { foldVi, normalizeVi } from "../time/normalize-vi.js";
import type { ActionSummary, Requester } from "./types.js";

export type Intent = { action: string; args: unknown; confidence: number; source: "rule" | "ai" };

export interface IntentResolver {
  resolve(input: { text: string; requester: Requester; threadKind: GroupKind | "dm"; allowed: ActionSummary[] }): Promise<Intent | null>;
}

/** Patterns run on foldVi(text); `args` gets the match on the folded text and the original, so values keep their diacritics. */
export type RuleIntent = {
  action: string;
  feature: string;
  patterns: RegExp[];
  args: (m: RegExpMatchArray, original: string) => unknown;
};

/** Folds one code point the way foldVi does (the whole string is folded the same way, code point by code point). */
function foldChar(c: string): string {
  return c.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d");
}

/**
 * Cuts the part of the original text that a regex group matched on its folded form. `m` must come from a
 * pattern with the `d` flag (RuleIntentResolver adds it). Returns the NFC-normalized original slice, trimmed.
 */
export function cutOriginal(m: RegExpMatchArray, original: string, group = 1): string {
  const span = (m as RegExpMatchArray & { indices?: ([number, number] | undefined)[] }).indices?.[group];
  if (!span) return "";
  const text = normalizeVi(original);
  // offsets[i] = index in `text` where the i-th folded char starts
  const offsets: number[] = [];
  let pos = 0;
  for (const ch of text) {
    for (let k = 0; k < foldChar(ch).length; k++) offsets.push(pos);
    pos += ch.length;
  }
  offsets.push(text.length);
  return text.slice(offsets[span[0]] ?? text.length, offsets[span[1]] ?? text.length).trim();
}

export class RuleIntentResolver implements IntentResolver {
  private readonly rules: { intent: RuleIntent; patterns: RegExp[] }[];

  constructor(intents: RuleIntent[] = []) {
    this.rules = [];
    this.add(intents);
  }

  /** Adds rules after construction (the plugin host registers each feature's intents). */
  add(intents: RuleIntent[]): void {
    for (const intent of intents) {
      this.rules.push({
        intent,
        // g and y make exec() stateful; d gives the group offsets cutOriginal needs.
        patterns: intent.patterns.map((p) => new RegExp(p.source, p.flags.replace(/[gyd]/g, "") + "d")),
      });
    }
  }

  /** Removes rules added with `add` (matched by identity). */
  remove(intents: RuleIntent[]): void {
    for (let k = this.rules.length - 1; k >= 0; k--) if (intents.includes(this.rules[k]!.intent)) this.rules.splice(k, 1);
  }

  resolve(input: { text: string; allowed: ActionSummary[] }): Promise<Intent | null> {
    return Promise.resolve(this.match(input));
  }

  private match(input: { text: string; allowed: ActionSummary[] }): Intent | null {
    const folded = foldVi(input.text);
    for (const { intent, patterns } of this.rules) {
      if (!input.allowed.some((a) => a.id === intent.action)) continue;
      for (const p of patterns) {
        const m = p.exec(folded);
        if (m) return { action: intent.action, args: intent.args(m, input.text), confidence: 1, source: "rule" };
      }
    }
    return null;
  }
}

export const INTENT_MIN_CONFIDENCE = 0.7;

/** Asks each resolver in turn; the first answer with confidence of at least 0.7 wins. */
export function chainResolvers(...resolvers: IntentResolver[]): IntentResolver {
  return {
    async resolve(input) {
      for (const r of resolvers) {
        const intent = await r.resolve(input);
        if (intent && intent.confidence >= INTENT_MIN_CONFIDENCE) return intent;
      }
      return null;
    },
  };
}
