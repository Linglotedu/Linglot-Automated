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

/** Runs without a read-back: it only reads, only records a family's notice and tells the staff, or is his own bookkeeping. */
export const runsAtOnce = (t: Tool): boolean => (t.info.readOnly === true || t.info.family === "notice" || t.info.bookkeeping === true) && t.info.noConfirm === true;

/** The arguments in short ("classId (bắt buộc), week: this|last"): the long schema costs tokens on every call, and the action's own schema checks them anyway. */
export function argsLine(schema: z.ZodType): string {
  const json = argsSchemaFor(schema);
  const props = Object.entries((json.properties ?? {}) as Record<string, { type?: string; enum?: unknown[]; items?: { type?: string; enum?: unknown[] } }>);
  const required = new Set((json.required ?? []) as string[]);
  const kind = (p: { type?: string; enum?: unknown[] }): string => (p.enum ? p.enum.join("|") : p.type === undefined || p.type === "string" ? "" : p.type);
  return props.map(([k, p]) => {
    const what = p.type === "array" ? `list ${p.items ? kind(p.items) : ""}`.trim() : kind(p);
    return `${k}${what ? `: ${what}` : ""}${required.has(k) ? " (bắt buộc)" : ""}`;
  }).join(", ");
}

/** One line per tool: what it does, its arguments, and whether it waits for the person's yes. */
export function toolLines(tools: readonly Tool[]): string {
  return tools.map((t) => {
    const args = argsLine(t.info.args);
    const example = t.info.examples?.[0]?.vi ?? t.intent?.example.vi;
    return [
      `- ${t.info.id}: ${t.info.description?.vi ?? t.intent?.label.vi ?? t.info.id}`,
      ...(example ? [`ví dụ “${example}”`] : []),
      args === "" ? "args {}" : `args ${args}`,
      ...(runsAtOnce(t) ? [] : ["(CÓ THAY ĐỔI: phải hỏi lại trước)"]),
    ].join(" | ");
  }).join("\n");
}

/** The text with surrounding spaces and quotes removed ("“Mai nghỉ”" → "Mai nghỉ"). */
export function unquote(s: string): string {
  return s.normalize("NFC").trim().replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/gu, "").trim();
}

/** True when `value` appears in `text` exactly as typed (letters, accents and case), and is not empty. */
export function isVerbatim(value: string, text: string): boolean {
  const v = unquote(value);
  return v !== "" && text.normalize("NFC").includes(v);
}

/** Words for "every main group" and "the test group": the model may write either language for either. */
const GROUP_WORDS: { token: RegExp; cues: RegExp }[] = [
  { token: /^(tat ca (cac )?nhom chinh|all (the )?main groups?)$/u, cues: /\b(tat ca|het|all|every)\b/u },
  { token: /^((nhom )?thu nghiem|(the )?test( group)?)$/u, cues: /\b(thu nghiem|test)\b/u },
];

/**
 * True when every name in `value` (classes or groups, separated by commas, "và", "với", "and") was written in `text`:
 * compared folded ("B1.7" and "b1.7" are the same), without a leading "lớp", "class", "nhóm" or "group".
 */
export function isGrounded(value: string, text: string): boolean {
  const msg = ` ${foldVi(text).replace(/[^\p{L}\p{N}.]+/gu, " ").replace(/\.(?= |$)/gu, " ").replace(/\s+/gu, " ")} `;
  const tokens = foldVi(value).split(/\s*(?:,|;|\bva\b|\bvoi\b|\band\b)\s*/u).map((t) => t.trim()).filter((t) => t !== "");
  if (tokens.length === 0) return false;
  return tokens.every((raw) => {
    const group = GROUP_WORDS.find((g) => g.token.test(raw));
    if (group) return group.cues.test(msg);
    const t = raw.replace(/^(cac |the )?(lop|class|nhom|groups?)\s+/u, "").replace(/[.\s]+$/u, "");
    // A code said with a gap ("ie 8", "b1 .9") is the same code.
    return t !== "" && (msg.includes(` ${t} `) || (/^[a-z]{1,3}\d/u.test(t) && new RegExp(`(?<![\\p{L}\\p{N}.])${escape(t).replace(/([a-z])(\d)/u, "$1 ?$2")}(?![\\p{L}\\p{N}])`, "u").test(msg)));
  });
}

