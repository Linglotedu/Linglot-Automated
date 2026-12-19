import type { Db } from "../db/database.js";
import type { Directory } from "../directory/directory.js";
import type { MessageRef, OutgoingMessage } from "../channel/channel.js";
import { vnDate, vnParts } from "../time/vn-time.js";

export type DraftItem = {
  id: string;
  threadId: string;
  feature: string;
  message: OutgoingMessage;
  /** Set for a drafted reaction (the message then only names the thread). */
  reaction?: { ref: MessageRef; emoji: string };
  idempotencyKey: string;
  correlationId: string;
  createdAt: Date;
};

type DraftRow = {
  id: string; thread_id: string; feature: string; message_json: string; reaction_json: string | null; idempotency_key: string; correlation_id: string; created_at: string;
};

/** What shadow-mode features would have sent. Read-only: drafts are never dispatched. */
export class Drafts {
  constructor(private readonly db: Db, private readonly deps: { directory: Pick<Directory, "group"> }) {}

  list(filter: { feature?: string; since?: Date } = {}): DraftItem[] {
    const where = ["state = 'draft'"];
    const values: string[] = [];
    if (filter.feature !== undefined) { where.push("feature = ?"); values.push(filter.feature); }
    if (filter.since !== undefined) { where.push("created_at >= ?"); values.push(filter.since.toISOString()); }
    const rows = this.db
      .prepare(
        `SELECT id, thread_id, feature, message_json, reaction_json, idempotency_key, correlation_id, created_at
         FROM outbox WHERE ${where.join(" AND ")} ORDER BY seq`,
      )
      .all(...values) as DraftRow[];
    return rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      feature: r.feature,
      message: JSON.parse(r.message_json) as OutgoingMessage,
      ...(r.reaction_json ? { reaction: JSON.parse(r.reaction_json) as { ref: MessageRef; emoji: string } } : {}),
      idempotencyKey: r.idempotency_key,
      correlationId: r.correlation_id,
      createdAt: new Date(r.created_at),
    }));
  }

  /** Counts of the drafts made on one Vietnam calendar day (the day `date` falls on), by feature and by class ("?" when unknown). */
  summaryForDay(date: Date): { byFeature: Record<string, number>; byClass: Record<string, number> } {
    const p = vnParts(date);
    const from = vnDate(p.y, p.m, p.d);
    const to = vnDate(p.y, p.m, p.d + 1);
    const byFeature: Record<string, number> = {};
    const byClass: Record<string, number> = {};
    for (const d of this.list({ since: from })) {
      if (d.createdAt.getTime() >= to.getTime()) continue;
      byFeature[d.feature] = (byFeature[d.feature] ?? 0) + 1;
      const classId = this.deps.directory.group(d.threadId)?.classId ?? "?";
      byClass[classId] = (byClass[classId] ?? 0) + 1;
    }
    return { byFeature, byClass };
  }
}
