import type { Bi, FeatureCtx, IncomingEvent } from "@linglot/core";
import { foldVi } from "@linglot/core";
import type { LinglotServices } from "./services.js";

type Ctx = FeatureCtx<LinglotServices>;

/**
 * How a teacher is addressed: "Cô Lan" first and then "cô"; "Cô (Thầy) Lan" and then "thầy (cô)" while nobody said which.
 * `addr` in the middle of a sentence, `Addr` at its start.
 */
export function teacherWords(ctx: Ctx, personId: string | undefined): { teacher: string; addr: Bi; Addr: Bi } {
  const teacher = ctx.pack.people.callOf(personId ?? "");
  const vi = teacher.startsWith("Cô (Thầy)") ? "thầy (cô)" : (teacher.split(" ")[0] ?? "").toLocaleLowerCase("vi");
  return { teacher, addr: { vi, en: "you" }, Addr: { vi: vi.charAt(0).toLocaleUpperCase("vi") + vi.slice(1), en: "you" } };
}

/**
 * True when the message is put to Vinh himself (a tag, a quote of his message, his name first): the conversation answers it then.
 * An observer that reads it too writes down what it says and leaves the reply to the conversation, so nobody gets two answers.
 */
export function saidToVinh(ctx: Ctx, e: IncomingEvent): boolean {
  const me = ctx.pack.channel.status().account?.id;
  return (me !== undefined && (e.mentions.includes(me) || e.quote?.senderId === me)) || /^@?(?:vinh|linglot)\b/u.test(foldVi(e.text ?? ""));
}

/** The idempotency key (`part_group`: a long message is sent in parts) of a message Vinh sent, by Zalo's id, and of the last one he sent to a thread. */
export function sentKey(ctx: Ctx, by: { msgId: string } | { lastIn: string }): { key: string; outboxId: string } | undefined {
  const r = (
    "msgId" in by
      ? ctx.db.prepare("SELECT part_group AS key, id FROM outbox WHERE sent_msg_id = ? LIMIT 1").get(by.msgId)
      : ctx.db.prepare("SELECT part_group AS key, id FROM outbox WHERE thread_id = ? AND state = 'sent' AND purpose = 'message' ORDER BY sent_at DESC, seq DESC LIMIT 1").get(by.lastIn)
  ) as { key: string; id: string } | undefined;
  return r ? { key: r.key, outboxId: r.id } : undefined;
}

/**
 * What a short answer in a thread is about: the message it quotes, else the last thing Vinh said there. `asked`: that message is
 * the one sent under `key`; `about`: it is that one, or a follow-up of the teacher task with that key ("đã nhận được tin nhắn chưa ạ?").
 */
export function answersTo(ctx: Ctx, e: IncomingEvent, key: string): "asked" | "about" | undefined {
  const m = sentKey(ctx, e.quote ? { msgId: e.quote.msgId } : { lastIn: e.threadId });
  if (!m) return undefined;
  if (m.key === key) return "asked";
  return ctx.db.prepare("SELECT 1 FROM p_linglot_teacher_task_msgs WHERE outbox_id = ? AND key = ?").get(m.outboxId, key) !== undefined ? "about" : undefined;
}
