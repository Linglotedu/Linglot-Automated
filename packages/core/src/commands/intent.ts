import type { GroupKind } from "../directory/directory.js";
import { foldVi, normalizeVi } from "../time/normalize-vi.js";
import type { Bi } from "../i18n/lang.js";
import { residueText, similarity } from "./fuzzy.js";
import type { ActionSummary, Requester } from "./types.js";

export type Intent = { action: string; args: unknown; confidence: number; source: "rule" | "ai" };

export interface IntentResolver {
  resolve(input: { text: string; requester: Requester; threadKind: GroupKind | "dm"; allowed: ActionSummary[] }): Promise<Intent | null>;
}

/**
 * Patterns run on foldVi(text); `args` gets the match on the folded text and the original, so values keep their
 * diacritics. The optional fields make the command forgiving (typos, Telex/VNI residue, word order): see `suggest`.
 */
export type RuleIntent = {
  action: string;
  feature: string;
  patterns: RegExp[];
  args: (m: RegExpMatchArray, original: string) => unknown;
  /** The command's name for "Did you mean…?" and the closest-commands reply, in both languages. */
  label?: Bi;
  /** The exact command to type, in both languages (with `<…>` for the person's own values). */
  example?: Bi;
  /** Phrases, in either language, a typed text is compared with when no pattern matches. */
  triggers?: string[];
  /**
   * Only for a read-only command whose action is `noConfirm`: the arguments of a run on a guess. With it a confident
   * guess runs and an unsure one asks "Did you mean…?"; without it a guess only shows the exact command to type, so a
   * command with side effects (a broadcast, a cancel, a setting, an approval) never runs on a guess.
   */
  guess?: () => unknown;
};

/** A command the typed text may have meant (`score` 0 to 1). `runnable` when it may run on a guess, with `args`. */
export type IntentSuggestion = { action: string; label: Bi; example: Bi; score: number; runnable: boolean; args?: unknown };

/** Similarity thresholds (setting scope `commands`): at least `confident` runs a safe guess; at least `suggest` asks. */
export type FuzzyThresholds = { confident: number; suggest: number };
export const FUZZY_DEFAULTS: FuzzyThresholds = { confident: 0.8, suggest: 0.6 };
/** Two different commands this close are a tie: nothing runs, both are offered. */
const TIE = 0.06;
/** A pattern that matches once the typing residue is gone is as good as a confident guess. */
const RESIDUE_SCORE = 0.95;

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

  constructor(
    intents: RuleIntent[] = [],
    private readonly thresholds: () => FuzzyThresholds = () => FUZZY_DEFAULTS,
  ) {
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

  /**
   * A pattern on the folded text, else a confident and unambiguous guess at a command that may run on one (read-only,
   * `noConfirm`, with `guess`). Anything less sure is left to `suggest`.
   */
  private match(input: { text: string; allowed: ActionSummary[] }): Intent | null {
    const folded = foldVi(input.text);
    for (const { intent, patterns } of this.rules) {
      if (!input.allowed.some((a) => a.id === intent.action)) continue;
      for (const p of patterns) {
        const m = p.exec(folded);
        if (m) return { action: intent.action, args: intent.args(m, input.text), confidence: 1, source: "rule" };
      }
    }
    const ranked = this.suggest(input);
    const top = ranked[0];
    if (!top || !top.runnable || top.score < this.thresholds().confident) return null;
    const rival = ranked.find((s) => s.action !== top.action);
    if (rival && top.score - rival.score < TIE) return null;
    return { action: top.action, args: top.args, confidence: top.score, source: "rule" };
  }

  /**
   * The commands `text` may have meant, best first (one per action, only actions the person may attempt, only intents
   * with a `label`). A pattern that matches once the Telex/VNI residue is removed scores 0.95; otherwise the best
   * similarity to a trigger. Nothing here runs anything.
   */
  suggest(input: { text: string; allowed: ActionSummary[] }): IntentSuggestion[] {
    const cleaned = residueText(input.text);
    const best = new Map<string, IntentSuggestion>();
    for (const { intent, patterns } of this.rules) {
      const allowed = input.allowed.find((a) => a.id === intent.action);
      if (!allowed || allowed.hidden || !intent.label) continue;
      let score = 0;
      let m: RegExpMatchArray | null = null;
      for (const p of patterns) {
        m = p.exec(cleaned);
        if (m) break;
      }
      if (m) score = RESIDUE_SCORE;
      for (const t of intent.triggers ?? []) score = Math.max(score, similarity(input.text, t));
      const runnable = intent.guess !== undefined && allowed.noConfirm === true;
      // A read-only command recognised by its pattern keeps the values the pattern reads (a class code); never a body.
      const args = runnable ? (m ? intent.args(m, cleaned) : intent.guess?.()) : undefined;
      const s: IntentSuggestion = { action: intent.action, label: intent.label, example: intent.example ?? intent.label, score, runnable, ...(runnable ? { args } : {}) };
      const prev = best.get(intent.action);
      if (!prev || prev.score < score) best.set(intent.action, s);
    }
    return [...best.values()].sort((a, b) => b.score - a.score);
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
