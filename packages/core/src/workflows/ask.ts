import { randomUUID } from "node:crypto";
import type { Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import type { Directory } from "../directory/directory.js";
import type { IncomingEvent, MessageRef, OutgoingMessage, ThreadKind } from "../channel/channel.js";
import type { AskPort, CommandBus, CommandInput, CommandOutcome } from "../commands/bus.js";
import type { ApproverSpec, Requester, Shown } from "../commands/types.js";
import type { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import type { SchedulePort, PlatformLog } from "../features/feature.js";
import type { EnqueueOptions, EnqueueResult } from "../outbox/outbox.js";
import { foldVi, normalizeVi } from "../time/normalize-vi.js";
import { vnParts } from "../time/vn-time.js";
import type { Bi } from "../i18n/lang.js";
import { PARTICLES, VOCATIVES } from "../i18n/politeness.js";
import { PIPELINE_SETTINGS_DEFAULTS } from "../pipeline/settings.js";

type AskKind = "approval" | "question";
type AskOutcome = "approved" | "answered" | "rejected" | "expired";

export type AskQuestion = {
  /** Who is asked: a group thread, and/or each person's DM. */
  to: { zaloIds?: string[]; threadId?: string; threadIds?: string[] };
  /** Who may answer. Without it: the people in `to` (a thread: anyone writing in it). */
  approver?: ApproverSpec;
  textVi: string;
  /** The question in English; the outbox shows the reader's language. Without it every language gets `textVi`. */
  textEn?: string;
  kind: AskKind;
  deadline?: Date;
  remindAt?: Date[];
  /** Zalo IDs tried in order when the deadline passes without an answer. */
  escalateTo?: string[];
  context?: Record<string, unknown>;
  /** Runs through the command bus when the ask resolves (approved for approvals, answered for questions). */
  onResolved?: { action: string; args: unknown };
  /** Goes out with the question, once: a reminder of it is words alone. */
  shows?: Shown;
};

export type AskResult = { outcome: AskOutcome | "open"; text?: string; by?: string };
export type AskHandle = { id: string; code: string; result(): Promise<AskResult> };

type AskCommands = { run(cmd: CommandInput): Promise<CommandOutcome>; releasePending(askId: string): void } & Partial<
  Pick<CommandBus, "revised" | "revisable" | "reopenPending" | "takeBack">
>;

type AsksDeps = {
  db: Db;
  clock: Pick<Clock, "now">;
  schedule: SchedulePort;
  outbox: { enqueue(m: OutgoingMessage, o: EnqueueOptions): EnqueueResult };
  /** `group` (optional) lets the asks keep approvals and their codes out of family groups. */
  directory: Pick<Directory, "hasRole"> & Partial<Pick<Directory, "group">>;
  events: Pick<EventBus<CoreEvents>, "on" | "emit">;
  /** The command bus, read lazily (the bus itself needs the Asks as its AskPort). */
  commands: () => AskCommands;
  /** Where an approval goes when its approver names no person or thread (the control room). */
  defaultThreadId?: () => string | undefined;
  /** The bot's names (setting `pipeline.names`), dropped around an answer. Default: the pipeline's default names. */
  names?: () => string[];
  /** True while somebody else can tell what an answer in other words means (the conversation): an unclear one is then left to it (`unsettled`). */
  judged?: () => boolean;
  log: Pick<PlatformLog, "info" | "warn" | "error">;
};

type Row = {
  id: string; code: string; kind: AskKind; text_vi: string; text_en: string; to_json: string; approver_json: string | null; extra_json: string;
  remind_json: string; escalate_json: string; escalate_idx: number; context_json: string; on_resolved_json: string | null;
  deadline_at: string | null; window_ms: number; state: AskOutcome | "open"; answer_text: string | null; resolved_by: string | null;
  resolved_thread: string | null; continuation: "pending" | "done" | "failed" | null; notes_json: string; notified: number; created_at: string; resolved_at: string | null;
};

/** What the approver is told once the approved command has run (see `notifyOutcome`). */
type Followup = { text?: Bi; sentTo: string[]; quiet?: true };

/** Told to a person whose answer came after the approval's deadline (in Vietnam time). */
function lateText(ask: Row): Bi {
  const p = vnParts(new Date(ask.deadline_at ?? 0));
  const two = (n: number): string => String(n).padStart(2, "0");
  const when = `${two(p.hh)}:${two(p.mm)} ${two(p.d)}/${two(p.m)}`;
  return {
    vi: `${ask.code} đã hết hạn lúc ${when} nên câu trả lời này không được tính; chưa có gì được gửi hay thay đổi. Nếu vẫn cần làm, hãy nhắn lại yêu cầu để bot xin duyệt mới.`,
    en: `${ask.code} expired at ${when}, so this answer does not count; nothing was sent or changed. If it is still needed, ask again and the bot will open a new approval.`,
  };
}

/** So long after an approval was asked for, a message with no code is still taken as an answer to it. */
const JUST_ASKED_MS = 30 * 60_000;
const REMIND = "core-ask.remind";
const DEADLINE = "core-ask.deadline";
const MIN_WINDOW_MS = 3_600_000;
/** Strict: after the code and punctuation are removed, the whole reply must be one of these. Never fuzzy. */
const APPROVE_WORDS: ReadonlySet<string> = new Set(["ok", "oke", "okay", "yes", "approve", "dong y", "duyet", "chuan", "👍"]);
const REJECT_WORDS: ReadonlySet<string> = new Set(["khong", "no", "reject", "tu choi", "huy", "cancel"]);
/** With its code named, saying to drop the request is a no too ("hủy yêu cầu #A1 đi"). */
const DROP = /^(?:thoi )?(?:huy|bo|cancel|drop)(?: (?:yeu cau|request))?(?: (?:di|nay|do))*$/u;
const isNo = (word: string): boolean => REJECT_WORDS.has(word) || DROP.test(word);
/** Reactions that say yes when the right person puts them on his question. */
const YES_REACTIONS: ReadonlySet<string> = new Set(["👍", "❤", "❤️"]);
export const isYesReaction = (emoji: string | undefined): boolean => emoji !== undefined && YES_REACTIONS.has(emoji);

/** Bare words that answer the only open approval of a group. "ok" and 👍 are ordinary talk there and need a code or a quote. */
const GROUP_WORDS: ReadonlySet<string> = new Set(["dong y", "duyet", "approve", "khong", "tu choi", "reject"]);
/** "sửa: …", after the code and the politeness around it are gone: the words to use instead. */
const REVISE = /^(?:(?:dạ|em|vinh|linglot)[\s,]+)*(?:sửa(?:\s+(?:lại|thành))?|edit)\s*[:：]\s*(\S.*)$/isu;
/** How long after an approval was decided the owner's other answer still changes it. */
const OVERTURN_MS = 24 * 3_600_000;
const UNCLEAR = { vi: "Linglot chưa rõ bạn trả lời yêu cầu nào — vui lòng ghi mã yêu cầu.", en: "Linglot cannot tell which request you are answering — please write its code." };
const QUESTION_HINT = { vi: "(Trả lời bằng cách trích dẫn tin này hoặc ghi mã #E…)", en: "(Reply by quoting this message or writing the code #E…)" };
const CODE_RE = /#([ae])(\d+)\b/giu;
/** The codes named in a text, as they are stored ("#A3"). */
const codesIn = (text: string): string[] => [...text.matchAll(CODE_RE)].map((m) => `#${(m[1] as string).toUpperCase()}${m[2] as string}`);

/** What an approval runs, and for whom. */
function continuationOf(r: Row): { action: string; args: unknown; requester?: Requester; reason?: string } | undefined {
  if (r.on_resolved_json === null) return undefined;
  const c = (JSON.parse(r.context_json) as { continuation?: { requester: Requester; reason: string } }).continuation;
  return { ...(JSON.parse(r.on_resolved_json) as { action: string; args: unknown }), ...(c ?? {}) };
}

/** The question in both languages; an ask stored without English (older rows) shows its Vietnamese text. */
const textOf = (r: Row): Bi => ({ vi: r.text_vi, en: r.text_en === "" ? r.text_vi : r.text_en });

/**
 * Drops what only wraps an answer, at its start and end: the bot's name, an @mention, politeness particles and forms of
 * address ("@Linglot #A1 ok ạ", "dạ #A1 đồng ý cô"). The words are compared with their diacritics, so "à" (a question)
 * and "có" stay. What is left must still be exactly an approval or rejection word.
 */
function stripPoliteness(s: string, names: string[]): string {
  const own = new Set(names.map((n) => foldVi(n)));
  const wrap = (w: string): boolean => {
    const bare = w.replace(/[.,!;:"'()]/gu, "");
    return bare === "" || bare.startsWith("@") || own.has(foldVi(bare)) || PARTICLES.has(bare) || VOCATIVES.has(bare);
  };
  const words = s.normalize("NFC").toLowerCase().split(/\s+/u).filter((w) => w !== "");
  let i = 0;
  let j = words.length;
  while (i < j && wrap(words[i]!)) i++;
  while (j > i && wrap(words[j - 1]!)) j--;
  return words.slice(i, j).join(" ");
}

/** Reduces a reply to the words that decide it: folded, punctuation and skin-tone marks dropped. */
function decisionWord(s: string): string {
  return foldVi(s).replace(/[\u{1F3FB}-\u{1F3FF}️]/gu, "").replace(/[.,!;:?"'()]/gu, "").replace(/\s+/gu, " ").trim();
}

/**
 * Asks people questions and waits for the answer, across restarts. Approvals ("#A3") and questions ("#E4") are
 * sent through the outbox; a reply is recognised by the bot message it quotes, by the code it contains, or by a
 * 👍 or a heart on the message (approvals). Reminders, escalation and expiry run on persisted timers.
 */
export class Asks implements AskPort {
  private readonly inflight = new Set<Promise<void>>();
  private readonly finalizing = new Set<string>();
  /** The message that gave each approval, until what came of it is told: what needs no words gets a 👍 there. */
  private readonly saidIn = new Map<string, MessageRef>();
  private readonly listeners: ((askId: string, r: AskResult, context: Record<string, unknown>) => boolean | Promise<boolean>)[] = [];

  constructor(private readonly d: AsksDeps) {
    d.schedule.registerHandler(REMIND, (p) => this.onRemind(p as { askId: string; i: number }));
    d.schedule.registerHandler(DEADLINE, (p) => this.onDeadline(p as { askId: string; idx: number }));
    d.events.on("send.done", (e) => {
      d.db.prepare("UPDATE ask_targets SET msg_id = ? WHERE outbox_id = ?").run(e.sentRef.msgId, e.outboxId);
    });
  }

  /**
   * Finishes what a restart interrupted: continuations still pending, and resolutions whose listeners were not
   * told yet. Call at start, and again whenever a workflow definition registers.
   */
  resume(): void {
    const rows = this.d.db.prepare("SELECT id FROM asks WHERE state <> 'open' AND (notified = 0 OR continuation = 'pending')").all() as { id: string }[];
    for (const r of rows) this.track(this.finalize(r.id, false));
  }

  /** Resolves when every running continuation has finished (for tests and shutdown). */
  async idle(): Promise<void> {
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  /**
   * `fn` is called after an ask resolves (any outcome). It returns false when it cannot take the news yet (for
   * example its workflow is not registered); the ask then stays un-notified and `resume()` offers it again.
   */
  onResolve(fn: (askId: string, r: AskResult, context: Record<string, unknown>) => boolean | Promise<boolean>): void {
    this.listeners.push(fn);
  }

  ask(q: AskQuestion): AskHandle {
    const now = this.d.clock.now();
    const id = randomUUID();
    const prefix = q.kind === "approval" ? "A" : "E";
    const create = this.d.db.transaction((): string => {
      this.d.db.prepare("INSERT INTO ask_counters (kind, n) VALUES (?, 1) ON CONFLICT(kind) DO UPDATE SET n = n + 1").run(q.kind);
      const n = (this.d.db.prepare("SELECT n FROM ask_counters WHERE kind = ?").get(q.kind) as { n: number }).n;
      const code = `#${prefix}${n}`;
      this.d.db
        .prepare(
          `INSERT INTO asks (id, code, kind, text_vi, text_en, to_json, approver_json, remind_json, escalate_json, context_json, on_resolved_json, deadline_at, window_ms, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id, code, q.kind, q.textVi, q.textEn ?? "", JSON.stringify(q.to), q.approver ? JSON.stringify(q.approver) : null,
          JSON.stringify((q.remindAt ?? []).map((d) => d.toISOString())), JSON.stringify(q.escalateTo ?? []),
          JSON.stringify(q.context ?? {}), q.onResolved ? JSON.stringify(q.onResolved) : null,
          q.deadline ? q.deadline.toISOString() : null,
          q.deadline ? Math.max(q.deadline.getTime() - now.getTime(), MIN_WINDOW_MS) : 0, now.toISOString(),
        );
      return code;
    });
    const code = create();
    const row = this.row(id) as Row;
    const targets: { threadId: string; threadKind: ThreadKind }[] = [];
    for (const t of new Set([...(q.to.threadId ? [q.to.threadId] : []), ...(q.to.threadIds ?? [])])) targets.push({ threadId: t, threadKind: "group" });
    for (const z of q.to.zaloIds ?? []) targets.push({ threadId: z, threadKind: "user" });
    if (targets.length === 0) this.d.log.warn({ askId: id }, "ask has nobody to send to");
    this.send(row, targets, textOf(row), 0, targets.length === 1 ? `ask:${id}` : undefined, "", q.shows);
    (q.remindAt ?? []).forEach((at, i) => this.d.schedule.once(`ask:${id}:remind:${i}`, at, REMIND, { askId: id, i }));
    if (q.deadline) this.d.schedule.once(`ask:${id}:deadline:0`, q.deadline, DEADLINE, { askId: id, idx: 0 });
    return { id, code, result: () => Promise.resolve(this.result(id)) };
  }

  /**
   * AskPort for the command bus. An approval whose approver names no person or thread (role only) goes to the
   * control room (`defaultThreadId`); without one it throws.
   */
  openApproval(o: Parameters<AskPort["openApproval"]>[0]): { id: string; code: string } {
    const { approver, continuation } = o;
    const fallback = this.d.defaultThreadId?.();
    // An approval (and its #A code) is never posted where families read: such a thread falls back to the control room.
    const place = approver.threadId !== undefined && !this.familyThread(approver.threadId) ? approver.threadId : undefined;
    if (approver.threadId !== undefined && place === undefined) this.d.log.warn({ action: continuation.action }, "approval aimed at a family group; sent to the control room instead");
    const groups = (approver.threadIds ?? []).filter((t) => !this.familyThread(t));
    const to = groups.length > 0 ? { threadIds: groups } : approver.zaloIds?.length ? { zaloIds: approver.zaloIds } : place ? { threadId: place } : fallback ? { threadId: fallback } : undefined;
    if (!to) throw new Error("No place to send the approval: the approver names no person or thread and there is no control room");
    const h = this.ask({
      to, approver, textVi: o.textVi, ...(o.textEn !== undefined ? { textEn: o.textEn } : {}), kind: "approval",
      ...(o.deadline ? { deadline: o.deadline } : {}),
      ...(o.shows ? { shows: o.shows } : {}),
      onResolved: { action: continuation.action, args: continuation.args },
      context: { continuation: { requester: continuation.requester, reason: continuation.reason } },
    });
    return { id: h.id, code: h.code };
  }

  approverOf(askId: string): string | undefined {
    return this.row(askId)?.resolved_by ?? undefined;
  }

  isApproved(askId: string): boolean {
    return this.row(askId)?.state === "approved";
  }

  result(askId: string): AskResult {
    const r = this.row(askId);
    if (!r) throw new Error(`Unknown ask ${askId}`);
    return { outcome: r.state, ...(r.answer_text !== null ? { text: r.answer_text } : {}), ...(r.resolved_by !== null ? { by: r.resolved_by } : {}) };
  }

  /** The asks still waiting for an answer (for the admin page and tests). */
  openAsks(): { id: string; code: string; kind: AskKind }[] {
    return (this.d.db.prepare("SELECT id, code, kind FROM asks WHERE state = 'open' ORDER BY created_at").all() as { id: string; code: string; kind: AskKind }[]);
  }

  /**
   * Called by the pipeline before anything answers. True when the event answered an open ask (it is then
   * consumed); false when it is not an answer, or comes from someone who may not answer (it then flows on).
   * `askedAt`: since when he waits here for a yes of his own. A bare word answers the newest question: an approval from before is not meant.
   */
  tryConsume(e: IncomingEvent, askedAt?: Date): boolean {
    if (e.fromSelf) return false;
    if (e.kind === "reaction") {
      if (!isYesReaction(e.reaction?.emoji)) return false;
      const target = e.reaction?.targetMsgId ?? "";
      const ask = this.byMessage(target);
      if (!ask) return this.thumbElsewhere(e, target);
      if (ask.kind !== "approval" || !this.isAllowed(ask, e.senderId, e.threadId)) return false;
      this.resolve(ask, { outcome: "approved" }, e);
      return true;
    }
    if (e.kind !== "message" || !e.text) return false;
    const text = e.text;
    const known: Row[] = [];
    let named = false;
    for (const code of codesIn(text)) {
      named = true;
      const r = this.d.db.prepare("SELECT * FROM asks WHERE code = ?").get(code) as Row | undefined;
      if (r) known.push(r);
    }
    let ask = known.find((r) => r.state === "open") ?? known[0];
    if (!ask && e.quote) {
      named = true;
      ask = this.byMessage(e.quote.msgId, true);
    }
    if (named) {
      // A reply that names or quotes something never falls back to guessing another ask.
      if (!ask || !this.isAllowed(ask, e.senderId, e.threadId)) return false;
      // Anywhere else (a class group, another group) the bot says nothing and the message flows on.
      if (!this.answersHere(ask, e)) return false;
      if (ask.state !== "open") {
        const word = this.decision(text.replace(CODE_RE, " "));
        if (word !== undefined && this.overturn(ask, word, e, true)) return true;
        this.reply(e, { vi: `Yêu cầu ${ask.code} đã được xử lý rồi.`, en: `Request ${ask.code} has already been dealt with.` }, `ask-closed:${ask.id}:${e.msgId}`);
        return true;
      }
      return this.answer(ask, text, e);
    }
    return this.answerUnnamed(text, e, askedAt);
  }

  /**
   * The open approval this message is about, when its words are no plain yes or no: the one it names or quotes, or, said to him
   * (`toHim`) soon after it was asked, the only one waiting here. What it means is for the conversation to judge, and `settle` to carry out.
   */
  unsettled(e: IncomingEvent, toHim: boolean): { id: string; code: string; asked: string } | undefined {
    if (e.kind !== "message" || !e.text || e.fromSelf) return undefined;
    const codes = codesIn(e.text);
    const open = this.openApprovals(e);
    const quoted = e.quote ? this.byMessage(e.quote.msgId, true) : undefined;
    const hit = codes.length > 0 ? open.find((a) => codes.includes(a.code)) : quoted !== undefined ? open.find((a) => a.id === quoted.id) : toHim && e.quote === undefined && open.length === 1 && this.d.clock.now().getTime() - new Date(open[0]?.created_at ?? 0).getTime() <= JUST_ASKED_MS ? open[0] : undefined;
    return hit && { id: hit.id, code: hit.code, asked: `${hit.code}: ${hit.text_vi}` };
  }

  /** The person agreed to the approval in their own words. Nothing when it was decided meanwhile, or they may not decide it. */
  settle(id: string, e: IncomingEvent): void {
    const ask = this.row(id);
    if (ask?.state === "open" && ask.kind === "approval" && this.isAllowed(ask, e.senderId, e.threadId)) this.resolve(ask, { outcome: "approved" }, e);
  }

  // --- matching -----------------------------------------------------------------------------------------------

  /** A bare approve/reject word that names no code and quotes nothing. Everything else needs a code or a quote. */
  private answerUnnamed(text: string, e: IncomingEvent, askedAt?: Date): boolean {
    const word = decisionWord(stripPoliteness(text, this.names()));
    const edit = REVISE.exec(text.normalize("NFC").trim())?.[1];
    const approve = APPROVE_WORDS.has(word);
    if (!approve && !REJECT_WORDS.has(word) && edit === undefined) return false;
    const open = this.openApprovals(e, edit === undefined ? askedAt : undefined);
    const only = open.length === 1 ? (open[0] as Row) : undefined;
    if (only && edit !== undefined) {
      // Ordinary talk may start with "sửa: …" too: in a group it counts only for a text that can be changed.
      if (!this.canRevise(only)) return false;
      this.revise(only, edit, e);
      return true;
    }
    if (only && (e.threadKind === "user" || GROUP_WORDS.has(word))) {
      this.resolve(only, { outcome: approve ? "approved" : "rejected" }, e);
      return true;
    }
    if (open.length === 0) return askedAt === undefined && edit === undefined && (e.threadKind === "user" || GROUP_WORDS.has(word)) && this.overturnLatest(approve ? "approved" : "rejected", e);
    if (open.length >= 2) {
      this.reply(e, UNCLEAR, `ask-unclear:${e.threadId}:${e.senderId}:${open.map((a) => a.id).join(",")}`);
      return true;
    }
    return false;
  }

  /** The approvals sent into this thread (`after` a time) that wait and this person may answer, oldest first. */
  private openApprovals(e: IncomingEvent, after?: Date): Row[] {
    return (this.d.db
      .prepare("SELECT a.* FROM asks a WHERE a.state = 'open' AND a.kind = 'approval' AND EXISTS (SELECT 1 FROM ask_targets t WHERE t.ask_id = a.id AND t.thread_id = ?) ORDER BY a.created_at")
      .all(e.threadId) as Row[]).filter((a) => (after === undefined || new Date(a.created_at) > after) && this.isAllowed(a, e.senderId, e.threadId));
  }

  private answer(ask: Row, text: string, e: IncomingEvent): boolean {
    const own = new RegExp(`${ask.code}\\b`, "giu");
    const rest = normalizeVi(text.replace(own, " "));
    if (rest === "") return false;
    if (ask.kind === "approval") {
      const edit = REVISE.exec(rest)?.[1];
      if (edit !== undefined && this.canRevise(ask)) {
        this.revise(ask, edit, e);
        return true;
      }
      const word = decisionWord(stripPoliteness(rest, this.names()));
      if (APPROVE_WORDS.has(word)) this.resolve(ask, { outcome: "approved" }, e);
      else if (isNo(word)) this.resolve(ask, { outcome: "rejected" }, e);
      else if (this.d.judged?.() === true) return false;
      else {
        // Not a strict yes or no: the approval stays open and the text is kept as a note.
        const notes = [...(JSON.parse(ask.notes_json) as unknown[]), { at: this.d.clock.now().toISOString(), by: e.senderId, text: rest }];
        this.d.db.prepare("UPDATE asks SET notes_json = ? WHERE id = ?").run(JSON.stringify(notes), ask.id);
        this.reply(e, { vi: `Chưa duyệt ${ask.code}. Gõ '${ask.code} ok' để duyệt hoặc '${ask.code} không' để từ chối.`, en: `${ask.code} is not approved yet. Type '${ask.code} ok' to approve or '${ask.code} no' to reject.` }, `ask-notyet:${ask.id}:${e.msgId}`);
      }
      return true;
    }
    this.resolve(ask, { outcome: "answered", text: rest }, e);
    return true;
  }

  private names(): string[] {
    return this.d.names?.() ?? PIPELINE_SETTINGS_DEFAULTS.names;
  }

  private decision(text: string): "approved" | "rejected" | undefined {
    const word = decisionWord(stripPoliteness(text, this.names()));
    return APPROVE_WORDS.has(word) ? "approved" : isNo(word) ? "rejected" : undefined;
  }

  // --- "sửa: …" -------------------------------------------------------------------------------------------------

  private canRevise(ask: Row): boolean {
    const on = continuationOf(ask);
    return on !== undefined && this.d.commands().revisable?.(on.action) === true;
  }

  /** The draft is changed as the approver wrote: the old approval closes and the new draft is put to them, to be approved itself. */
  private revise(ask: Row, edit: string, e: IncomingEvent): void {
    const on = continuationOf(ask);
    const args = on ? this.d.commands().revised?.(on, edit) : undefined;
    if (!on || args === undefined) return;
    const now = this.d.clock.now().toISOString();
    const changed = this.d.db
      .prepare("UPDATE asks SET state = 'rejected', answer_text = ?, resolved_by = ?, resolved_thread = ?, resolved_at = ? WHERE id = ? AND state = 'open'")
      .run(`sửa: ${edit}`, e.senderId, e.threadId, now, ask.id).changes;
    if (changed === 0) return;
    this.cancelTimers(ask);
    this.d.log.info({ askId: ask.id, code: ask.code }, "ask revised");
    this.track(
      (async () => {
        await this.finalize(ask.id, true);
        const out = await this.d.commands().run({ action: on.action, args, requester: on.requester ?? { kind: "scheduler" }, reason: `${on.reason ?? "approval"}; revised from ${ask.code}` });
        if (out.status === "awaiting_confirmation") return;
        this.reply(e, { vi: "{{Me}} chưa đổi được bản nháp này, {{you}} ghi lại giúp {{me}} nguyên văn tin muốn gửi nhé.", en: "I could not change this draft; please write the whole message you want sent." }, `ask-revise-failed:${ask.id}:${e.msgId}`);
      })(),
    );
  }

  // --- when two approvers disagree ----------------------------------------------------------------------------------

  /**
   * The owner answers an approval somebody else already decided, the other way. Refused before: it is carried out now.
   * Approved before: what still waits to be sent is cancelled; what has gone cannot be taken back, and she is told so when
   * she meant this very approval (`told`). True when the message was handled.
   */
  private overturn(ask: Row, want: "approved" | "rejected", e: IncomingEvent, told: boolean): boolean {
    if (ask.kind !== "approval" || ask.state === want || (ask.state !== "approved" && ask.state !== "rejected")) return false;
    if (ask.resolved_by === e.senderId || !this.d.directory.hasRole(e.senderId, "owner") || (ask.answer_text ?? "").startsWith("sửa:")) return false;
    if (ask.resolved_at !== null && this.d.clock.now().getTime() - new Date(ask.resolved_at).getTime() > OVERTURN_MS) return false;
    const on = continuationOf(ask);
    if (!on) return false;
    const context = JSON.stringify({ ...(JSON.parse(ask.context_json) as Record<string, unknown>), overturned: true });
    const decide = (state: "approved" | "rejected", continuation: string | null): void =>
      void this.d.db
        .prepare("UPDATE asks SET state = ?, resolved_by = ?, resolved_thread = ?, resolved_at = ?, continuation = ?, context_json = ? WHERE id = ?")
        .run(state, e.senderId, e.threadId, this.d.clock.now().toISOString(), continuation, context, ask.id);
    if (want === "approved") {
      this.d.commands().reopenPending?.(ask.id, { action: on.action, args: on.args, requester: on.requester ?? { kind: "person", zaloId: e.senderId, threadId: e.threadId } });
      decide("approved", "pending");
      this.track(this.finalize(ask.id, false));
      return true;
    }
    const cancelled = this.d.commands().takeBack?.(ask.id) ?? 0;
    if (cancelled > 0) {
      decide("rejected", null);
      this.reply(e, { vi: "Dạ {{me}} dừng lại rồi ạ, tin chưa được gửi.", en: "Stopped: the message has not gone out." }, `ask-taken-back:${ask.id}`);
      return true;
    }
    if (!told) return false;
    this.reply(e, { vi: `Dạ việc này đã được duyệt và làm xong trước khi {{you}} nhắn rồi ạ (${ask.code}), {{me}} không rút lại được.`, en: `This was approved and done before your message (${ask.code}); I cannot take it back.` }, `ask-too-late:${ask.id}:${e.msgId}`);
    return true;
  }

  /** A bare word of the owner's with nothing open here: it is about the last approval decided in this thread, if she decides it the other way. */
  private overturnLatest(want: "approved" | "rejected", e: IncomingEvent): boolean {
    if (!this.d.directory.hasRole(e.senderId, "owner")) return false;
    const last = this.d.db
      .prepare("SELECT a.* FROM asks a WHERE a.kind = 'approval' AND a.state IN ('approved', 'rejected') AND EXISTS (SELECT 1 FROM ask_targets t WHERE t.ask_id = a.id AND t.thread_id = ?) ORDER BY a.resolved_at DESC LIMIT 1")
      .get(e.threadId) as Row | undefined;
    return last !== undefined && this.overturn(last, want, e, false);
  }

  /**
   * A 👍 on a bot message that is not the approval itself but names an open approval's code (for example "waiting for
   * approval (#A1)"): it approves nothing, and the person is told once how to approve. Any other 👍 flows on.
   */
  private thumbElsewhere(e: IncomingEvent, targetMsgId: string): boolean {
    const sent = this.d.db.prepare("SELECT message_json FROM outbox WHERE sent_msg_id = ? LIMIT 1").get(targetMsgId) as { message_json: string } | undefined;
    if (!sent) return false;
    const text = (JSON.parse(sent.message_json) as { text?: string }).text ?? "";
    for (const code of codesIn(text)) {
      if (!code.startsWith("#A")) continue;
      const ask = this.d.db.prepare("SELECT * FROM asks WHERE code = ? AND state = 'open'").get(code) as Row | undefined;
      if (!ask || !this.isAllowed(ask, e.senderId, e.threadId) || !this.answersHere(ask, e)) continue;
      this.reply(e, {
        vi: `{{Me}} thấy {{you}} thả cảm xúc rồi, mà chưa nằm trên bản xem trước nên {{me}} chưa làm ${ask.code}. {{You}} thả vào bản xem trước hoặc nhắn '${ask.code} ok'.`,
        en: `This 👍 is not on the preview, so ${ask.code} is not approved. To approve, put 👍 on the preview or type '${ask.code} ok'.`,
      }, `ask-thumb-elsewhere:${ask.id}:${e.senderId}`);
      return true;
    }
    return false;
  }

  private reply(e: IncomingEvent, text: Bi, key: string): void {
    this.d.outbox.enqueue(
      { threadId: e.threadId, threadKind: e.threadKind, text: text.vi, textEn: text.en, ...(e.kind === "reaction" ? {} : { quote: e.ref }) },
      { priority: 1, idempotencyKey: key, feature: "core-ask", correlationId: `ask-reply:${e.msgId}` },
    );
  }

  private byMessage(msgId: string, anyState = false): Row | undefined {
    return this.d.db
      .prepare(`SELECT a.* FROM asks a JOIN ask_targets t ON t.ask_id = a.id WHERE t.msg_id = ?${anyState ? "" : " AND a.state = 'open'"} ORDER BY (a.state = 'open') DESC, a.created_at DESC LIMIT 1`)
      .get(msgId) as Row | undefined;
  }

  /** An approval or question is answered in a thread it was sent to, in a direct message to the bot, or by its code in the control or test group. */
  private answersHere(a: Row, e: IncomingEvent): boolean {
    if (e.threadKind === "user") return true;
    if (this.d.db.prepare("SELECT 1 FROM ask_targets WHERE ask_id = ? AND thread_id = ?").get(a.id, e.threadId) !== undefined) return true;
    const kind = this.d.directory.group?.(e.threadId)?.kind;
    return kind === "control" || kind === "test";
  }

  /**
   * Takes an open approval back without an answer: what it asked about is done another way, or somebody said to drop it.
   * Nothing runs and nobody is told; the caller says what there is to say. False when it is no longer open.
   */
  withdraw(askId: string): boolean {
    const ask = this.row(askId);
    if (ask?.state !== "open") return false;
    const now = this.d.clock.now().toISOString();
    this.d.db.prepare("UPDATE asks SET state = 'rejected', answer_text = 'withdrawn', notified = 1, resolved_at = ? WHERE id = ? AND state = 'open'").run(now, askId);
    this.cancelTimers(ask);
    this.d.commands().releasePending(askId);
    return true;
  }

  private isAllowed(a: Row, sender: string, threadId: string): boolean {
    if ((JSON.parse(a.extra_json) as string[]).includes(sender)) return true;
    const to = JSON.parse(a.to_json) as AskQuestion["to"];
    if (!a.approver_json) return (to.zaloIds ?? []).includes(sender) || (to.threadId !== undefined && to.threadId === threadId);
    return this.mayApprove(JSON.parse(a.approver_json) as ApproverSpec, sender, threadId);
  }

  /** Is this person one of those an approval may be given by? */
  mayApprove(ap: ApproverSpec, sender: string, threadId: string): boolean {
    if (ap.zaloIds?.includes(sender)) return true;
    if (ap.role !== undefined) {
      return this.d.directory.hasRole(sender, "admin") || this.d.directory.hasRole(sender, ap.role, ap.ownClass ? ap.classId : undefined);
    }
    if (ap.threadId !== undefined && !ap.zaloIds?.length) {
      return threadId === ap.threadId && (this.d.directory.hasRole(sender, "bql") || this.d.directory.hasRole(sender, "admin"));
    }
    return false;
  }

  // --- resolving ----------------------------------------------------------------------------------------------

  private resolve(ask: Row, given: { outcome: AskOutcome; text?: string }, answer?: IncomingEvent): void {
    // An approval answered after its last deadline, before the expiry timer ran, has expired: nothing runs.
    const late = answer !== undefined && ask.kind === "approval" && this.pastLastDeadline(ask);
    const r: { outcome: AskOutcome; text?: string } = late ? { outcome: "expired" } : given;
    const by = late ? undefined : answer;
    const now = this.d.clock.now().toISOString();
    const runs = r.outcome === "approved" ? ask.kind === "approval" : r.outcome === "answered" ? ask.kind === "question" : false;
    const hasContinuation = runs && ask.on_resolved_json !== null;
    const changed = this.d.db
      .prepare(
        "UPDATE asks SET state = ?, answer_text = ?, resolved_by = ?, resolved_thread = ?, continuation = ?, resolved_at = ? WHERE id = ? AND state = 'open'",
      )
      .run(r.outcome, r.text ?? null, by?.senderId ?? null, by?.threadId ?? null, hasContinuation ? "pending" : null, now, ask.id).changes;
    if (changed === 0) return;
    this.cancelTimers(ask);
    this.d.log.info({ askId: ask.id, code: ask.code, outcome: r.outcome, ...(late ? { lateAnswerBy: answer.senderId } : {}) }, "ask resolved");
    if (late) this.reply(answer, lateText(ask), `ask-late:${ask.id}:${answer.msgId}`);
    else if (by?.kind === "message") this.saidIn.set(ask.id, by.ref);
    this.track(this.finalize(ask.id, true));
  }

  /** The deadline has passed and no one is left to pass the ask on to: the deadline timer would expire it. */
  private pastLastDeadline(ask: Row): boolean {
    if (ask.deadline_at === null || this.d.clock.now().getTime() < new Date(ask.deadline_at).getTime()) return false;
    return (JSON.parse(ask.escalate_json) as string[])[ask.escalate_idx] === undefined;
  }

  /** After a resolution: the continuation, the outcome message, the workflow event and the listeners. Safe to repeat. */
  private async finalize(askId: string, first: boolean): Promise<void> {
    if (this.finalizing.has(askId)) return;
    this.finalizing.add(askId);
    try {
      await this.finalizeOnce(askId, first);
    } finally {
      this.finalizing.delete(askId);
    }
  }

  private async finalizeOnce(askId: string, first: boolean): Promise<void> {
    const followup = await this.runContinuation(askId);
    const ask = this.row(askId);
    if (!ask || ask.state === "open") return;
    if (ask.continuation === null) this.d.commands().releasePending(askId);
    this.notifyOutcome(ask, followup);
    if (first) {
      await this.d.events.emit("workflow.finished", {
        workflowId: askId, status: ask.state === "expired" ? "cancelled" : "done", at: this.d.clock.now(), outcome: ask.state,
      });
    }
    if (ask.notified === 1) return;
    const result = this.result(askId);
    const context = JSON.parse(ask.context_json) as Record<string, unknown>;
    let all = true;
    for (const fn of this.listeners) {
      try {
        if (!(await fn(askId, result, context))) all = false;
      } catch (err) {
        this.d.log.error({ err, askId }, "ask listener failed");
        all = false;
      }
    }
    if (all) this.d.db.prepare("UPDATE asks SET notified = 1 WHERE id = ?").run(askId);
  }

  /**
   * Tells the thread(s) an approval was sent to how it ended. The person who approved gets, in the thread they approved in,
   * what the action did (its own reply, or the plain reason it failed) instead of the bare "approved"; nothing there when
   * the action already wrote to that thread itself, and never in a group families read. When what it did is no news to anybody (`quiet`) a 👍
   * on the message that said yes is all, and a yes that was itself a 👍 needs nothing.
   */
  private notifyOutcome(ask: Row, followup?: Followup): void {
    const yes = this.saidIn.get(ask.id);
    this.saidIn.delete(ask.id);
    if (followup?.quiet === true && ask.state === "approved" && ask.resolved_thread !== null) {
      if (yes === undefined) return;
      const threadKind: ThreadKind = (this.d.directory.group?.(ask.resolved_thread) ?? null) === null ? "user" : "group";
      this.d.outbox.enqueue(
        { threadId: ask.resolved_thread, threadKind },
        { priority: 1, idempotencyKey: `ask-outcome:${ask.id}`, feature: "core-ask", correlationId: `ask:${ask.id}`, purpose: "reaction", reaction: { ref: yes, emoji: "👍" } },
      );
      return;
    }
    // A revised draft says nothing more: the new one is already there to read.
    if (ask.kind !== "approval" || (ask.answer_text ?? "").startsWith("sửa:")) return;
    const overturned = (JSON.parse(ask.context_json) as { overturned?: boolean }).overturned === true ? ":owner" : "";
    const short: Bi | undefined = ask.state === "approved" ? { vi: `Đã duyệt ${ask.code}.`, en: `${ask.code} approved.` }
      : ask.state === "rejected" ? { vi: `${ask.code} đã bị từ chối.`, en: `${ask.code} was rejected.` }
      : ask.state === "expired" ? { vi: `${ask.code} đã hết hạn, chưa có gì được gửi.`, en: `${ask.code} expired; nothing was sent.` }
      : undefined;
    if (!short) return;
    const to = JSON.parse(ask.to_json) as AskQuestion["to"];
    const threads = (this.d.db.prepare("SELECT DISTINCT thread_id AS t FROM ask_targets WHERE ask_id = ?").all(ask.id) as { t: string }[]).map((r) => r.t);
    const approvedIn = ask.state === "approved" ? ask.resolved_thread : null;
    const kindOf = (t: string): ThreadKind => (t === to.threadId || (this.d.directory.group?.(t) ?? null) !== null ? "group" : "user");
    if (approvedIn !== null && !threads.includes(approvedIn) && !(kindOf(approvedIn) === "group" && this.familyThread(approvedIn))) threads.push(approvedIn);
    for (const t of threads) {
      const kind = kindOf(t);
      let text = short;
      if (t === approvedIn && followup && !(kind === "group" && this.familyThread(t))) {
        if (followup.sentTo.includes(t)) continue;
        text = followup.text ?? short;
      }
      this.d.outbox.enqueue(
        { threadId: t, threadKind: kind, text: text.vi, textEn: text.en },
        { priority: 1, idempotencyKey: `${threads.length === 1 ? `ask-outcome:${ask.id}` : `ask-outcome:${ask.id}:${t}`}${overturned}`, feature: "core-ask", correlationId: `ask:${ask.id}` },
      );
    }
  }

  /** Runs the approved command. What the approver is told about it: the text (none: keep the short confirmation) and the threads the action itself wrote to. */
  private async runContinuation(askId: string): Promise<Followup | undefined> {
    const ask = this.row(askId);
    if (!ask || ask.continuation !== "pending" || !ask.on_resolved_json) return undefined;
    const on = JSON.parse(ask.on_resolved_json) as { action: string; args: unknown };
    const context = JSON.parse(ask.context_json) as { continuation?: { requester: Requester; reason: string } };
    const responder: Requester = { kind: "person", zaloId: ask.resolved_by ?? "", threadId: ask.resolved_thread ?? "" };
    try {
      let out: CommandOutcome;
      if (ask.kind === "approval") {
        out = await this.d.commands().run({
          action: on.action, args: on.args, requester: context.continuation?.requester ?? responder,
          reason: context.continuation?.reason ?? `approved ${ask.code}`, confirmed: true, confirmedBy: { askId },
        });
      } else {
        const args = { ...(typeof on.args === "object" && on.args !== null ? on.args : {}), askOutcome: this.result(askId) };
        out = await this.d.commands().run({ action: on.action, args, requester: responder, reason: `answer to ${ask.code}`, confirmedBy: { askId } });
      }
      const stillOpen = ask.kind !== "approval"
        || this.d.db.prepare("SELECT 1 FROM idempotency WHERE kind = 'pending' AND ask_id = ?").get(askId) !== undefined;
      if (out.status === "invalid" && !stillOpen) {
        // The approved command itself is no longer valid (its details changed shape): a retry cannot help.
        this.d.db.prepare("UPDATE asks SET continuation = 'failed' WHERE id = ?").run(askId);
        await this.alert("critical", `ask-continuation-failed:${askId}`, ask.code, {
          vi: "đã được duyệt nhưng không thực hiện được vì lệnh không còn hợp lệ; chưa có gì được gửi, cần nhắn lại yêu cầu",
          en: "was approved but could not be carried out because the command is no longer valid; nothing was sent, please ask again",
        });
        return { sentTo: [], text: { vi: `Đã duyệt ${ask.code} nhưng không thực hiện được vì lệnh không còn hợp lệ; chưa có gì được gửi. Bạn nhắn lại yêu cầu giúp mình nhé.`, en: `${ask.code} was approved but could not be carried out because the command is no longer valid; nothing was sent. Please ask again.` } };
      }
      if (out.status === "invalid") {
        // Stays pending: the action is not loaded yet and the approval is still held, so resume() retries it.
        await this.alert("warn", `ask-continuation-pending:${askId}`, ask.code, {
          vi: "chưa chạy được vì lệnh chưa hợp lệ (có thể tính năng chưa tải); bot sẽ thử lại",
          en: "could not run yet because the command is not valid (perhaps its feature has not loaded); the bot will try again",
        });
        return undefined;
      }
      if (out.status === "error" || out.status === "denied") {
        this.d.db.prepare("UPDATE asks SET continuation = 'failed' WHERE id = ?").run(askId);
        await this.alert("critical", `ask-continuation-failed:${askId}`, ask.code, {
          vi: `đã được duyệt nhưng việc thực hiện lỗi (${out.status}); cần người kiểm tra`,
          en: `was approved but carrying it out failed (${out.status}); someone needs to check`,
        });
        const why = { vi: out.messageVi ?? "", en: out.messageEn ?? out.messageVi ?? "" };
        return {
          sentTo: [],
          text: {
            vi: `Đã duyệt ${ask.code} nhưng chưa thực hiện được${why.vi === "" ? "" : `: ${why.vi}`}`,
            en: `${ask.code} was approved but could not be carried out${why.en === "" ? "" : `: ${why.en}`}`,
          },
        };
      }
      this.d.db.prepare("UPDATE asks SET continuation = 'done' WHERE id = ?").run(askId);
      const said = out.messageVi ?? out.result?.messageVi;
      const text = said === undefined || said === "" ? undefined : { vi: said, en: out.messageEn ?? out.result?.messageEn ?? said };
      return { sentTo: out.sentTo ?? [], ...(text ? { text } : {}), ...(out.result?.quiet === true ? { quiet: true } : {}) };
    } catch (err) {
      this.d.log.error({ err, askId }, "ask continuation failed; it will be retried at the next start");
    }
    return undefined;
  }

  private alert(level: "warn" | "critical", key: string, code: string, detail: Bi): Promise<void> {
    return this.d.events.emit("alert.raised", {
      level, key, titleVi: `Yêu cầu ${code} chưa hoàn tất`, detailVi: `Yêu cầu ${code} ${detail.vi}.`, titleEn: `Request ${code} is not finished`, detailEn: `Request ${code} ${detail.en}.`,
    });
  }

  // --- timers -------------------------------------------------------------------------------------------------

  private onRemind(p: { askId: string; i: number }): Promise<void> {
    const ask = this.row(p.askId);
    if (!ask || ask.state !== "open") return Promise.resolve();
    const t = textOf(ask);
    this.send(ask, this.currentTargets(ask), { vi: `Nhắc: ${t.vi}`, en: `Reminder: ${t.en}` }, ask.escalate_idx, undefined, `:remind${p.i}`);
    return Promise.resolve();
  }

  private onDeadline(p: { askId: string; idx: number }): Promise<void> {
    const ask = this.row(p.askId);
    if (!ask || ask.state !== "open" || ask.escalate_idx !== p.idx) return Promise.resolve();
    const chain = JSON.parse(ask.escalate_json) as string[];
    const next = chain[ask.escalate_idx];
    if (next === undefined) {
      this.resolve(ask, { outcome: "expired" });
      return Promise.resolve();
    }
    const idx = ask.escalate_idx + 1;
    const extra = [...(JSON.parse(ask.extra_json) as string[]), next];
    const deadline = new Date(this.d.clock.now().getTime() + ask.window_ms);
    this.d.db.prepare("UPDATE asks SET escalate_idx = ?, extra_json = ?, deadline_at = ? WHERE id = ?").run(idx, JSON.stringify(extra), deadline.toISOString(), ask.id);
    const t = textOf(ask);
    this.send(this.row(ask.id) as Row, [{ threadId: next, threadKind: "user" }], { vi: `Chuyển tiếp (chưa có người trả lời): ${t.vi}`, en: `Passed on (nobody answered yet): ${t.en}` }, idx, undefined, `:esc${idx}`);
    this.d.schedule.once(`ask:${ask.id}:deadline:${idx}`, deadline, DEADLINE, { askId: ask.id, idx });
    return Promise.resolve();
  }

  private cancelTimers(ask: Row): void {
    const reminders = JSON.parse(ask.remind_json) as string[];
    reminders.forEach((_, i) => this.d.schedule.cancel(`ask:${ask.id}:remind:${i}`));
    const chain = JSON.parse(ask.escalate_json) as string[];
    for (let i = 0; i <= chain.length; i++) this.d.schedule.cancel(`ask:${ask.id}:deadline:${i}`);
  }

  // --- sending ------------------------------------------------------------------------------------------------

  private currentTargets(ask: Row): { threadId: string; threadKind: ThreadKind }[] {
    const rows = this.d.db
      .prepare("SELECT DISTINCT t.thread_id AS threadId, a.to_json AS to_json FROM ask_targets t JOIN asks a ON a.id = t.ask_id WHERE t.ask_id = ? AND t.round = ?")
      .all(ask.id, ask.escalate_idx) as { threadId: string; to_json: string }[];
    const to = JSON.parse(ask.to_json) as AskQuestion["to"];
    return rows.map((r) => {
      const threadKind: ThreadKind = r.threadId === to.threadId || (to.threadIds ?? []).includes(r.threadId) ? "group" : "user";
      return { threadId: r.threadId, threadKind };
    });
  }

  /** A class main group, a family's private group or a 1-1 group: never a place for an ask and its code. */
  private familyThread(threadId: string): boolean {
    const kind = this.d.directory.group?.(threadId)?.kind;
    return kind === "main" || kind === "private" || kind === "one_to_one";
  }

  /** Its pictures carry the words; a file is a message of its own on Zalo, so it goes behind them. */
  private send(ask: Row, targets: { threadId: string; threadKind: ThreadKind }[], text: Bi, round: number, key?: string, suffix = "", shows: Shown = {}): void {
    const tail = (lang: "vi" | "en"): string => (ask.kind === "question" ? `\n${ask.code}\n${QUESTION_HINT[lang]}` : `\n${ask.code}`);
    for (const t of targets) {
      // The last guard: an approval or question code never goes into a group families read.
      if (t.threadKind === "group" && this.familyThread(t.threadId)) {
        this.d.log.warn({ askId: ask.id }, "ask not posted: the target is a family group");
        continue;
      }
      const r = this.d.outbox.enqueue(
        { threadId: t.threadId, threadKind: t.threadKind, text: `${text.vi}${tail("vi")}`, textEn: `${text.en}${tail("en")}`, ...(shows.images?.length ? { images: shows.images } : {}) },
        { priority: 1, idempotencyKey: `${key ?? `ask:${ask.id}${suffix}:${t.threadId}`}`, feature: "core-ask", correlationId: `ask:${ask.id}` },
      );
      if (r.dropped || r.id === "") continue;
      if (shows.files?.length) {
        this.d.outbox.enqueue({ threadId: t.threadId, threadKind: t.threadKind, files: shows.files }, { priority: 1, idempotencyKey: `ask-files:${ask.id}:${t.threadId}`, feature: "core-ask", correlationId: `ask:${ask.id}` });
      }
      // Every part of a long (often bilingual) ask is a target, so a 👍 or a quote on any part answers it.
      const insert = this.d.db.prepare("INSERT OR IGNORE INTO ask_targets (ask_id, outbox_id, thread_id, round) VALUES (?, ?, ?, ?)");
      for (const id of r.partIds ?? [r.id]) insert.run(ask.id, id, t.threadId, round);
    }
  }

  private row(id: string): Row | undefined {
    return this.d.db.prepare("SELECT * FROM asks WHERE id = ?").get(id) as Row | undefined;
  }

  private track(p: Promise<void>): void {
    const tracked = p.catch((err: unknown) => this.d.log.error({ err }, "ask follow-up failed")).finally(() => this.inflight.delete(tracked));
    this.inflight.add(tracked);
  }
}