/** The plain read-back of a command: its exact form, else its example, else its label with the values. */
export function commandOf(t: Tool, args: Record<string, unknown>): Bi {
  const label = t.intent?.label ?? t.info.description ?? { vi: t.info.id, en: t.info.id };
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

/** Wide targets: the sentence must say the phrase itself, never only "hết" or "all". */
const WIDE = [
  { value: /^(?:tat ca (?:cac )?nhom chinh|all (?:the )?main groups?)$/u, said: /\b(?:tat ca (?:cac )?nhom chinh|all (?:the )?main groups)\b/u },
  { value: /^(?:(?:nhom )?thu nghiem|(?:the )?test(?: group)?)$/u, said: /\b(?:nhom thu nghiem|test group)\b/u },
];

/** Every class or group named in `value` stands in the sentence. */
function targetsIn(value: string, folded: string): boolean {
  const names = foldVi(value).split(/\s*(?:,|;|\bva\b|\bvoi\b|\band\b)\s*/u).map((t) => t.trim()).filter((t) => t !== "");
  return names.length > 0 && names.every((n) => {
    const wide = WIDE.find((w) => w.value.test(n));
    return wide ? wide.said.test(folded) : standsIn(n.replace(/^(?:cac |the )?(?:lop|class|nhom|groups?)\s+/u, ""), folded);
  });
}

/** The day of an ISO date is in the sentence: with its year when one is given, else as the nearest such day to now. */
function dayIn(iso: RegExpExecArray, sentence: string, now: Date): boolean {
  const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  return [...sentence.matchAll(/(?<!\d)(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?!\d)/gu)].some((x) => {
    if (Number(x[1]) !== d || Number(x[2]) !== m) return false;
    if (x[3] !== undefined) return Number(x[3]) % 100 === y % 100 && (x[3].length === 2 || Number(x[3]) === y);
    const far = (year: number): number => Math.abs(Date.UTC(year, m - 1, d) - now.getTime());
    const near = [now.getUTCFullYear() - 1, now.getUTCFullYear(), now.getUTCFullYear() + 1].sort((a, b) => far(a) - far(b))[0];
    return near === y;
  });
}

/**
 * Whether his own sentence reads back exactly this command. "ok": it asks, holds every word to be sent as it will be
 * sent, names every target as whole words and states every other value. "add": it asks, but something could not be found
 * in it, so the exact command must stand in plain words after it. "drop": it does not ask (it claims the thing done), or
 * it quotes other words than the ones to be sent: the plain read-back is used alone.
 */
export function readBackFit(sentence: string, t: Tool, args: Record<string, unknown>, now: Date): { fit: "ok" | "add" | "drop"; why?: string } {
  if (!sentence.includes("?")) return { fit: "drop", why: "does not ask" };
  const said = sentence.normalize("NFC");
  const verbatim = new Set(t.info.verbatim ?? []);
  const quotes = [...said.matchAll(/[“"«]([^“”"«»]+)[”"»]/gu)].map((m) => m[1]!.trim());
  let checked = 0;
  let rest = said;
  for (const k of verbatim) {
    const v = args[k];
    if (typeof v !== "string") continue;
    checked++;
    if (!said.includes(v)) return quotes.length > 0 ? { fit: "drop", why: `${k} quoted in other words` } : { fit: "add", why: `${k} not word for word` };
    // The words to be sent may name classes of their own: they say nothing about where they go.
    rest = rest.replace(v, " ");
  }
  const folded = foldVi(rest);
  for (const [k, v] of Object.entries(args)) {
    if (NEVER_FROM_AI.has(k) || verbatim.has(k) || v === undefined || v === null) continue;
    checked++;
    if (typeof v === "number" && new RegExp(`(?<![\\d.,])${v}(?![\\d]|[.,]\\d)`, "u").test(rest)) continue;
    if (typeof v === "string") {
      const day = /^(\d{4})-(\d{2})-(\d{2})/u.exec(v);
      if (day ? dayIn(day, rest, now) : targetsIn(v, folded) || standsIn(v, folded)) continue;
    }
    return { fit: "add", why: `${k} not named` };
  }
  if (checked > 0) return { fit: "ok" };
  // A command without values ("dừng gửi"): the sentence must at least use one of its own words.
  const words = foldVi([t.intent?.label.vi, t.intent?.label.en, ...(t.intent?.triggers ?? [])].join(" ")).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
  return words.some((w) => standsIn(w, folded)) ? { fit: "ok" } : { fit: "add", why: "does not name the command" };
}

// --- the log ---------------------------------------------------------------------------------------------------------------

export type IntentLogRow = { kind: string; action?: string; outcome: string };

/** One row per conversation turn in `intent_log` (the tool used and how it ended; never the message text). */
export class IntentLog {
  constructor(
    private readonly db: Db,
    private readonly clock: Pick<Clock, "now">,
  ) {}

  record(r: IntentLogRow): void {
    this.db
      .prepare("INSERT INTO intent_log (at, correlation_id, kind, action, confidence, outcome) VALUES (?, ?, ?, ?, NULL, ?)")
      .run(this.clock.now().toISOString(), currentCorrelationId() ?? null, r.kind, r.action ?? null, r.outcome);
  }
}
