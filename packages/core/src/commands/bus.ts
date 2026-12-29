import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type { Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import type { Directory } from "../directory/directory.js";
import type { AttachmentRef, OutgoingMessage } from "../channel/channel.js";
import type { MainClearance } from "../outbox/gate.js";
import type { EnqueueResult, Priority } from "../outbox/outbox.js";
import type { CoreEvents } from "../events/types.js";
import type { Logger } from "../log/logger.js";
import { currentCorrelationId, newCorrelationId, withCorrelation } from "../log/correlation.js";
import type { ActionCtx, ActionView, AnyActionDef } from "./action.js";
import { AuditLog } from "./audit.js";
import type { Bi } from "../i18n/lang.js";
import type { ModeRegistry } from "./modes.js";
import { isPermitted, mayAttempt, type ClassScopes } from "./permissions.js";
import { reachOf } from "./access.js";
import { actorOf, type ActionInfo, type ActionResult, type ActionSummary, type ApproverSpec, type Requester, type Shown } from "./types.js";

/** What the workflow engine provides: opens an approval and later vouches that it was approved. */
export interface AskPort {
  openApproval(o: {
    approver: ApproverSpec;
    textVi: string;
    textEn?: string;
    continuation: { action: string; args: unknown; requester: Requester; reason: string };
    deadline?: Date;
    shows?: Shown;
  }): { id: string; code: string };
  isApproved(askId: string): boolean;
  /** Could this person give the approval themselves? */
  mayApprove?(approver: ApproverSpec, zaloId: string, threadId: string): boolean;
  /** The Zalo id of whoever approved `askId`, when known. */
  approverOf?(askId: string): string | undefined;
  /** Takes an open approval back without an answer; nothing runs. */
  withdraw?(askId: string): boolean;
}

/** Whose yes the running command carries, for the commands it runs itself (`CommandInput.agreed`). */
const agreedBy = new AsyncLocalStorage<string>();
/** Inside a tool whose effect stays inside the centre: what it runs stores for real too, whatever the mode. */
const staysInside = new AsyncLocalStorage<boolean>();

/** The feature whose running command a person asked for and said yes to; undefined while nothing of the kind runs. */
const askedOf = new AsyncLocalStorage<string | undefined>();
/** True inside a command of `feature` that a person agreed to: what it does and sends is real, also while the feature only drafts what it does by itself. */
export const isAsked = (feature: string): boolean => askedOf.getStore() === feature;

export type CommandInput = {
  action: string;
  args: unknown;
  requester: Requester;
  reason: string;
  /** Set by the workflow engine when an approval resolved: `bus.run({ ...continuation, confirmed: true, confirmedBy: { askId } })`. */
  confirmed?: boolean;
  confirmedBy?: { askId: string };
  /**
   * This person was just asked in the conversation, with the exact target and words, and said yes. Whoever could give the
   * approval has given it: nobody is asked twice. Holds for what the action runs itself on their behalf.
   */
  agreed?: boolean;
  /** A new question of its own: a yes given earlier, to the command that runs this one, is no yes to it. */
  ownQuestion?: boolean;
  /** The photos and files the person's message is about (`ActionCtx.attachments`). */
  attachments?: AttachmentRef[];
  /** What of his it replies to (`ActionCtx.repliesTo`). */
  repliesTo?: string;
  /** What they wrote (`ActionCtx.words`). */
  words?: string;
};

type CommandStatus = "done" | "duplicate" | "denied" | "invalid" | "awaiting_confirmation" | "dropped" | "error";

export type CommandOutcome = {
  status: CommandStatus;
  result?: ActionResult;
  messageVi?: string;
  messageEn?: string;
  auditId: string;
  /** For awaiting_confirmation: the open approval. */
  askId?: string;
  askCode?: string;
  /** The threads the action wrote to itself while it ran (drafts in shadow mode do not count): whoever it already told needs no second message. */
  sentTo?: string[];
};

type BusDeps = {
  db: Db;
  clock: Pick<Clock, "now">;
  directory: Pick<Directory, "hasRole" | "rolesOf">;
  /** Grant scopes wider than a class that cover it (the pack's levels), for plain `role:x` rules. */
  classScopes?: ClassScopes;
  modes: Pick<ModeRegistry, "get">;
  outbox: { enqueue(m: OutgoingMessage, o: { priority: Priority; idempotencyKey: string; feature: string; correlationId: string; forceDraft?: boolean; asked?: boolean; cleared?: MainClearance }): EnqueueResult; cancelCorrelation?(correlationId: string, feature: string, reason: string): number };
  events: { emit(key: "action.done", e: CoreEvents["action.done"]): Promise<void> };
  ask?: AskPort;
  /** What an approval text may read (the plugin host adds the feature's templates). Without it the view is empty. */
  view?: () => Omit<ActionView, "templates">;
  /** How long an approval stays open. Default 24 (setting `commands.approvalHours`). */
  approvalHours?: () => number;
  log: Pick<Logger, "info" | "warn" | "error">;
};

/** A reply in both languages, as a command outcome carries it. */
const CANNOT_ASK: Bi = { vi: "{{Me}} chưa thể xin duyệt lúc này.", en: "I cannot ask for approval right now." };
const say = (b: Bi): { messageVi: string; messageEn: string } => ({ messageVi: b.vi, messageEn: b.en });

type IdemRow = { kind: "real" | "shadow" | "pending"; outcome_json: string | null; ask_id: string | null };

export class CommandBus {
  private readonly actions = new Map<string, AnyActionDef>();
  private readonly audit: AuditLog;
  private readonly inflight = new Set<string>();

  /** Set by the plugin host: the templates of a feature, for its approval texts. */
  templatesOf: ((feature: string) => ActionView["templates"] | undefined) | undefined;

  constructor(private readonly deps: BusDeps) {
    this.audit = new AuditLog(deps.db);
  }

  unregister(id: string): void {
    this.actions.delete(id);
  }

  has(id: string): boolean {
    return this.actions.has(id);
  }

  register(a: AnyActionDef): void {
    // Anyone may attempt an "everyone" action, so it must be a reply with no side effects and no approval of its own.
    if (a.permission.includes("everyone") && (a.requiresApproval !== undefined || a.noConfirm !== true)) {
      throw new Error(`Action "${a.id}" has permission "everyone", so it must set noConfirm and may not require approval`);
    }
    // An approval is read in both languages: an action that describes itself does so in Vietnamese and English.
    if ((a.describeVi === undefined) !== (a.describeEn === undefined)) {
      throw new Error(`Action "${a.id}" must give describeVi and describeEn together`);
    }
    // Family tools never show a read-back, a suggestion or an approval in front of families.
    if (a.family !== undefined) {
      if (a.noConfirm !== true || a.requiresApproval !== undefined) throw new Error(`Family action "${a.id}" must set noConfirm and may not require approval`);
      if (a.family === "read" && a.readOnly !== true) throw new Error(`Family read "${a.id}" must be readOnly`);
      if (!["read", "thread"].includes(reachOf(a))) throw new Error(`Family action "${a.id}" may reach no further than its thread`);
    }
    if (a.bookkeeping === true && (a.noConfirm !== true || a.requiresApproval !== undefined)) throw new Error(`Action "${a.id}": bookkeeping must set noConfirm and may not require approval`);
    if (a.classWide === true && a.family !== "read") throw new Error(`Action "${a.id}": classWide is for family reads only`);
    if (a.quietInThread === true && reachOf(a) !== "thread") throw new Error(`Action "${a.id}": quietInThread needs reach "thread"`);
    if (this.actions.has(a.id)) throw new Error(`Action "${a.id}" is already registered`);
    this.actions.set(a.id, a);
  }

  /** Actions this requester might be allowed to run (the conversation's tools and the guide are built from these). Own-class rules are judged without a class; `run` decides for real. */
  summaries(requester: Requester): ActionSummary[] {
    return [...this.actions.values()]
      .filter((a) => a.internal !== true && mayAttempt(a.permission, requester, this.deps.directory))
      .map((a) => ({
        id: a.id, feature: a.feature, ...(a.hiddenFromHelp ? { hidden: true } : {}), ...(a.addressedOnly ? { addressedOnly: true } : {}), ...(a.noConfirm ? { noConfirm: true } : {}),
        ...(a.readOnly ? { readOnly: true } : {}), reach: reachOf(a),
        ...(a.family ? { family: a.family } : {}), ...(a.classWide ? { classWide: true } : {}), ...(a.quietInThread ? { quietInThread: true } : {}), ...(a.outsider ? { outsider: true } : {}),
      }));
  }

  /** What the conversation may read about an action: its argument schema and how it describes itself. Never for an internal step. */
  info(id: string): ActionInfo | undefined {
    const a = this.actions.get(id);
    if (!a || a.internal === true) return undefined;
    return {
      id: a.id, args: a.args, ...(a.description ? { description: a.description } : {}), ...(a.readOnly ? { readOnly: true } : {}),
      ...(a.noConfirm ? { noConfirm: true } : {}), ...(a.takesLong ? { takesLong: true } : {}), ...(a.verbatim ? { verbatim: [...a.verbatim] } : {}),
      ...(a.opens ? { opens: a.opens } : {}), ...(a.onlyWhenTold ? { onlyWhenTold: true } : {}), ...(a.examples?.length ? { examples: [...a.examples] } : {}),
      ...(a.requiresApproval !== undefined ? { needsApproval: true } : {}), ...(a.family ? { family: a.family } : {}), ...(a.asksFirst ? { asksFirst: true } : {}), ...(a.answersUs ? { answersUs: true } : {}), ...(a.bookkeeping ? { bookkeeping: true } : {}),
      ...(a.prepare ? { prepare: (args: unknown): Promise<void> => (a.prepare as (x: unknown) => Promise<void>)(args) } : {}),
      ...(a.cannot ? { cannot: (args: unknown): string | undefined => (a.cannot as (x: unknown) => string | undefined)(args) } : {}),
      ...(a.readBack ? { readBack: (args: unknown, asker?: Requester): Bi | undefined => (a.readBack as (x: unknown, feature?: unknown, asker?: Requester) => Bi | undefined)(args, undefined, asker) } : {}),
    };
  }

  /** Drops the open approval `askId` (rejected or expired) so the same command can be asked again. */
  releasePending(askId: string): void {
    this.deps.db.prepare("DELETE FROM idempotency WHERE kind = 'pending' AND ask_id = ?").run(askId);
  }

  /** What "sửa: …" makes of a waiting command's arguments (`ActionDef.revise`); undefined when the action has no text to change. */
  revised(cmd: Pick<CommandInput, "action" | "args">, edit: string): unknown {
    const def = this.actions.get(cmd.action);
    const parsed = def?.revise ? def.args.safeParse(cmd.args) : undefined;
    if (!def?.revise || parsed?.success !== true) return undefined;
    return def.revise(parsed.data, edit);
  }

  /** True when "sửa: …" means something for this action. */
  revisable(action: string): boolean {
    return this.actions.get(action)?.revise !== undefined;
  }

  /** The owner approves what somebody else refused: the approval is held again, so the confirmed command may run. */
  reopenPending(askId: string, cmd: Pick<CommandInput, "action" | "args" | "requester">): void {
    const def = this.actions.get(cmd.action);
    const parsed = def?.args.safeParse(cmd.args);
    if (!def || parsed?.success !== true) return;
    const now = this.deps.clock.now();
    this.holdPending(`${def.id}:${def.idempotencyKey(parsed.data)}`, this.contentHash(def, parsed.data, cmd.requester), new Date(now.getTime() + 3_600_000), askId, now);
  }

  /** The owner refuses what somebody else approved: cancels what that run still has waiting in the outbox. Returns how many messages. */
  takeBack(askId: string): number {
    const runs = this.deps.db.prepare("SELECT DISTINCT correlation_id AS c, action FROM audit WHERE confirmed_by = ? AND status = 'done'").all(askId) as { c: string; action: string }[];
    return runs.reduce((n, r) => {
      const feature = this.actions.get(r.action)?.feature;
      return feature === undefined ? n : n + (this.deps.outbox.cancelCorrelation?.(r.c, feature, `taken back by the owner (ask ${askId})`) ?? 0);
    }, 0);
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
        ...(cmd.confirmedBy ? { confirmedBy: cmd.confirmedBy.askId } : {}),
      });
    } catch (err) {
      this.deps.log.error({ err, action: cmd.action }, "audit write failed");
    }
    try {
      await this.deps.events.emit("action.done", { id: auditId, action: cmd.action, requester: actorOf(cmd.requester), status, at });
    } catch (err) {
      this.deps.log.error({ err, action: cmd.action }, "action.done emit failed");
    }
    return outcome;
  }

  private async execute(cmd: CommandInput, correlationId: string): Promise<CommandOutcome> {
    const def = this.actions.get(cmd.action);
    if (!def) {
      // The action's feature may load again (next start, a fixed update): an approval already given stays open
      // until its deadline, so the approved command can still run once it is back.
      return this.finish(cmd, correlationId, "invalid", say({ vi: `Tôi chưa có thao tác "${cmd.action}".`, en: `There is no action "${cmd.action}".` }));
    }

    const parsed = def.args.safeParse(cmd.args);
    if (!parsed.success) {
      const where = parsed.error.issues.map((i) => i.path.join(".") || "(chung)").join(", ");
      return this.failBeforeRun(cmd, correlationId, "invalid", { vi: `Thông tin chưa hợp lệ (${where}). Bạn kiểm tra lại giúp {{me}} nhé.`, en: `Some details are not valid (${where}). Please check them.` });
    }
    const args: unknown = parsed.data;

    const classId = def.scope?.(args);
    if (!isPermitted(def.permission, cmd.requester, classId, this.deps.directory, this.deps.classScopes)) {
      return this.failBeforeRun(cmd, correlationId, "denied", { vi: "Dạ việc này {{me}} chưa làm theo lời {{you}} được ạ. {{You}} nhờ anh chị quản lý giúp {{me}} nhé.", en: "Sorry, I cannot do this one for you. Please ask someone in the management." });
    }

    const key = `${def.id}:${def.idempotencyKey(args)}`;
    if (this.inflight.has(key)) return this.finish(cmd, correlationId, "duplicate", say({ vi: "Việc này đang được xử lý.", en: "This is already being handled." }));
    this.inflight.add(key);
    try {
      return await this.guarded(cmd, def, args, classId, key, correlationId);
    } finally {
      this.inflight.delete(key);
    }
  }

  /** A confirmed command that cannot even start must not leave its approval pending for ever. */
  private failBeforeRun(cmd: CommandInput, correlationId: string, status: "invalid" | "denied", message: Bi): Promise<CommandOutcome> {
    if (cmd.confirmed && cmd.confirmedBy) this.releasePending(cmd.confirmedBy.askId);
    return this.finish(cmd, correlationId, status, say(message));
  }

  private contentHash(def: AnyActionDef, args: unknown, who: Requester): string {
    const identity = who.kind === "person" ? { kind: who.kind, zaloId: who.zaloId } : { kind: who.kind };
    return createHash("sha256").update(canonicalJson({ action: def.id, args, requester: identity })).digest("hex");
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
    const now = this.deps.clock.now();
    let rows = this.idemRows(key);
    const stale = rows.find((r) => r.kind === "pending" && pendingInfo(r).deadline.getTime() <= now.getTime());
    if (stale) {
      this.deleteRow(key, "pending");
      this.deps.log.warn({ action: def.id }, "stale approval removed");
      rows = rows.filter((r) => r !== stale);
    }
    const real = rows.find((r) => r.kind === "real");
    const shadow = rows.find((r) => r.kind === "shadow");
    const pending = rows.find((r) => r.kind === "pending");

    if (real) return this.duplicate(cmd, correlationId, real);

    if (cmd.confirmed) {
      const askId = cmd.confirmedBy?.askId;
      if (!askId || !this.deps.ask?.isApproved(askId) || pending?.ask_id !== askId) {
        return this.finish(cmd, correlationId, "denied", say({ vi: "Việc này chưa được duyệt.", en: "This has not been approved." }));
      }
      if (pendingInfo(pending).hash !== this.contentHash(def, args, cmd.requester)) {
        return this.finish(cmd, correlationId, "denied", say({ vi: "Nội dung khác với bản đã duyệt", en: "The content differs from what was approved" }));
      }
    } else if (pending) {
      return this.finish(cmd, correlationId, "awaiting_confirmation", {
        ...say({ vi: "Việc này đang chờ duyệt.", en: "This is waiting for approval." }), ...(pending.ask_id ? { askId: pending.ask_id } : {}),
      });
    }

    // Trial mode holds back messages, never what somebody told him: a tool whose effect stays inside (`bookkeeping`), and
    // whatever it runs itself, really stores in every mode. Its messages stay drafts, for the outbox goes by the feature's mode.
    const configured = this.deps.modes.get(def.feature);
    const inside = def.bookkeeping === true || staysInside.getStore() === true;
    // Nor what a person was asked and said yes to: that one thing really happens. What he does by himself stays a draft.
    const person = cmd.requester.kind === "person" ? cmd.requester : undefined;
    const said = person !== undefined && cmd.ownQuestion !== true && (cmd.agreed === true || agreedBy.getStore() === person.zaloId);
    const asked = said || cmd.confirmed === true;
    const mode = configured === "shadow" && (inside || asked) ? "auto" : configured;
    if (mode === "off") {
      this.deleteRow(key, "pending");
      return this.finish(cmd, correlationId, "dropped", say({ vi: "Tính năng này đang tắt.", en: "This feature is switched off." }));
    }
    if (mode === "shadow" && shadow) return this.duplicate(cmd, correlationId, shadow);

    if (mode !== "shadow" && !cmd.confirmed) {
      const spec = this.approvalFor(def, args, mode === "confirm", classId);
      if (spec === "unresolvable") {
        this.deps.log.error({ action: def.id }, "approver needs a class but the action has no scope");
        return this.finish(cmd, correlationId, "error", say({ vi: "{{Me}} chưa xác định được người duyệt.", en: "I could not work out who should approve this." }));
      }
      if (spec && !(said && this.deps.ask?.mayApprove?.(spec, person.zaloId, person.threadId) === true)) {
        const opened = await this.openApproval(cmd, def, args, key, spec, correlationId);
        if (opened !== undefined) return opened;
      }
    }

    const run = (): Promise<CommandOutcome> => askedOf.run(asked ? def.feature : undefined, () => this.execRun(cmd, def, args, key, mode, correlationId));
    const stays = (): Promise<CommandOutcome> => (inside ? staysInside.run(true, run) : run());
    return cmd.agreed === true && cmd.requester.kind === "person" ? agreedBy.run(cmd.requester.zaloId, stays) : stays();
  }

  /** It already ran: the same result again. */
  private duplicate(cmd: CommandInput, correlationId: string, row: IdemRow): Promise<CommandOutcome> {
    return this.finish(cmd, correlationId, "duplicate", row.outcome_json ? { result: JSON.parse(row.outcome_json) as ActionResult } : {});
  }

  private approvalFor(def: AnyActionDef, args: unknown, confirmMode: boolean, classId: string | undefined): ApproverSpec | "unresolvable" | undefined {
    const forced = typeof def.requiresApproval === "function" ? def.requiresApproval(args) : def.requiresApproval;
    const spec = forced ?? (confirmMode && !def.noConfirm ? (def.approver?.(args) ?? { role: "bql" }) : undefined);
    if (!spec) return undefined;
    if (!spec.ownClass) return spec;
    const cls = spec.classId ?? classId;
    return cls === undefined ? "unresolvable" : { ...spec, classId: cls };
  }

  /** Undefined: the action's own question finds nothing to ask about, so there is nothing to approve either; it runs, changes nothing and says why. */
  private async openApproval(
    cmd: CommandInput,
    def: AnyActionDef,
    args: unknown,
    key: string,
    approver: ApproverSpec,
    correlationId: string,
  ): Promise<CommandOutcome | undefined> {
    if (!this.deps.ask) {
      this.deps.log.error({ action: def.id }, "approval needed but no ask port is wired");
      return this.finish(cmd, correlationId, "error", say(CANNOT_ASK));
    }
    try {
      const now = this.deps.clock.now();
      const deadline = new Date(now.getTime() + (this.deps.approvalHours?.() ?? 24) * 3_600_000);
      const own = def.readBack?.(args, undefined, cmd.requester);
      if (def.readBack !== undefined && own === undefined) return undefined;
      const ask = this.deps.ask.openApproval({
        approver,
        textVi: own?.vi ?? def.describeVi?.(args, this.viewFor(def)) ?? `Xác nhận thực hiện "${def.id}"?`,
        textEn: own?.en ?? def.describeEn?.(args, this.viewFor(def)) ?? `Confirm running "${def.id}"?`,
        continuation: { action: cmd.action, args: cmd.args, requester: cmd.requester, reason: cmd.reason },
        deadline,
        ...(def.shows ? { shows: def.shows(args) } : {}),
      });
      this.holdPending(key, this.contentHash(def, args, cmd.requester), deadline, ask.id, now);
      return this.finish(cmd, correlationId, "awaiting_confirmation", {
        ...say({ vi: `Đang chờ duyệt (${ask.code}).`, en: `Waiting for approval (${ask.code}).` }), askId: ask.id, askCode: ask.code,
      });
    } catch (err) {
      this.deps.log.error({ err, action: def.id }, "opening the approval failed");
      return this.finish(cmd, correlationId, "error", say(CANNOT_ASK));
    }
  }

  private viewFor(def: AnyActionDef): ActionView {
    const base = this.deps.view?.() ?? {
      directory: { group: () => null, activeGroups: () => [] }, pinned: () => ({}),
      settings: { effective: (): never => { throw new Error("No settings view is wired"); } }, now: () => this.deps.clock.now(),
    };
    const none = (): never => {
      throw new Error("No templates view is wired");
    };
    const own = this.templatesOf?.(def.feature) ?? { render: none, both: none };
    return { ...base, templates: own };
  }

  /** An approval is open for this key: the confirmed command must have the same content. */
  private holdPending(key: string, hash: string, deadline: Date, askId: string, now: Date): void {
    this.storeRow(key, "pending", { hash, deadline: deadline.toISOString() }, askId, now);
  }

  private storeRow(key: string, kind: IdemRow["kind"], outcome: unknown, askId: string | null, at: Date): void {
    this.deps.db
      .prepare("INSERT OR REPLACE INTO idempotency (key, kind, outcome_json, ask_id, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(key, kind, JSON.stringify(outcome), askId, at.toISOString());
  }

  private deleteRow(key: string, kind: IdemRow["kind"]): void {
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
    // An approval by the management covers what the approved action posts in a class's main group; a teacher's does not.
    const approvedBy = cmd.confirmedBy ? this.deps.ask?.approverOf?.(cmd.confirmedBy.askId) : undefined;
    const who = cmd.requester.kind === "person" ? cmd.requester.zaloId : undefined;
    const said = who !== undefined && (cmd.agreed === true || agreedBy.getStore() === who) ? who : undefined;
    const approver = cmd.confirmed && cmd.confirmedBy ? approvedBy : said;
    const managed = approver !== undefined && (this.deps.directory.hasRole(approver, "bql") || this.deps.directory.hasRole(approver, "admin"));
    const sentTo = new Set<string>();
    const ctx: ActionCtx = {
      mode, requester: cmd.requester, correlationId, reason: cmd.reason, log: this.deps.log,
      ...(cmd.attachments ? { attachments: cmd.attachments } : {}),
      ...(cmd.repliesTo !== undefined ? { repliesTo: cmd.repliesTo } : {}),
      ...(cmd.words !== undefined ? { words: cmd.words } : {}),
      ...(approvedBy !== undefined ? { approvedBy } : {}),
      send: (m, o) => {
        if (mode !== "shadow") sentTo.add(m.threadId);
        return this.deps.outbox.enqueue(m, {
          priority: o?.priority ?? 1,
          idempotencyKey: o?.idempotencyKey ?? `${key}#${sends++}`,
          ...(o?.deadline ? { deadline: o.deadline } : {}),
          feature: def.feature,
          correlationId,
          ...(o?.cleared ? { cleared: o.cleared } : managed ? { cleared: `ask:${cmd.confirmedBy?.askId ?? ""}` as const } : {}),
          ...(mode === "shadow" ? { forceDraft: true } : isAsked(def.feature) ? { asked: true } : {}),
        });
      },
    };
    try {
      const result = await def.run(ctx, args);
      this.deps.db.transaction(() => {
        this.deleteRow(key, "pending");
        this.storeRow(key, mode === "shadow" ? "shadow" : "real", result ?? null, null, this.deps.clock.now());
      })();
      return this.finish(cmd, correlationId, "done", { result, sentTo: [...sentTo], ...(result?.messageVi ? { messageVi: result.messageVi } : {}), ...(result?.messageEn ? { messageEn: result.messageEn } : {}) });
    } catch (err) {
      this.deps.log.error({ err, action: def.id }, "action failed");
      this.deleteRow(key, "pending");
      return this.finish(cmd, correlationId, "error", say({ vi: "Có lỗi khi thực hiện, {{me}} đã ghi lại để kiểm tra.", en: "Something went wrong; I have logged it for checking." }));
    }
  }
}

function pendingInfo(row: IdemRow): { hash: string; deadline: Date } {
  const o = JSON.parse(row.outcome_json ?? "{}") as { hash?: string; deadline?: string };
  return { hash: o.hash ?? "", deadline: new Date(o.deadline ?? 0) };
}

/** JSON with object keys sorted, so equal content gives equal text. */
function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}
