import type { Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import type { IncomingEvent, SentRef, ThreadKind } from "../channel/channel.js";

export type ArchivedMessage = {
  msgId: string;
  threadId: string;
  threadKind: ThreadKind;
  kind: string;
  direction: "in" | "out" | "self";
  senderId: string;
  senderName: string;
  text: string | null;
  attachmentCount: number;
  outboxId: string | null;
  at: Date;
};

type Row = {
  msg_id: string; thread_id: string; thread_kind: string; kind: string; direction: string;
  sender_id: string; sender_name: string; text: string | null; attachment_count: number;
  outbox_id: string | null; at: string;
};

const DAY_MS = 86_400_000;

export class Archive {
  constructor(private readonly db: Db, private readonly clock: Pick<Clock, "now">) {}

  /**
   * Stores an incoming event. Returns false when the message id was already archived (a replay).
   * With `storeText: false` the text is not stored and attachments are kept only as a count.
   */
  record(e: IncomingEvent, opts: { storeText: boolean }): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO messages
           (msg_id, thread_id, thread_kind, kind, direction, sender_id, sender_name, text, attachment_count, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(msg_id) DO NOTHING`,
      )
      .run(
        e.msgId, e.threadId, e.threadKind, e.kind, e.fromSelf ? "self" : "in", e.senderId, e.senderName,
        opts.storeText ? (e.text ?? null) : null, e.attachments.length, e.at.toISOString(),
      );
    return result.changes > 0;
  }

  /** The sending of his that has this number in Zalo (one with several pictures has several): its id in the outbox. Not what people type on the account. */
  sendingOf(msgId: string): string | undefined {
    return (this.db.prepare("SELECT outbox_id AS id FROM messages WHERE msg_id = ? AND direction = 'out'").get(msgId) as { id: string | null } | undefined)?.id ?? undefined;
  }

  has(msgId: string): boolean {
    return this.db.prepare("SELECT 1 FROM messages WHERE msg_id = ?").get(msgId) !== undefined;
  }

  /**
   * Stores a message the outbox sent. If the self-listen echo was archived first, the row is upgraded
   * to 'out' and linked to the outbox entry. Text is stored only when `storeText` is true.
   */
  recordSent(
    m: { threadId: string; threadKind: ThreadKind; text?: string; attachmentCount: number; sentRef: SentRef; outboxId: string },
    opts: { storeText: boolean },
  ): void {
    this.db
      .prepare(
        `INSERT INTO messages
           (msg_id, thread_id, thread_kind, kind, direction, sender_id, text, attachment_count, outbox_id, at)
         VALUES (?, ?, ?, 'message', 'out', 'self', ?, ?, ?, ?)
         ON CONFLICT(msg_id) DO UPDATE SET
           direction = 'out', outbox_id = excluded.outbox_id, text = excluded.text,
           attachment_count = excluded.attachment_count`,
      )
      .run(
        m.sentRef.msgId, m.threadId, m.threadKind, opts.storeText ? (m.text ?? null) : null,
        m.attachmentCount, m.outboxId, m.sentRef.at.toISOString(),
      );
  }

  /**
   * What one person wrote in a thread: their latest stored texts (none where the consent rules kept no text) and how many
   * attachments they sent in all.
   */
  memberActivity(threadId: string, senderId: string, limit = 30): { texts: string[]; attachments: number } {
    const texts = (
      this.db
        .prepare("SELECT text FROM messages WHERE thread_id = ? AND sender_id = ? AND direction = 'in' AND text IS NOT NULL ORDER BY at DESC LIMIT ?")
        .all(threadId, senderId, limit) as { text: string }[]
    ).map((r) => r.text);
    const n = this.db
      .prepare("SELECT COALESCE(SUM(attachment_count), 0) AS n FROM messages WHERE thread_id = ? AND sender_id = ? AND direction = 'in'")
      .get(threadId, senderId) as { n: number };
    return { texts, attachments: n.n };
  }

  listThread(threadId: string, since: Date): ArchivedMessage[] {
    return this.toMessages(this.db.prepare("SELECT * FROM messages WHERE thread_id = ? AND at >= ? ORDER BY at, id").all(threadId, since.toISOString()) as Row[]);
  }

  /** The last `limit` messages of a thread since `since`, oldest first (reactions and group events left out). */
  recent(threadId: string, limit: number, since: Date): ArchivedMessage[] {
    const rows = this.db
      .prepare("SELECT * FROM messages WHERE thread_id = ? AND kind = 'message' AND at >= ? ORDER BY at DESC, id DESC LIMIT ?")
      .all(threadId, since.toISOString(), limit) as Row[];
    return this.toMessages(rows.reverse());
  }

  /**
   * What this person wrote to him last in the other chat they wrote in last, oldest first: only what he answered or acted on, for talk among
   * themselves is not his to carry. Empty when there is none since then, or that chat's words are not kept.
   */
  elsewhere(senderId: string, except: string, since: Date, limit: number): string[] {
    const own = "FROM messages WHERE sender_id = ? AND at >= ? AND direction = 'in' AND kind = 'message' AND text <> '' AND msg_id IN (SELECT msg_id FROM intent_log WHERE at >= ? AND outcome <> 'silent')";
    const last = this.db.prepare(`SELECT thread_id ${own} AND thread_id <> ? ORDER BY at DESC LIMIT 1`).get(senderId, since.toISOString(), since.toISOString(), except) as { thread_id: string } | undefined;
    if (last === undefined) return [];
    return (this.db.prepare(`SELECT text ${own} AND thread_id = ? ORDER BY at DESC, id DESC LIMIT ?`).all(senderId, since.toISOString(), since.toISOString(), last.thread_id, limit) as { text: string }[]).map((r) => r.text).reverse();
  }

  private toMessages(rows: Row[]): ArchivedMessage[] {
    return rows.map((r) => ({
      msgId: r.msg_id,
      threadId: r.thread_id,
      threadKind: r.thread_kind as ThreadKind,
      kind: r.kind,
      direction: r.direction as ArchivedMessage["direction"],
      senderId: r.sender_id,
      senderName: r.sender_name,
      text: r.text,
      attachmentCount: r.attachment_count,
      outboxId: r.outbox_id,
      at: new Date(r.at),
    }));
  }

  /** Time of the latest message someone else wrote in the thread (the limiter's quiet-hours exemption). */
  lastIncomingAt(threadId: string): Date | undefined {
    const row = this.db
      .prepare("SELECT MAX(at) AS at FROM messages WHERE thread_id = ? AND direction = 'in'")
      .get(threadId) as { at: string | null };
    return row.at ? new Date(row.at) : undefined;
  }

  /**
   * When the person behind the account last typed in this thread: the newest of the account's own messages that the
   * outbox did not send (direction 'self', kind 'message': its own reactions do not count; a send of the outbox is
   * upgraded to 'out' when it is recorded).
   */
  lastTypedByAccount(threadId: string): Date | undefined {
    const row = this.db
      .prepare("SELECT MAX(at) AS at FROM messages WHERE thread_id = ? AND direction = 'self' AND kind = 'message' AND outbox_id IS NULL")
      .get(threadId) as { at: string | null };
    return row.at ? new Date(row.at) : undefined;
  }

  /** When the outbox last sent a message in this thread (direction 'out': the account spoke there). */
  lastSentByAccount(threadId: string): Date | undefined {
    const row = this.db
      .prepare("SELECT MAX(at) AS at FROM messages WHERE thread_id = ? AND direction = 'out' AND kind = 'message'")
      .get(threadId) as { at: string | null };
    return row.at ? new Date(row.at) : undefined;
  }

  /** Deletes rows older than `days` days. Returns how many. */
  purgeOlderThan(days: number): number {
    const cutoff = new Date(this.clock.now().getTime() - days * DAY_MS).toISOString();
    return this.db.prepare("DELETE FROM messages WHERE at < ?").run(cutoff).changes;
  }
}
