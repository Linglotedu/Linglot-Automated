import type { Bi } from "../i18n/lang.js";

/**
 * An action's name in people's words: what it is called, a short example, and how a request is spelled out when Vinh asks for
 * the person's yes. Nothing here matches what people type: the model reads every message and picks the tool itself.
 */
export type RuleIntent = {
  action: string;
  feature: string;
  label?: Bi;
  example?: Bi;
  /** The request for these args, in both languages ("gửi các nhóm B1.7: Mai nghỉ"), shown when it is read back. */
  command?: (args: Record<string, unknown>) => Bi;
};

/** What is known of an action's name: the first entry with a label wins. */
export type IntentInfo = { label: Bi; example: Bi; command?: (args: Record<string, unknown>) => Bi };

/** The names of the loaded features' actions. */
export class ActionNames {
  private readonly names: RuleIntent[] = [];

  add(intents: RuleIntent[]): void {
    this.names.push(...intents);
  }

  /** Removes entries added with `add` (matched by identity). */
  remove(intents: RuleIntent[]): void {
    for (let k = this.names.length - 1; k >= 0; k--) if (intents.includes(this.names[k] as RuleIntent)) this.names.splice(k, 1);
  }

  info(action: string): IntentInfo | undefined {
    const hit = this.names.find((r) => r.action === action && r.label !== undefined);
    if (!hit?.label) return undefined;
    return { label: hit.label, example: hit.example ?? hit.label, ...(hit.command ? { command: hit.command } : {}) };
  }
}
