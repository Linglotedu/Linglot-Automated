import { randomUUID } from "node:crypto";
import type { Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import type { MessageRef, OutgoingMessage, SentRef, ThreadKind } from "../channel/channel.js";
import type { SettingsRegistry } from "../settings/settings.js";
import { REFUSAL_TEXT, type MainClearance, type Refusal } from "./gate.js";
import type { OutboxSettings } from "./settings.js";
import { composeParts, langOf, type LangAudience } from "../i18n/lang.js";
import { fillPersona, personaOf, type ToneAudience } from "../i18n/persona.js";
import { answersLateMessage } from "../pipeline/late.js";

/** 0 deadline-bound, 1 reply, 2 nudge, 3 broadcast. */
export type Priority = 0 | 1 | 2 | 3;
type OutboxState = "queued" | "sending" | "sent" | "sent_unrecorded" | "failed" | "skipped" | "cancelled" | "draft";
export type OutboxPurpose = "message" | "reaction" | "return";
/** How a feature may act: off drops its sends, shadow only records drafts, confirm and auto queue normally. */
export type OutboxMode = "off" | "shadow" | "confirm" | "auto";
/** States an item never leaves. */
const TERMINAL_STATES: readonly OutboxState[] = ["sent", "sent_unrecorded", "failed", "skipped", "cancelled"];

/** The reason on a message Zalo took and showed to nobody (`SHOWN_TO_NOBODY`): it counts as not sent, and is not tried again. */
export const UNSEEN = "taken by Zalo, shown to nobody";
/** Why a sent message is marked: Zalo has taken it back since. */
const TAKEN_BACK = "taken back";
/** The reason on what was to be pinned (`OutgoingMessage.pin`) where the group does not let him: it went as a message, or was skipped when there was none to send. */
export const UNPINNED = "the group does not let him pin";

export type EnqueueOptions = {
  priority: Priority;
  idempotencyKey: string;
  notBefore?: Date;
  deadline?: Date;
  feature: string;
  correlationId: string;
  /** Default "message". */
  purpose?: OutboxPurpose;
  /** Required when purpose is "reaction"; the message then only names the thread. */
  reaction?: { ref: MessageRef; emoji: string };
  /** Store the message as a draft whatever the feature's mode says (the command bus sets it for shadow runs). A feature that is "off" still drops it. */
  forceDraft?: boolean;
  /** A person was asked and said yes to this: it goes also while the feature only drafts. "off" still drops it, and the rules on where he may write still hold. */
  asked?: boolean;
  /**
   * Who reads it, for the forms of address (`{{me}}`, `{{you}}`). Default: a family thread is read by a parent, any other
   * by staff; in a direct message the reader is the thread's person (their own title, if set, is used).
   */
  reader?: { audience?: ToneAudience; zaloId?: string };
  /**
   * Why this post to a class's main group needs no approval now. Without it the post is put to the management first and
   * sent only once they approve (see `gate.ts`).
   */
  cleared?: MainClearance;
};

/** `partIds`: every part of a message split for length, in order, when this call stored them; `id` is the first. */
export type EnqueueResult = {
  id: string; duplicate: boolean; dropped: boolean; partIds?: string[];
  /** Not taken, and why (`gate.ts`): kept in the outbox as skipped with the reason. The key is not used up, so it can be sent once the reason is gone. */
  refused?: Refusal;
  /** A main-group post now waiting for the management's approval; nothing is queued yet. */
  held?: boolean;
};

export type OutboxItem = {
  id: string;
  threadId: string;
  threadKind: ThreadKind;
  purpose: OutboxPurpose;
  message: OutgoingMessage;
  reaction?: { ref: MessageRef; emoji: string };
  priority: Priority;
  idempotencyKey: string;
  partGroup: string;
  partIndex: number;
  notBefore?: Date;
  deadline?: Date;
  feature: string;
  correlationId: string;
  state: OutboxState;
  reason?: string;
  attempts: number;
  nextAttemptAt?: Date;
  lateEmitted: boolean;
  sentRef?: SentRef;
  createdAt: Date;
};

type Row = {
  id: string; thread_id: string; thread_kind: string; purpose: string; message_json: string; reaction_json: string | null;
  priority: number; idempotency_key: string; part_group: string; part_index: number; not_before: string | null;
  deadline: string | null; feature: string; correlation_id: string; state: string; reason: string | null; attempts: number;
  next_attempt_at: string | null; late_emitted: number; sent_msg_id: string | null; sent_cli_msg_id: string | null;
  sent_at: string | null; created_at: string;
};

const toItem = (r: Row): OutboxItem => ({
  id: r.id,
  threadId: r.thread_id,
  threadKind: r.thread_kind as ThreadKind,
  purpose: r.purpose as OutboxPurpose,
  message: JSON.parse(r.message_json) as OutgoingMessage,
  ...(r.reaction_json ? { reaction: JSON.parse(r.reaction_json) as { ref: MessageRef; emoji: string } } : {}),
  priority: r.priority as Priority,
  idempotencyKey: r.idempotency_key,
  partGroup: r.part_group,
  partIndex: r.part_index,
  ...(r.not_before ? { notBefore: new Date(r.not_before) } : {}),
  ...(r.deadline ? { deadline: new Date(r.deadline) } : {}),
  feature: r.feature,
  correlationId: r.correlation_id,
  state: r.state as OutboxState,
  ...(r.reason ? { reason: r.reason } : {}),
  attempts: r.attempts,
  ...(r.next_attempt_at ? { nextAttemptAt: new Date(r.next_attempt_at) } : {}),
  lateEmitted: r.late_emitted === 1,
  ...(r.sent_msg_id && r.sent_at
    ? { sentRef: { msgId: r.sent_msg_id, ...(r.sent_cli_msg_id ? { cliMsgId: r.sent_cli_msg_id } : {}), at: new Date(r.sent_at) } }
    : {}),
  createdAt: new Date(r.created_at),
});

/** The queue of everything the bot will send. Only the Dispatcher takes items out and talks to the channel. */
export class Outbox {
  private readonly listeners = new Set<() => void>();
  private readonly finishListeners = new Set<() => void>();

  constructor(
    private readonly db: Db,
    private readonly deps: {
      clock: Pick<Clock, "now">;
      settings: SettingsRegistry;
      /** The feature's mode for this message. Without it every feature counts as "auto". */
      modeOf?: (feature: string, m: Pick<OutgoingMessage, "threadId" | "threadKind">, cleared?: string) => OutboxMode;
      /**
       * Who reads a thread (see `audienceOf`), which decides the language of a message given in both. Without it, or for a
       * thread it does not know, the family's language applies.
       */
      audienceOf?: (threadId: string, threadKind: OutgoingMessage["threadKind"]) => LangAudience | undefined;
      /** The rules on where the account may write (`refusalOf`). Without it every thread is open (a test wiring parts of the core). */
      refusalOf?: (m: Pick<OutgoingMessage, "threadId" | "threadKind">, cleared: string | undefined) => Refusal | undefined;
      /** Told about every refused message, so that nothing is refused in silence. */
      onRefused?: (r: { threadId: string; feature: string; refused: Refusal }) => void;
    },
  ) {}

  private holdMain: ((m: OutgoingMessage, o: EnqueueOptions) => boolean) | undefined;

  /**
   * Who asks the management about a main-group post without a clearance (the pack): true when it took the message (asked
   * now or before), and it then sends the message itself, with the approval as its clearance.
   */
  onMainPost(fn: (m: OutgoingMessage, o: EnqueueOptions) => boolean): void {
    this.holdMain = fn;
  }

  /**
   * Queues a message. The same idempotency key twice gives one row (`duplicate: true`).
   * A message with `textEn` is first written in the language of the thread's audience (setting `language`): Vietnamese,
   * English, or both, Vietnamese first. Text longer than the split size becomes parts keyed `<key>#<n>`, queued in order
   * (a bilingual message is split per language); the id returned is the first part's.
   * The idempotency check comes before the mode step. A feature in "shadow" mode gets a `draft` row that is never sent
   * (and never blocks a real send with the same key); in "off" mode nothing is stored, nor is an answer to a message read back late.
   */
  enqueue(raw: OutgoingMessage, o: EnqueueOptions): EnqueueResult {
    if (answersLateMessage(raw.threadId)) return { id: "", duplicate: false, dropped: true };
    // The account speaks as the persona (`{{me}}`, `{{Me}}`, `{{myName}}`): filled in once, here, for every message.
    const p = personaOf(this.deps.settings);
    const audience = o.reader?.audience ?? (this.deps.audienceOf?.(raw.threadId, raw.threadKind) === "family" ? "parent" : "staff");
    const reader = o.reader?.zaloId ?? (raw.threadKind === "user" ? raw.threadId : undefined);
    const m: OutgoingMessage = {
      ...raw,
      ...(raw.text !== undefined ? { text: fillPersona(raw.text, p, "vi", audience, reader) } : {}),
      ...(raw.textEn !== undefined ? { textEn: fillPersona(raw.textEn, p, "en", audience, reader) } : {}),
      ...(raw.pin?.text !== undefined ? { pin: { ...raw.pin, text: fillPersona(raw.pin.text, p, "vi", audience, reader) } } : {}),
    };
    const purpose = o.purpose ?? "message";
    if (purpose === "reaction" && !o.reaction) throw new Error("A reaction needs o.reaction");
    const existing = this.db
      .prepare("SELECT id FROM outbox WHERE idempotency_key IN (?, ?) AND state <> 'draft' ORDER BY seq LIMIT 1")
      .get(o.idempotencyKey, `${o.idempotencyKey}#1`) as { id: string } | undefined;
    if (existing) return { id: existing.id, duplicate: true, dropped: false };

    const configured = this.deps.modeOf?.(o.feature, m, o.cleared) ?? "auto";
    const mode = o.forceDraft && configured !== "off" ? "shadow" : o.asked === true && configured === "shadow" ? "auto" : configured;
    if (mode === "off") return { id: "", duplicate: false, dropped: true };
    const state = mode === "shadow" ? "draft" : "queued";
    // A draft goes nowhere, so the rules on where the account may write hold back real sends only.
    const refused = state === "queued" ? this.deps.refusalOf?.(m, o.cleared) : undefined;
    if (refused === "needs-approval" && purpose === "message" && this.holdMain?.(m, o) === true) return { id: "", duplicate: false, dropped: false, held: true };
    // A reaction says nothing: in a main group it needs no approval.
    if (refused !== undefined && !(refused === "needs-approval" && purpose === "reaction")) {
      const at = this.deps.clock.now().toISOString();
      this.db
        .prepare(
          `INSERT OR IGNORE INTO outbox (id, thread_id, thread_kind, purpose, message_json, reaction_json, priority, idempotency_key, part_group, part_index, feature, correlation_id, state, reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'skipped', ?, ?, ?)`,
        )
        .run(
          randomUUID(), m.threadId, m.threadKind, purpose, JSON.stringify(m), o.reaction ? JSON.stringify(o.reaction) : null, o.priority, `refused:${refused}:${o.idempotencyKey}`, `refused:${o.idempotencyKey}`,
          o.feature, o.correlationId, REFUSAL_TEXT[refused].reason, at, at,
        );
      this.deps.onRefused?.({ threadId: m.threadId, feature: o.feature, refused });
      return { id: "", duplicate: false, dropped: true, refused };
    }
    if (state === "draft") {
      const draft = this.db
        .prepare("SELECT id FROM outbox WHERE idempotency_key IN (?, ?) AND state = 'draft' ORDER BY seq LIMIT 1")
        .get(o.idempotencyKey, `${o.idempotencyKey}#1`) as { id: string } | undefined;
      if (draft) return { id: draft.id, duplicate: true, dropped: false };
    }

    const max = this.deps.settings.effective<OutboxSettings>("outbox").splitAtCharacters;
    const { textEn, ...plain } = m;
    let texts: string[] | undefined;
    if (purpose !== "reaction" && plain.text !== undefined) {
      const mode = textEn === undefined ? "vi" : langOf(this.deps.settings, this.deps.audienceOf?.(m.threadId, m.threadKind) ?? "family");
      const parts = composeParts(plain.text, textEn, mode, max);
      if (parts.length > 1) texts = parts;
      else plain.text = parts[0]!;
    }
    const messages: OutgoingMessage[] = texts
      ? texts.map((text, i) => {
          if (i > 0) return { threadId: m.threadId, threadKind: m.threadKind, text };
          return { ...plain, text };
        })
      : [plain];

    const now = this.deps.clock.now().toISOString();
    const insert = this.db.prepare(
      `INSERT INTO outbox (id, thread_id, thread_kind, purpose, message_json, reaction_json, priority, idempotency_key,
         part_group, part_index, not_before, deadline, feature, correlation_id, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const ids: string[] = [];
    this.db.transaction(() => {
      messages.forEach((msg, i) => {
        const id = randomUUID();
        ids.push(id);
        insert.run(
          id, msg.threadId, msg.threadKind, purpose, JSON.stringify(msg), o.reaction ? JSON.stringify(o.reaction) : null,
          o.priority, texts ? `${o.idempotencyKey}#${i + 1}` : o.idempotencyKey, o.idempotencyKey, i,
          o.notBefore?.toISOString() ?? null, o.deadline?.toISOString() ?? null, o.feature, o.correlationId, state, now, now,
        );
      });
    })();
    this.notify();
    return { id: ids[0]!, duplicate: false, dropped: false, ...(ids.length > 1 ? { partIds: ids } : {}) };
  }

  /** Cancels an item that has not been sent yet. Items already sending, sent or finished are left alone. */
  cancel(id: string, reason: string): void {
    const changed = this.db
      .prepare("UPDATE outbox SET state = 'cancelled', reason = ?, updated_at = ? WHERE id = ? AND state IN ('queued', 'draft')")
      .run(reason, this.deps.clock.now().toISOString(), id).changes;
    if (changed > 0) {
      this.notify();
      this.notifyFinished();
    }
  }

  /**
   * Cancels every message of one thread whose idempotency key starts with `keyPrefix` and that has not gone out yet
   * (queued, or a draft in shadow mode). Returns how many. A queued answer is withdrawn this way when a person answered first.
   */
  cancelWaiting(threadId: string, keyPrefix: string, reason: string): number {
    const changed = this.db
      .prepare(
        `UPDATE outbox SET state = 'cancelled', reason = ?, updated_at = ?
         WHERE thread_id = ? AND substr(idempotency_key, 1, length(?)) = ? AND state IN ('queued', 'draft')`,
      )
      .run(reason, this.deps.clock.now().toISOString(), threadId, keyPrefix, keyPrefix).changes;
    if (changed > 0) {
      this.notify();
      this.notifyFinished();
    }
    return changed;
  }

  /** What still waits to go out to this thread under this kind of key, written in the last hour, oldest first. */
  waitingTexts(threadId: string, keyPrefix: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT message_json FROM outbox WHERE thread_id = ? AND substr(idempotency_key, 1, length(?)) = ?
         AND state IN ('queued', 'draft') AND created_at > ? ORDER BY seq`,
      )
      .all(threadId, keyPrefix, keyPrefix, new Date(this.deps.clock.now().getTime() - 3_600_000).toISOString()) as { message_json: string }[];
    return rows.map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "").filter((t) => t !== "");
  }

  /** Withdraws everything these features still have waiting, everywhere or in these threads (they went back to drafting). Returns how many messages. */
  cancelFeatures(features: readonly string[], reason: string, threads?: readonly string[]): number {
    if (features.length === 0 || threads?.length === 0) return 0;
    const marks = (list: readonly string[]): string => list.map(() => "?").join(", ");
    const changed = this.db
      .prepare(`UPDATE outbox SET state = 'cancelled', reason = ?, updated_at = ? WHERE state = 'queued' AND feature IN (${marks(features)})${threads ? ` AND thread_id IN (${marks(threads)})` : ""}`)
      .run(reason, this.deps.clock.now().toISOString(), ...features, ...(threads ?? [])).changes;
    if (changed > 0) {
      this.notify();
      this.notifyFinished();
    }
    return changed;
  }

  /** Cancels what one feature's sends of one correlation still have waiting (a command taken back). Returns how many messages. */
  cancelCorrelation(correlationId: string, feature: string, reason: string): number {
    const changed = this.db
      .prepare("UPDATE outbox SET state = 'cancelled', reason = ?, updated_at = ? WHERE correlation_id = ? AND feature = ? AND state = 'queued'")
      .run(reason, this.deps.clock.now().toISOString(), correlationId, feature).changes;
    if (changed > 0) {
      this.notify();
      this.notifyFinished();
    }
    return changed;
  }

  /**
   * True when a message of the account's own in this thread may be the echo of an outbox send: its id is one the outbox
   * recorded as sent, or a message to the thread is being handed to the channel right now (its echo can arrive first).
   */
  mayBeOwnSend(threadId: string, msgId: string): boolean {
    return this.db
      .prepare("SELECT 1 FROM outbox WHERE thread_id = ? AND (state = 'sending' OR sent_msg_id = ?) LIMIT 1")
      .get(threadId, msgId) !== undefined;
  }

  /**
   * True while a question a person sent as him from the dashboard (`core-admin`) waits for its answer in this thread: it went
   * out after `since`, ends with a question mark, and he has said nothing in a conversation there since.
   */
  pageQuestionOpen(threadId: string, since: Date): boolean {
    const row = this.db
      .prepare("SELECT feature, message_json FROM outbox WHERE thread_id = ? AND state = 'sent' AND sent_at >= ? AND feature IN ('core-admin', 'core-pipeline') ORDER BY sent_at DESC, seq DESC LIMIT 1")
      .get(threadId, since.toISOString()) as { feature: string; message_json: string } | undefined;
    return row?.feature === "core-admin" && ((JSON.parse(row.message_json) as { text?: string }).text ?? "").trimEnd().endsWith("?");
  }

  /** What people sent as him from the dashboard since then, newest first, at most five. */
  sentFromDashboard(since: Date): { threadId: string; at: Date; text: string }[] {
    const rows = this.db
      .prepare("SELECT thread_id, sent_at, message_json FROM outbox WHERE feature = 'core-admin' AND state = 'sent' AND purpose = 'message' AND sent_at >= ? ORDER BY sent_at DESC, seq DESC LIMIT 5")
      .all(since.toISOString()) as { thread_id: string; sent_at: string; message_json: string }[];
    return rows.map((r) => ({ threadId: r.thread_id, at: new Date(r.sent_at), text: (JSON.parse(r.message_json) as { text?: string }).text ?? "" }));
  }

  /** What went out into these threads since then, the newest `max`, oldest first; `unseen`: Zalo showed it to nobody; `gone`: taken back. */
  sentInto(threadIds: readonly string[], since: Date, max = 3): { threadId: string; at: Date; text: string; unseen: boolean; gone: boolean }[] {
    const rows = this.db
      .prepare("SELECT thread_id, updated_at, message_json, reason FROM outbox WHERE thread_id IN (SELECT value FROM json_each(?)) AND purpose = 'message' AND (state = 'sent' OR reason = ?) AND updated_at >= ? ORDER BY updated_at DESC, seq DESC LIMIT ?")
      .all(JSON.stringify(threadIds), UNSEEN, since.toISOString(), max) as { thread_id: string; updated_at: string; message_json: string; reason: string | null }[];
    return rows.reverse().map((r) => ({ threadId: r.thread_id, at: new Date(r.updated_at), text: (JSON.parse(r.message_json) as { text?: string }).text ?? "", unseen: r.reason === UNSEEN, gone: r.reason === TAKEN_BACK }));
  }

  /** Zalo took this message of ours back. */
  tookBack(msgId: string): void {
    this.db.prepare("UPDATE outbox SET reason = ? WHERE sent_msg_id = ? AND state = 'sent'").run(TAKEN_BACK, msgId);
  }

  /** The features that wrote into this thread since then. */
  featuresIn(threadId: string, since: Date): string[] {
    const rows = this.db.prepare("SELECT DISTINCT feature FROM outbox WHERE thread_id = ? AND purpose = 'message' AND state IN ('sent', 'sent_unrecorded') AND sent_at >= ?").all(threadId, since.toISOString());
    return (rows as { feature: string }[]).map((r) => r.feature);
  }

  /** What features have already queued for this thread in answer to the message being processed. */
  saidFor(correlationId: string, threadId: string): string[] {
    const rows = this.db
      .prepare("SELECT message_json FROM outbox WHERE correlation_id = ? AND thread_id = ? AND purpose = 'message' AND state <> 'draft' AND feature <> 'core-pipeline' ORDER BY seq")
      .all(correlationId, threadId) as { message_json: string }[];
    return rows.map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "").filter((t) => t !== "");
  }

  /** Is this the last thing he said in the talk there? What a feature posts by itself is no part of the talk. */
  isLastSaid(threadId: string, msgId: string): boolean {
    const row = this.db.prepare("SELECT sent_msg_id FROM outbox WHERE thread_id = ? AND state = 'sent' AND purpose = 'message' AND feature = 'core-pipeline' ORDER BY sent_at DESC, seq DESC LIMIT 1").get(threadId) as { sent_msg_id: string | null } | undefined;
    return row?.sent_msg_id === msgId;
  }

  get(id: string): OutboxItem | undefined {
    const row = this.db.prepare("SELECT * FROM outbox WHERE id = ?").get(id) as Row | undefined;
    return row ? toItem(row) : undefined;
  }

  /** Items waiting to go out or going out now, in send order. */
  pending(): OutboxItem[] {
    return this.queryItems("SELECT * FROM outbox WHERE state IN ('queued', 'sending') ORDER BY priority, seq");
  }

  /** Called by the dispatcher. */
  queued(): OutboxItem[] {
    return this.queryItems("SELECT * FROM outbox WHERE state = 'queued' ORDER BY priority, seq");
  }

  /** Something was queued or cancelled; the dispatcher wakes up. Returns an unsubscribe function. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** An item reached a final state (sent, failed, skipped or cancelled). Unlike onChange this does not wake the dispatcher. */
  onFinished(fn: () => void): () => void {
    this.finishListeners.add(fn);
    return () => this.finishListeners.delete(fn);
  }

  /** Called by the dispatcher. `state` must be one of the finished states or "queued". */
  update(id: string, fields: { state?: OutboxState; reason?: string | null; attempts?: number; nextAttemptAt?: Date | null; lateEmitted?: boolean }): void {
    const sets: string[] = ["updated_at = ?"];
    const values: unknown[] = [this.deps.clock.now().toISOString()];
    if (fields.state !== undefined) { sets.push("state = ?"); values.push(fields.state); }
    if (fields.reason !== undefined) { sets.push("reason = ?"); values.push(fields.reason); }
    if (fields.attempts !== undefined) { sets.push("attempts = ?"); values.push(fields.attempts); }
    if (fields.nextAttemptAt !== undefined) { sets.push("next_attempt_at = ?"); values.push(fields.nextAttemptAt?.toISOString() ?? null); }
    if (fields.lateEmitted !== undefined) { sets.push("late_emitted = ?"); values.push(fields.lateEmitted ? 1 : 0); }
    this.db.prepare(`UPDATE outbox SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
    if (fields.state !== undefined && TERMINAL_STATES.includes(fields.state)) this.notifyFinished();
  }

  /** Called by the dispatcher: the channel accepted the message. Reactions pass no SentRef (the purpose marks them). */
  markSent(id: string, ref: SentRef | undefined, at: Date): void {
    this.db
      .prepare(
        `UPDATE outbox SET state = 'sent', reason = ?, sent_msg_id = ?, sent_cli_msg_id = ?, sent_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(ref?.pinned === false ? UNPINNED : null, ref?.msgId ?? null, ref?.cliMsgId ?? null, (ref?.at ?? at).toISOString(), this.deps.clock.now().toISOString(), id);
    this.notifyFinished();
  }

  /** Whether Zalo showed the last message that went into this thread to nobody. */
  lastUnseen(threadId: string): boolean {
    const last = this.db.prepare("SELECT reason FROM outbox WHERE thread_id = ? AND purpose = 'message' AND (state = 'sent' OR reason = ?) ORDER BY updated_at DESC, seq DESC LIMIT 1").get(threadId, UNSEEN) as { reason: string | null } | undefined;
    return last?.reason === UNSEEN;
  }

  /** State of the earlier parts of a split message: "pending", "broken" or "clear". */
  earlierParts(item: OutboxItem): "pending" | "broken" | "clear" {
    if (item.partIndex === 0) return "clear";
    const rows = this.db
      .prepare("SELECT state FROM outbox WHERE part_group = ? AND part_index < ?")
      .all(item.partGroup, item.partIndex) as { state: string }[];
    if (rows.some((r) => r.state === "failed" || r.state === "skipped" || r.state === "cancelled")) return "broken";
    return rows.some((r) => r.state === "queued" || r.state === "sending") ? "pending" : "clear";
  }

  /**
   * After a restart: a row left "sending" was being handed to the channel when the bot stopped, so nobody knows
   * whether it went out. It becomes "failed" with reason "uncertain delivery" (losing a message is better than
   * sending it twice), unless a SentRef was recorded, which means it went out. Returns the ids marked uncertain.
   */
  recoverInterrupted(): string[] {
    const stamp = this.deps.clock.now().toISOString();
    const recorded = this.db.prepare("UPDATE outbox SET state = 'sent', updated_at = ? WHERE state = 'sending' AND sent_msg_id IS NOT NULL").run(stamp).changes;
    const ids = (this.db.prepare("SELECT id FROM outbox WHERE state = 'sending'").all() as { id: string }[]).map((r) => r.id);
    this.db
      .prepare("UPDATE outbox SET state = 'failed', reason = 'uncertain delivery', updated_at = ? WHERE state = 'sending'")
      .run(stamp);
    if (recorded > 0 || ids.length > 0) this.notifyFinished();
    return ids;
  }

  private queryItems(sql: string): OutboxItem[] {
    return (this.db.prepare(sql).all() as Row[]).map(toItem);
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }

  private notifyFinished(): void {
    for (const fn of [...this.finishListeners]) fn();
  }
}
