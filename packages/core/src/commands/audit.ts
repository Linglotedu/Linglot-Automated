import type { Db } from "../db/database.js";

export type AuditRow = {
  id: string;
  at: Date;
  correlationId: string;
  actor: string;
  action: string;
  args: unknown;
  status: string;
  result?: unknown;
  reason: string;
  /** The approval (ask id) that released this run, if any. */
  confirmedBy?: string;
};

type Row = { id: string; at: string; correlation_id: string; actor: string; action: string; args_json: string; status: string; result_json: string | null; reason: string; confirmed_by: string | null };

export class AuditLog {
  constructor(private readonly db: Db) {}

  write(r: AuditRow): void {
    this.db
      .prepare("INSERT INTO audit (id, at, correlation_id, actor, action, args_json, status, result_json, reason, confirmed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(r.id, r.at.toISOString(), r.correlationId, r.actor, r.action, safeJson(r.args), r.status, r.result === undefined ? null : safeJson(r.result), r.reason, r.confirmedBy ?? null);
  }

  list(filter: { action?: string; since?: Date; limit?: number } = {}): AuditRow[] {
    const where: string[] = [];
    const values: (string | number)[] = [];
    if (filter.action !== undefined) { where.push("action = ?"); values.push(filter.action); }
    if (filter.since !== undefined) { where.push("at >= ?"); values.push(filter.since.toISOString()); }
    const sql = `SELECT * FROM audit ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY at DESC, rowid DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...values, filter.limit ?? 200) as Row[]).map((r) => ({
      id: r.id, at: new Date(r.at), correlationId: r.correlation_id, actor: r.actor, action: r.action,
      args: JSON.parse(r.args_json) as unknown, status: r.status,
      ...(r.result_json !== null ? { result: JSON.parse(r.result_json) as unknown } : {}), reason: r.reason,
      ...(r.confirmed_by !== null ? { confirmedBy: r.confirmed_by } : {}),
    }));
  }
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v ?? null) ?? "null";
  } catch {
    return JSON.stringify({ unserializable: true });
  }
}
