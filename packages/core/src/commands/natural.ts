import { z } from "zod";
import type { AiClient } from "../ai/types.js";
import type { Db } from "../db/database.js";
import type { Bi } from "../i18n/lang.js";
import { currentCorrelationId } from "../log/correlation.js";
import type { Logger } from "../log/logger.js";
import type { Clock } from "../time/clock.js";
import { foldVi } from "../time/normalize-vi.js";
import { vnParts } from "../time/vn-time.js";
import type { IntentInfo } from "./intent.js";
import type { ActionInfo, ActionSummary } from "./types.js";

/**
 * Natural-language commands (design §6.3 step 6). The rules run first; a message addressed to the bot that no rule
 * matched confidently comes here. The fast AI tier picks one of the actions this person may use, and this code, not the
 * model, decides what happens next:
 *
 * - a read-only `noConfirm` action runs at once from `run` confidence (0.85), and from `ask` (0.6) the bot asks
 *   "Did you mean…?" first;
 * - any other action (a send, a cancel, a stop, a setting) never runs on its own: the bot reads back the exact command
 *   and runs it only after the same person's 'đúng', through the command bus (approvals, trial mode and permissions
 *   apply as for a typed command);
 * - a person's own words (`verbatim` args, a message to send) must be cut out of the message exactly as typed, or the
 *   person is shown the command to type;
 * - anything unsure, invalid or failed falls back to the rules' own reply. The AI never sees names, Zalo ids or other
 *   messages: only this message, the person's role, the thread kind, the time and the allowed actions.
 */

/** Setting scope `commands`, the natural-language part. */
export type NaturalSettings = { enabled: boolean; run: number; ask: number; timeoutMs: number };
export const NATURAL_DEFAULTS: NaturalSettings = { enabled: true, run: 0.85, ask: 0.6, timeoutMs: 10_000 };

/** The prompt file (`packages/ai/prompts/intent.v<N>.md`) and the feature name the AI ledger records. */
export const INTENT_PROMPT = "intent";
export const INTENT_FEATURE = "core-commands";

export type NaturalInput = {
  text: string;
  /** The person's role names ("bql", "staff"), never a name or id. */
  roles: string[];
  threadKind: string;
  allowed: ActionSummary[];
  /**
   * How the message reached Linglot, which decides what may be answered:
   * - `direct` (default): a tag (@Linglot), a reply to one of its messages, or a direct message: every outcome.
   * - `named`: it contains the persona's or the account's name ("Vinh", "Linglot") in a management thread. The model
   *   judges whether it is aimed at that person (`addressed`); when not ("Vinh hôm nay mưa", the city), `none`.
   * - `strict`: the same in a class or family group: only an addressed, sure command (`run` confidence) or a clarify.
   * - `quiet`: untagged talk in the control or test group: only an addressed, sure read-only command; anything that
   *   changes something, or anything less sure, is `none`, so ordinary staff chat gets no reply.
   * - `family`: an untagged message from a parent, student or unknown member in a family's private or 1-1 group. Such a
   *   question is for the centre even untagged; the model judges whether it is (`addressed`), and only a sure command
   *   (`run` confidence, a family tool) or "is this automated?" passes. Talk between family members is `none`.
   */
  mode?: AddressMode;
  /** The persona's name (who the account speaks as), so the model can tell "Vinh" the person from the city. */
  persona?: string;
  /** True when the message starts with that name or the account's ("Vinh ơi …"): a hint for the model, not a gate. */
  startsWithName?: boolean;
  /** How to sound to this reader (`toneFor` in i18n/tone.ts), for any text the model writes. */
  tone?: string;
  /**
   * The one class a GV or TA works in, when they work in exactly one and write outside a class's groups (`ownClassOf` in
   * access.ts): a request that names no class ("Lớp mình tuần này thế nào?", "Phụ huynh nào đang chờ trả lời?") is about it.
   */
  ownClass?: string;
  /**
   * Casual conversation is possible here (setting `chat.enabled` and a thread the account speaks in): the model may answer
   * `chat`, and an empty action list does not stop the call. Without it a `chat` answer counts as `none`.
   */
  chat?: boolean;
};

