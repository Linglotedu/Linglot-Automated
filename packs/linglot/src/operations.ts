import { classOpen, type AlertEvent, type Bi, type EnqueueOptions, type OutgoingMessage, type Platform } from "@linglot/core";

/** A post waiting for the management: exactly what goes out, and where. */
export type OperationsPost = {
  threadId: string;
  message: Pick<OutgoingMessage, "text" | "images" | "files" | "mentionIds">;
  /** Past it the post is no use: the approval then sends nothing. */
  deadline?: Date;
};

export type AskOperations = {
  /** One question per key, ever; also the post's idempotency key. */
  key: string;
  /** What to say in the operations group. With `send` it goes above the draft, which names the group and quotes the post whole. */
  text: Bi;
  classId?: string;
  /** The feature that asks: in trial mode the question is a draft, switched off nothing happens. */
  feature: string;
  /** A post to send once cô Hà or cô Hiền approves. "sửa: …" makes a new draft to approve, "không" drops it. */
  send?: OperationsPost;
};

export type AskedOperations = { /** False when this key was put to the group before. */ created: boolean; outboxId?: string; askId?: string; code?: string };

/** The action (feature `control-room`) that holds a post for approval and sends it. */
export const POST_ACTION = "operations.post";

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The operations group: where Vinh asks the management, and where every post to a class's main group waits for "duyệt"
 * unless the centre allows it by name. Built once by the pack's services.
 */
export class Operations {
  constructor(private readonly o: { platform: Platform; alert: (e: AlertEvent) => void }) {
    // Any main-group message a feature sends without a clearance is turned into a question here.
    o.platform.outbox.onMainPost((m, opts) => this.hold(m, opts));
  }

  ask(q: AskOperations): AskedOperations {
    const p = this.o.platform;
    const known = p.db.prepare("SELECT outbox_id, ask_id FROM p_linglot_operations WHERE key = ?").get(q.key) as { outbox_id: string | null; ask_id: string | null } | undefined;
    if (known) return { created: false, ...(known.outbox_id !== null ? { outboxId: known.outbox_id } : {}), ...(known.ask_id !== null ? { askId: known.ask_id } : {}) };
    const live = p.modes.get(q.feature);
    const mode = live !== "off" && !classOpen(p.settings, q.classId) ? "shadow" : live;
    if (mode === "off") return { created: false };
    const control = p.pinned().controlGroupId;
    if (control === undefined) {
      this.o.alert({
        level: "warn", key: "operations:no-group",
        titleVi: "Chưa chọn nhóm vận hành", detailVi: "Vinh có việc cần hỏi ban quản lý nhưng chưa có nhóm vận hành. Chọn nhóm ở Bảng điều khiển, mục Cài đặt, ô “Nhóm điều khiển”.",
        titleEn: "No operations group chosen", detailEn: "Vinh has something to ask the management but no operations group is chosen. Choose it on the dashboard, Settings, “Control group”.",
      });
      return { created: false };
    }
    if (q.send === undefined || mode === "shadow") {
      const text = q.send === undefined ? q.text : { vi: `${q.text.vi}\n\n${q.send.message.text ?? ""}`, en: `${q.text.en}\n\n${q.send.message.text ?? ""}` };
      const sent = p.outbox.enqueue(
        { threadId: control, threadKind: "group", text: text.vi, textEn: text.en },
        { priority: 1, idempotencyKey: `operations:${q.key}`, feature: q.feature, correlationId: `operations:${q.key}`, ...(mode === "shadow" ? { forceDraft: true } : {}) },
      );
      // A draft asked nobody: the question is put again once the feature really runs.
      if (mode !== "shadow" && !sent.dropped) this.remember(q, { outboxId: sent.id });
      return { created: !sent.duplicate && !sent.dropped, ...(sent.id !== "" ? { outboxId: sent.id } : {}) };
    }
    this.remember(q, {});
    void this.open(q, q.send);
    return { created: true };
  }

  private async open(q: AskOperations, send: OperationsPost): Promise<void> {
    const p = this.o.platform;
    try {
      const out = await p.commands.run({
        action: POST_ACTION,
        args: {
          key: q.key, feature: q.feature, intro: q.text, threadId: send.threadId, text: send.message.text ?? "", images: send.message.images ?? [], files: send.message.files ?? [],
          mentionIds: send.message.mentionIds ?? [], ...(send.deadline ? { deadline: send.deadline.toISOString() } : {}), revision: 0,
        },
        requester: { kind: "scheduler" },
        reason: `operations ${q.key}`,
      });
      if (out.status !== "awaiting_confirmation") throw new Error(`the approval did not open (${out.status})`);
      p.db.prepare("UPDATE p_linglot_operations SET ask_id = ? WHERE key = ?").run(out.askId ?? null, q.key);
    } catch (err) {
      // Asked again next time rather than lost for ever.
      p.db.prepare("DELETE FROM p_linglot_operations WHERE key = ? AND ask_id IS NULL").run(q.key);
      p.log.error({ err: msgOf(err), key: q.key }, "a post could not be put to the operations group");
    }
  }

  private remember(q: AskOperations, o: { outboxId?: string }): void {
    this.o.platform.db
      .prepare("INSERT INTO p_linglot_operations (key, kind, feature, class_id, outbox_id, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .run(q.key, q.send ? "post" : "note", q.feature, q.classId ?? null, o.outboxId ?? null, this.o.platform.clock.now().toISOString());
  }

  /** The outbox's `onMainPost`: true, because the management is asked (or was, under this key). */
  private hold(m: OutgoingMessage, o: EnqueueOptions): boolean {
    const group = this.o.platform.directory.group(m.threadId);
    if (this.o.platform.pinned().controlGroupId === undefined) return false;
    this.ask({
      key: o.idempotencyKey,
      feature: o.feature,
      text: { vi: "Em xin duyệt tin này trước khi gửi ạ.", en: "Please approve this message before it goes out." },
      ...(group?.classId !== undefined ? { classId: group.classId } : {}),
      send: { threadId: m.threadId, message: m, ...(o.deadline ? { deadline: o.deadline } : {}) },
    });
    return true;
  }
}
