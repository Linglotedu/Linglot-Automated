import { z } from "zod";
import type { IntentInfo } from "../commands/intent.js";
import type { ActionInfo, ActionSummary } from "../commands/types.js";
import type { Verdict } from "../commands/access.js";
import type { Db } from "../db/database.js";
import type { Bi } from "../i18n/lang.js";
import { currentCorrelationId } from "../log/correlation.js";
import type { Clock } from "../time/clock.js";
import { foldVi } from "../time/normalize-vi.js";

/** An action this person may use here, as a tool of the conversation. `where`: what the access table says about it here. */
export type Tool = { info: ActionInfo; summary: ActionSummary; intent?: IntentInfo; where: Extract<Verdict, "run" | "private" | "redirect"> };

/** Arguments the model never fills: a fresh idempotency nonce comes from the action's own schema default. */
export const NEVER_FROM_AI = new Set(["nonce"]);

/** The JSON schema of an action's arguments as the model reads it, without the nonce. */
export function argsSchemaFor(schema: z.ZodType): Record<string, unknown> {
  let json: Record<string, unknown>;
  try {
    json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  } catch {
    return { type: "object" };
  }
  delete json.$schema;
  delete json.additionalProperties;
  const props = json.properties as Record<string, unknown> | undefined;
  if (props) for (const k of NEVER_FROM_AI) delete props[k];
  if (Array.isArray(json.required)) json.required = (json.required as string[]).filter((k) => !NEVER_FROM_AI.has(k));
  return json;
}

/** Runs without a read-back: it only reads (looking something up never needs a yes), only records a family's notice and tells the staff, or is his own bookkeeping. */
export const runsAtOnce = (t: Tool): boolean => t.info.asksFirst !== true && (t.info.readOnly === true || ((t.info.family === "notice" || t.info.bookkeeping === true) && t.info.noConfirm === true));

/** A person says yes before it runs: it changes something, or it has a question of its own. */
export const asksBack = (t: Tool): boolean => !runsAtOnce(t) || t.info.readBack !== undefined;

/** The text with surrounding spaces and quotes removed ("“Mai nghỉ”" → "Mai nghỉ"). */
export function unquote(s: string): string {
  return s.normalize("NFC").trim().replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/gu, "").trim();
}

/** True when `value` appears in `text` exactly as typed (letters, accents and case), and is not empty. */
export function isVerbatim(value: string, text: string): boolean {
  const v = unquote(value);
  return v !== "" && text.normalize("NFC").includes(v);
}

/** What a description opens with: the request it answers, before the first colon or full stop. */
const opening = (s: string): string => /^.*?(?=[:.;(](?:\s|$)|$)/su.exec(s)?.[0].trim() ?? s;

/** The plain read-back of a command: its exact form, else its example, else its label with the values. */
export function commandOf(t: Tool, args: Record<string, unknown>): Bi {
  const says = t.info.description;
  const label = t.intent?.label ?? (says ? { vi: opening(says.vi), en: opening(says.en) } : { vi: t.info.id, en: t.info.id });
  const exact = t.intent?.command?.(args);
  if (exact) return exact;
  const values = Object.entries(args).filter(([k, v]) => !NEVER_FROM_AI.has(k) && v !== undefined);
  if (values.length === 0) return t.intent?.example ?? label;
  const list = values.map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
  return { vi: `${label.vi} (${list})`, en: `${label.en} (${list})` };
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** True when `value` stands in `folded` as whole words: "b1.1" is not in "b1.11", nor "an" in "lan". */
function standsIn(value: string, folded: string): boolean {
  const v = foldVi(value);
  return v !== "" && new RegExp(`(?<![\\p{L}\\p{N}]|\\p{N}\\.)${escape(v)}(?![\\p{L}\\p{N}]|\\.\\p{N})`, "u").test(folded);
}

/**
 * Whether his own sentence already shows the exact words other people will read, and where they go. Else the exact command stands under
 * it. A command that sends nobody anything is clear enough in his own words.
 */
export function showsAll(sentence: string, t: Tool, args: Record<string, unknown>): boolean {
  const verbatim = (t.info.verbatim ?? []).filter((k) => typeof args[k] === "string");
  if (verbatim.length === 0) return true;
  let rest = sentence.normalize("NFC");
  for (const k of verbatim) {
    if (!rest.includes(args[k] as string)) return false;
    // The words to be sent may name classes of their own: they say nothing about where they go.
    rest = rest.replace(args[k] as string, " ");
  }
  const folded = foldVi(rest);
  return Object.entries(args).every(([k, v]) => NEVER_FROM_AI.has(k) || verbatim.includes(k) || v === undefined || v === null || (typeof v === "string" ? v.split(/\s*[,;]\s*|\s+và\s+/u).filter((x) => x !== "") : [JSON.stringify(v)]).every((x) => standsIn(x, folded)));
}

// --- the log ---------------------------------------------------------------------------------------------------------------

/** What happened in a turn, in order: names, endings and milliseconds, never what was said, given or found. */
export type TurnStep =
  /** The model was asked. `as`: why no answer came. */
  | { ai: number; as?: string }
  /** A tool he called: the names of what he gave it, how it ended, how long it ran. */
  | { tool: string; given?: string[]; as: string; ms?: number }
  /** His answer went back to him or was put aside, and why. */
  | { back: string };

export type IntentLogRow = { kind: string; action?: string; outcome: string; msgId?: string; ms: number; steps: readonly TurnStep[] };

/** One row per conversation turn in `intent_log`; how to read it back: docs/server.md. */
export class IntentLog {
  constructor(
    private readonly db: Db,
    private readonly clock: Pick<Clock, "now">,
    private readonly version: string,
  ) {}

  record(r: IntentLogRow): void {
    this.db
      .prepare("INSERT INTO intent_log (at, correlation_id, kind, action, outcome, msg_id, version, ms, steps_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(this.clock.now().toISOString(), currentCorrelationId() ?? null, r.kind, r.action ?? null, r.outcome, r.msgId ?? null, this.version, r.ms, JSON.stringify(r.steps));
  }
}