export type AddressMode = "direct" | "named" | "strict" | "quiet" | "family";

export type NaturalOutcome =
  /** Read-only, sure: run it now. */
  | { kind: "run"; action: string; args: unknown; confidence: number }
  /** Read-only, unsure: "Ý cô là “label”? Trả lời 'đúng'." */
  | { kind: "ask"; action: string; args: unknown; confidence: number; label: Bi; example: Bi }
  /** Changes something: read back `command`, run only after the same person's 'đúng'. */
  | { kind: "confirm"; action: string; args: unknown; confidence: number; label: Bi; command: Bi }
  /** The person's own words could not be cut out exactly: show the command to type. */
  | { kind: "type"; action: string; confidence: number; label: Bi; example: Bi }
  /** Unsure which command: the closest commands with examples. */
  | { kind: "clarify" }
  /** A sincere question whether this is automated ("em là bot à?"): the account stays silent and a person answers. */
  | { kind: "human" }
  /**
   * Conversation aimed at the account's person (a greeting, thanks, small talk about himself). `facts`: it asks for
   * information or a decision no command gives (a schedule, a fee, a grade, homework, a date, an exception): the account
   * answers only "I'll check and get back to you" and a person is alerted; never a made-up answer.
   */
  | { kind: "chat"; facts: boolean; confidence: number }
  /**
   * Not a command (chat, out of scope, not aimed at the account, invalid answer). `addressed` when the model judged a
   * message that only named the account to be aimed at it (it then gets the same reply as a tagged one).
   */
  | { kind: "none"; addressed?: boolean };

/** What the model must answer. Anything else is not understood. */
export const intentReplySchema = z.object({
  kind: z.enum(["action", "clarify", "none", "human", "chat"]),
  /** Is the message aimed at the account's person (Vinh) at all, or only mentioning the name (the city, another Vinh)? */
  addressed: z.boolean().nullish(),
  /** For `chat`: the message asks for information or a decision the account does not have (schedule, fee, grade, date, an exception). */
  facts: z.boolean().nullish(),
  action: z.string().nullish(),
  args: z.record(z.string(), z.unknown()).nullish(),
  confidence: z.number().min(0).max(1),
  reason: z.string().max(1000).nullish(),
});
export type IntentReply = z.infer<typeof intentReplySchema>;

export type IntentLogRow = { kind: string; action?: string; confidence?: number; outcome: string };

/** One row per AI resolution in `intent_log` (action, confidence, outcome; never the message text). */
export class IntentLog {
  constructor(
    private readonly db: Db,
    private readonly clock: Pick<Clock, "now">,
  ) {}

  record(r: IntentLogRow): void {
    this.db
      .prepare("INSERT INTO intent_log (at, correlation_id, kind, action, confidence, outcome) VALUES (?, ?, ?, ?, ?, ?)")
      .run(this.clock.now().toISOString(), currentCorrelationId() ?? null, r.kind, r.action ?? null, r.confidence ?? null, r.outcome);
  }
}

export type NaturalDeps = {
  ai: AiClient;
  /** CommandBus.info. */
  action: (id: string) => ActionInfo | undefined;
  /** RuleIntentResolver.info (label, example, command form). */
  intent: (id: string) => IntentInfo | undefined;
  settings: () => NaturalSettings;
  clock: Pick<Clock, "now" | "setTimer">;
  log: Pick<Logger, "info" | "warn">;
  record?: (r: IntentLogRow) => void;
};

const ADDRESSING: Record<AddressMode, string> = {
  direct: "tagged, a reply to the account, or a direct message (it is for the account)",
  named: "not tagged; it contains the name, which may or may not be aimed at the person",
  strict: "not tagged, in a class or family group; it contains the name, which may or may not be aimed at the person",
  quiet: "untagged talk in the management's control group (usually people talking to each other)",
  family: "not tagged, in a family's private or 1-1 group, from a parent, student or other family member: a question for the centre even without the name, unless family members are talking to each other",
};

