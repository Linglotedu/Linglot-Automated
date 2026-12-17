import { randomUUID } from "node:crypto";
import type { Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import type { Directory } from "../directory/directory.js";
import type { OutgoingMessage } from "../channel/channel.js";
import type { EnqueueResult, Priority } from "../outbox/outbox.js";
import type { CoreEvents } from "../events/types.js";
import type { Logger } from "../log/logger.js";
import { currentCorrelationId, newCorrelationId, withCorrelation } from "../log/correlation.js";
import type { ActionCtx, AnyActionDef } from "./action.js";
import { AuditLog } from "./audit.js";
import type { ModeRegistry } from "./modes.js";
import { isPermitted } from "./permissions.js";
import { actorOf, type ActionResult, type ApproverSpec, type Requester } from "./types.js";

/** What the workflow engine (Task 16) provides: opens an approval and later vouches that it was approved. */
export interface AskPort {
  openApproval(o: {
    approver: ApproverSpec;
    textVi: string;
    continuation: { action: string; args: unknown; requester: Requester; reason: string };
    deadline?: Date;
  }): { id: string; code: string };
  isApproved(askId: string): boolean;
}

export type CommandInput = {
  action: string;
  args: unknown;
  requester: Requester;
  reason: string;
  /** Set by the workflow engine when an approval resolved: `bus.run({ ...continuation, confirmed: true, confirmedBy: { askId } })`. */
  confirmed?: boolean;
  confirmedBy?: { askId: string };
};

export type CommandStatus = "done" | "duplicate" | "denied" | "invalid" | "awaiting_confirmation" | "dropped" | "error";

export type CommandOutcome = {
  status: CommandStatus;
  result?: ActionResult;
  messageVi?: string;
  auditId: string;
  /** For awaiting_confirmation: the open approval. */
  askId?: string;
  askCode?: string;
};

export type BusDeps = {
  db: Db;
  clock: Pick<Clock, "now">;
  directory: Pick<Directory, "hasRole">;
  modes: Pick<ModeRegistry, "get">;
  outbox: { enqueue(m: OutgoingMessage, o: { priority: Priority; idempotencyKey: string; feature: string; correlationId: string }): EnqueueResult };
  events: { emit(key: "action.done", e: CoreEvents["action.done"]): Promise<void> };
  ask?: AskPort;
  log: Pick<Logger, "info" | "warn" | "error">;
};

type IdemRow = { kind: "real" | "shadow" | "pending"; outcome_json: string | null; ask_id: string | null };

export class CommandBus {
  private readonly actions = new Map<string, AnyActionDef>();
  private readonly audit: AuditLog;
  private readonly inflight = new Set<string>();

  constructor(private readonly deps: BusDeps) {
    this.audit = new AuditLog(deps.db);
  }

  register(a: AnyActionDef): void {
    if (this.actions.has(a.id)) throw new Error(`Action "${a.id}" is already registered`);
    this.actions.set(a.id, a);
  }

  /** Actions the requester may run (for the intent resolver's `allowed` list). */
  summaries(): { id: string; feature: string }[] {
    return [...this.actions.values()].map((a) => ({ id: a.id, feature: a.feature }));
  }

  /** Drops the open approval `askId` (rejected or expired) so the same command can be asked again. */
  releasePending(askId: string): void {
    this.deps.db.prepare("DELETE FROM idempotency WHERE kind = 'pending' AND ask_id = ?").run(askId);
  }

  run(cmd: CommandInput): Promise<CommandOutcome> {
    const correlationId = currentCorrelationId() ?? newCorrelationId();
    return withCorrelation(correlationId, () => this.execute(cmd, correlationId));
  }

  private async finish(
    cmd: CommandInput,
    correlationId: string,
    status: CommandStatus,
    extra: Partial<Omit<CommandOutcome, "status" | "auditId">> = {},
  ): Promise<CommandOutcome> {
    const auditId = randomUUID();
    const at = this.deps.clock.now();
    const outcome: CommandOutcome = { status, ...extra, auditId };
    try {
      this.audit.write({
        id: auditId, at, correlationId, actor: actorOf(cmd.requester), action: cmd.action, args: cmd.args, status,
        ...(extra.result !== undefined ? { result: extra.result } : {}), reason: cmd.reason,
      });
    } catch (err) {
      this.deps.log.error({ err, action: cmd.action }, "audit write failed");
    }
    await this.deps.events.emit("action.done", { id: auditId, action: cmd.action, requester: actorOf(cmd.requester), status, at });
    return outcome;
  }

  private async execute(cmd: CommandInput, correlationId: string): Promise<CommandOutcome> {
    const def = this.actions.get(cmd.action);
    if (!def) return this.finish(cmd, correlationId, "invalid", { messageVi: `Tôi chưa có thao tác "${cmd.action}".` });

    const parsed = def.args.safeParse(cmd.args);
    if (!parsed.success) {
      const where = parsed.error.issues.map((i) => i.path.join(".") || "(chung)").join(", ");
      return this.finish(cmd, correlationId, "invalid", { messageVi: `Thông tin chưa hợp lệ (${where}). Bạn kiểm tra lại giúp mình nhé.` });
    }
    const args: unknown = parsed.data;

    const classId = def.scope?.(args);
    if (!isPermitted(def.permission, cmd.requester, classId, this.deps.directory)) {
      return this.finish(cmd, correlationId, "denied", { messageVi: "Bạn chưa có quyền thực hiện việc này." });
    }

    const key = `${def.id}:${def.idempotencyKey(args)}`;
    if (this.inflight.has(key)) return this.finish(cmd, correlationId, "duplicate", { messageVi: "Việc này đang được xử lý." });
    this.inflight.add(key);
    try {
      return await this.guarded(cmd, def, args, classId, key, correlationId);
    } finally {
      this.inflight.delete(key);
    }
  }

  private idemRows(key: string): IdemRow[] {
    return this.deps.db.prepare("SELECT kind, outcome_json, ask_id FROM idempotency WHERE key = ?").all(key) as IdemRow[];
  }

  private async guarded(
    cmd: CommandInput,
    def: AnyActionDef,
    args: unknown,
    classId: string | undefined,
    key: string,
    correlationId: string,
  ): Promise<CommandOutcome> {
    const rows = this.idemRows(key);
    const real = rows.find((r) => r.kind === "real");
    const shadow = rows.find((r) => r.kind === "shadow");
    const pending = rows.find((r) => r.kind === "pending");

    if (real) {
      return this.finish(cmd, correlationId, "duplicate", { ...(real.outcome_json ? { result: JSON.parse(real.outcome_json) as ActionResult } : {}) });
    }

    let confirmed = false;
    if (cmd.confirmed) {
      const askId = cmd.confirmedBy?.askId;
      if (!askId || !this.deps.ask?.isApproved(askId) || pending?.ask_id !== askId) {
        return this.finish(cmd, correlationId, "denied", { messageVi: "Việc này chưa được duyệt." });
      }
      confirmed = true;
    } else if (pending) {
      return this.finish(cmd, correlationId, "awaiting_confirmation", {
        messageVi: "Việc này đang chờ duyệt.", ...(pending.ask_id ? { askId: pending.ask_id } : {}),
      });
    }

    const mode = this.deps.modes.get(def.feature);
    if (mode === "off") {
      if (pending) this.deleteRow(key, "pending");
      return this.finish(cmd, correlationId, "dropped", { messageVi: "Tính năng này đang tắt." });
    }
    if (mode === "shadow" && shadow) {
      return this.finish(cmd, correlationId, "duplicate", { ...(shadow.outcome_json ? { result: JSON.parse(shadow.outcome_json) as ActionResult } : {}) });
    }

    if (mode !== "shadow" && !confirmed) {
      const spec = this.approvalFor(def, args, mode === "confirm", classId);
      if (spec) return this.openApproval(cmd, def, args, key, spec, correlationId);
    }

    return this.execRun(cmd, def, args, key, mode, correlationId);
  }

  private approvalFor(def: AnyActionDef, args: unknown, confirmMode: boolean, classId: string | undefined): ApproverSpec | undefined {
    const forced = typeof def.requiresApproval === "function" ? def.requiresApproval(args) : def.requiresApproval;
    const spec = forced ?? (confirmMode ? (def.approver?.(args) ?? { role: "bql" }) : undefined);
    if (!spec) return undefined;
    return spec.ownClass && classId !== undefined && spec.classId === undefined ? { ...spec, classId } : spec;
  }

  private async openApproval(
    cmd: CommandInput,
    def: AnyActionDef,
    args: unknown,
    key: string,
    approver: ApproverSpec,
    correlationId: string,
  ): Promise<CommandOutcome> {
    if (!this.deps.ask) {
      this.deps.log.error({ action: def.id }, "approval needed but no ask port is wired");
      return this.finish(cmd, correlationId, "error", { messageVi: "Mình chưa thể xin duyệt lúc này." });
    }
    try {
      const ask = this.deps.ask.openApproval({
        approver,
        textVi: def.describeVi?.(args) ?? `Xác nhận thực hiện "${def.id}"?`,
        continuation: { action: cmd.action, args: cmd.args, requester: cmd.requester, reason: cmd.reason },
      });
      this.deps.db
        .prepare("INSERT OR REPLACE INTO idempotency (key, kind, outcome_json, ask_id, created_at) VALUES (?, 'pending', NULL, ?, ?)")
        .run(key, ask.id, this.deps.clock.now().toISOString());
      return this.finish(cmd, correlationId, "awaiting_confirmation", {
        messageVi: `Đang chờ duyệt (${ask.code}).`, askId: ask.id, askCode: ask.code,
      });
    } catch (err) {
      this.deps.log.error({ err, action: def.id }, "opening the approval failed");
      return this.finish(cmd, correlationId, "error", { messageVi: "Mình chưa thể xin duyệt lúc này." });
    }
  }

  private deleteRow(key: string, kind: string): void {
    this.deps.db.prepare("DELETE FROM idempotency WHERE key = ? AND kind = ?").run(key, kind);
  }

  private async execRun(
    cmd: CommandInput,
    def: AnyActionDef,
    args: unknown,
    key: string,
    mode: "shadow" | "confirm" | "auto",
    correlationId: string,
  ): Promise<CommandOutcome> {
    let sends = 0;
    const ctx: ActionCtx = {
      mode, requester: cmd.requester, correlationId, reason: cmd.reason, log: this.deps.log,
      send: (m, o) =>
        this.deps.outbox.enqueue(m, {
          priority: o?.priority ?? 1,
          idempotencyKey: o?.idempotencyKey ?? `${key}#${sends++}`,
          feature: def.feature,
          correlationId,
        }),
    };
    try {
      const result = await def.run(ctx, args);
      const kind = mode === "shadow" ? "shadow" : "real";
      const write = this.deps.db.transaction(() => {
        this.deleteRow(key, "pending");
        this.deps.db
          .prepare("INSERT OR REPLACE INTO idempotency (key, kind, outcome_json, ask_id, created_at) VALUES (?, ?, ?, NULL, ?)")
          .run(key, kind, JSON.stringify(result ?? null), this.deps.clock.now().toISOString());
      });
      write();
      return this.finish(cmd, correlationId, "done", { result, ...(result?.messageVi ? { messageVi: result.messageVi } : {}) });
    } catch (err) {
      this.deps.log.error({ err, action: def.id }, "action failed");
      this.deleteRow(key, "pending");
      return this.finish(cmd, correlationId, "error", { messageVi: "Có lỗi khi thực hiện, mình đã ghi lại để kiểm tra." });
    }
  }
}