/**
 * What a message that did not come straight to the account may get: nothing unless the model judged it aimed at the
 * account's person; then everything (named), or only a sure command or a clarify (strict), or only a sure command
 * (quiet), or only a sure command that runs without a read-back (family: nothing else is ever said there). A sincere
 * "is this automated?" passes whenever the message was aimed at the account.
 */
export function gate(outcome: NaturalOutcome, reply: Pick<IntentReply, "addressed">, mode: AddressMode, run: number): NaturalOutcome {
  if (mode === "direct") return outcome;
  if (reply.addressed !== true) return { kind: "none" };
  if (outcome.kind === "none") return mode === "named" ? { kind: "none", addressed: true } : outcome;
  if (outcome.kind === "human" || mode === "named") return outcome;
  // An untagged family message is never chatted with: family members talk to each other and to their teacher there.
  if (mode === "family") return outcome.kind === "run" && outcome.confidence >= run ? outcome : { kind: "none" };
  // Conversation in untagged control-room talk only when the model is sure it is aimed at the person.
  if (outcome.kind === "chat") return mode === "strict" || outcome.confidence >= run ? outcome : { kind: "none" };
  // Untagged control-room talk may only get a read-only answer: a side effect said to a colleague ("hủy hết đi em") is
  // never read back for a 'đúng' that may be meant for someone else. The person tags or names Vinh for that.
  const sure = (outcome.kind === "run" || (outcome.kind === "confirm" && mode === "strict")) && outcome.confidence >= run;
  if (sure || (mode === "strict" && outcome.kind === "clarify")) return outcome;
  return { kind: "none" };
}

/** Arguments the model never fills: a fresh idempotency nonce comes from the action's own schema default. */
const NEVER_FROM_AI = new Set(["nonce"]);

/** The model did not answer within `commands.naturalTimeoutMs`. */
class IntentTimeoutError extends Error {
  constructor(ms: number) {
    super(`no answer within ${ms} ms`);
    this.name = "IntentTimeoutError";
  }
}

/** The JSON schema of an action's arguments as the model reads it, without the nonce. */
export function argsSchemaFor(schema: z.ZodType): Record<string, unknown> {
  let json: Record<string, unknown>;
  try {
    json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  } catch {
    return { type: "object" };
  }
  delete json.$schema;
  const props = json.properties as Record<string, unknown> | undefined;
  if (props) for (const k of NEVER_FROM_AI) delete props[k];
  if (Array.isArray(json.required)) json.required = (json.required as string[]).filter((k) => !NEVER_FROM_AI.has(k));
  return json;
}

/** The text with surrounding spaces and quotes removed ("“Mai nghỉ”" → "Mai nghỉ"). */
function unquote(s: string): string {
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
 * True when every name in `value` (classes or groups, separated by commas, "và", "với", "and") was written in the
 * message: compared folded ("B1.7" and "b1.7" are the same), without a leading "lớp", "class", "nhóm" or "group".
 * A hallucinated class is not grounded.
 */
export function isGrounded(value: string, text: string): boolean {
  const msg = ` ${foldVi(text).replace(/[^\p{L}\p{N}.]+/gu, " ")} `;
  const tokens = foldVi(value).split(/\s*(?:,|;|\bva\b|\bvoi\b|\band\b)\s*/u).map((t) => t.trim()).filter((t) => t !== "");
  if (tokens.length === 0) return false;
  return tokens.every((raw) => {
    const group = GROUP_WORDS.find((g) => g.token.test(raw));
    if (group) return group.cues.test(msg);
    const t = raw.replace(/^(cac |the )?(lop|class|nhom|groups?)\s+/u, "").replace(/[.\s]+$/u, "");
    return t !== "" && msg.includes(` ${t} `);
  });
}

/** The command form of `args` when the intent has no `command`: the example for a command without values, else the label with them. */
function fallbackCommand(label: Bi, example: Bi | undefined, args: Record<string, unknown>): Bi {
  const values = Object.entries(args).filter(([k, v]) => !NEVER_FROM_AI.has(k) && v !== undefined);
  if (values.length === 0) return example ?? label;
  const list = values.map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
  return { vi: `${label.vi} (${list})`, en: `${label.en} (${list})` };
}

/** The current Vietnam time as the model reads it, e.g. "2026-12-21 08:30 (Monday)". */
function vnNow(d: Date): string {
  const p = vnParts(d);
  const days = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.hh)}:${pad(p.mm)} (${days[p.weekday]}, Vietnam time)`;
}

export class NaturalResolver {
  constructor(private readonly d: NaturalDeps) {}

  /** The actions the model may choose from: visible, known to the bus, in the allowed list. */
  private catalogue(allowed: ActionSummary[]): { info: ActionInfo; summary: ActionSummary; label: Bi; example?: Bi; intent?: IntentInfo }[] {
    const out = [];
    for (const summary of allowed) {
      if (summary.hidden) continue;
      const info = this.d.action(summary.id);
      if (!info) continue;
      const intent = this.d.intent(summary.id);
      const label = intent?.label ?? info.description ?? { vi: summary.id, en: summary.id };
      out.push({ info, summary, label, ...(intent ? { example: intent.example, intent } : {}) });
    }
    return out;
  }

  /** The context the model gets besides the message: the time, the role, the thread kind and the allowed actions. */
  static context(input: Pick<NaturalInput, "roles" | "threadKind" | "mode" | "persona" | "startsWithName" | "tone" | "ownClass" | "chat">, now: Date, actions: { info: ActionInfo; label: Bi; example?: Bi }[]): string {
    const list = actions.map((a) => {
      const desc = a.info.description ?? a.label;
      return {
        id: a.info.id,
        description: desc.en === desc.vi ? desc.en : `${desc.en} / ${desc.vi}`,
        args: argsSchemaFor(a.info.args),
        ...(a.info.verbatim?.length ? { verbatim: a.info.verbatim } : {}),
        ...(a.example ? { examples: a.example.vi === a.example.en ? [a.example.vi] : [a.example.vi, a.example.en] } : {}),
        changesSomething: !a.info.readOnly,
      };
    });
    return [
      `Now: ${vnNow(now)}`,
      `Account speaks as: ${input.persona ?? "Vinh"} (a staff member of the centre; the Zalo account is named Linglot)`,
      `Requester role: ${input.roles.length > 0 ? input.roles.join(", ") : "none"}`,
      ...(input.ownClass !== undefined ? [`Requester's class: ${input.ownClass} (their only class; a request that names no class is about it)`] : []),
      `Thread: ${input.threadKind}`,
      `Addressing: ${ADDRESSING[input.mode ?? "direct"]}${input.startsWithName ? "; the message starts with the name" : ""}`,
      ...(input.tone ? [`Tone: ${input.tone}`] : []),
      `Conversation (kind "chat") possible here: ${input.chat === true ? "yes" : "no (answer none for conversation)"}`,
      `Actions (choose only from these): ${JSON.stringify(list)}`,
    ].join("\n");
  }

  /** null when the AI is off, not needed or failed: the caller keeps the rules' behaviour. */
  async resolve(input: NaturalInput): Promise<NaturalOutcome | null> {
    const s = this.d.settings();
    if (!s.enabled) return null;
    const actions = this.catalogue(input.allowed);
    if ((actions.length === 0 && input.chat !== true) || input.text.trim() === "") return null;

    let reply: IntentReply;
    try {
      reply = await this.ask(input, actions, s.timeoutMs);
    } catch (err) {
      const name = err instanceof Error ? err.name : "Error";
      // A missing key or a spent budget is an expected state, not a fault: no alert, one log line.
      const expected = name === "AiUnavailableError" || name === "AiBudgetError";
      (expected ? this.d.log.info : this.d.log.warn).call(this.d.log, { err: name }, "natural-language command: AI not used, rules only");
      this.d.record?.({ kind: "failed", outcome: name });
      return null;
    }

    const decided = this.decide(input.text, reply, actions, s, input.ownClass);
    const outcome = gate(decided.kind === "chat" && input.chat !== true ? { kind: "none" } : decided, reply, input.mode ?? "direct", s.run);
    const action = "action" in outcome ? outcome.action : (reply.action ?? undefined);
    // A conversation that asks for facts is recorded apart: it is answered "I'll check" and handed to a person.
    const result = outcome.kind === "chat" && outcome.facts ? "chat-check" : outcome.kind;
    this.d.record?.({ kind: reply.kind, ...(action ? { action } : {}), confidence: reply.confidence, outcome: result });
    this.d.log.info({ kind: reply.kind, action, confidence: reply.confidence, outcome: result }, "natural-language command resolved");
    return outcome;
  }

  private async ask(input: NaturalInput, actions: { info: ActionInfo; label: Bi; example?: Bi }[], timeoutMs: number): Promise<IntentReply> {
    const system = NaturalResolver.context(input, this.d.clock.now(), actions);
    let cancel: (() => void) | undefined;
    const timeout = new Promise<never>((_, reject) => {
      cancel = this.d.clock.setTimer(new Date(this.d.clock.now().getTime() + timeoutMs), () => reject(new IntentTimeoutError(timeoutMs)));
    });
    const call = this.d.ai.extract(intentReplySchema, { text: input.text, system }, { tier: "fast", feature: INTENT_FEATURE, prompt: INTENT_PROMPT });
    call.catch(() => undefined); // a late failure after the timeout is not unhandled
    try {
      return await Promise.race([call, timeout]);
    } finally {
      cancel?.();
    }
  }

  /**
   * What to do with the model's answer. Only an allowed action with arguments its own schema accepts gets past here.
   * With `ownClass` (the requester's only class), an action that takes a `classId` gets that class when the message names
   * none, and that class counts as said.
   */
  decide(text: string, reply: IntentReply, actions: { info: ActionInfo; label: Bi; example?: Bi; intent?: IntentInfo }[], s: Pick<NaturalSettings, "run" | "ask">, ownClass?: string): NaturalOutcome {
    if (reply.kind === "none") return { kind: "none" };
    if (reply.kind === "human") return { kind: "human" };
    if (reply.kind === "chat") return { kind: "chat", facts: reply.facts === true, confidence: reply.confidence };
    if (reply.kind === "clarify" || reply.confidence < s.ask) return { kind: "clarify" };
    const hit = actions.find((a) => a.info.id === reply.action);
    if (!hit) return { kind: "none" };
    const raw: Record<string, unknown> = { ...(reply.args ?? {}) };
    for (const k of NEVER_FROM_AI) delete raw[k];
    const withClass = ownClass !== undefined && (raw.classId === undefined || raw.classId === null) ? hit.info.args.safeParse({ ...raw, classId: ownClass }) : undefined;
    const parsed = withClass?.success === true ? withClass : hit.info.args.safeParse(raw);
    if (!parsed.success || parsed.data === null || typeof parsed.data !== "object") return { kind: "none" };
    const args = parsed.data as Record<string, unknown>;
    const confidence = reply.confidence;

    for (const field of hit.info.verbatim ?? []) {
      const v = args[field];
      if (v === undefined) continue;
      if (typeof v !== "string" || !isVerbatim(v, text)) {
        return { kind: "type", action: hit.info.id, confidence, label: hit.label, example: hit.example ?? hit.label };
      }
      args[field] = unquote(v);
    }

    for (const field of hit.info.grounded ?? []) {
      const v = args[field];
      if (v === undefined || (field === "classId" && ownClass !== undefined && v === ownClass)) continue;
      if (typeof v !== "string" || !isGrounded(v, text)) {
        return { kind: "type", action: hit.info.id, confidence, label: hit.label, example: hit.example ?? hit.label };
      }
    }

    // A family notice (it only records and tells staff, fixed and harmless) runs on a guess like a read-only action.
    const safe = (hit.info.readOnly === true || hit.info.family === "notice") && hit.info.noConfirm === true;
    if (safe) {
      return confidence >= s.run ? { kind: "run", action: hit.info.id, args, confidence } : { kind: "ask", action: hit.info.id, args, confidence, label: hit.label, example: hit.example ?? hit.label };
    }
    const command = hit.intent?.command?.(args) ?? fallbackCommand(hit.label, hit.example, args);
    return { kind: "confirm", action: hit.info.id, args, confidence, label: hit.label, command };
  }
}
