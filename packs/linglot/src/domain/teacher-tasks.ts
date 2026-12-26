import type { Bi, Clock, Db } from "@linglot/core";

/** Something a class's teacher was asked to do, and how far the follow-up has come (requirements §12 "Nhắc lại"). */
export type TeacherTask = {
  /** `<feature>:<what>:<class>:<session or week>`: one task per key, ever. */
  key: string;
  classId: string;
  /** The teacher asked (and tagged); absent when the request was to the whole group. */
  personId?: string;
  /**
   * What is asked, as it is repeated. For the usual ladder a short phrase that starts with a verb and names the class ("gửi báo cáo
   * buổi học ngày 22/12 lớp B1.9 lên nhóm chính"): the reminder and the note to the operations group put it in their own sentence.
   * With `every`, the whole message, sent again as it stands.
   */
  text: Bi;
  /** Repeat every this many minutes until done, instead of the usual ladder (the missing Monday table). */
  every?: number;
  openedAt: Date;
  /** A heart, a reply or any later message of the teacher: they have seen it. */
  ackedAt?: Date;
  ackedBy?: string;
  /** When "đã nhận được tin nhắn chưa ạ?" was asked. */
  seenAskedAt?: Date;
  /** The last reminder. */
  remindedAt?: Date;
  /** Passed on to the operations group. */
  escalatedAt?: Date;
  doneAt?: Date;
};

export type TeacherTaskStep = "seen-asked" | "reminded" | "escalated";

type Row = {
  key: string; class_id: string; person_id: string | null; text_json: string; every_min: number | null; opened_at: string; acked_at: string | null;
  acked_by: string | null; seen_asked_at: string | null; reminded_at: string | null; escalated_at: string | null; done_at: string | null;
};

const COLUMN: Record<TeacherTaskStep, string> = { "seen-asked": "seen_asked_at", reminded: "reminded_at", escalated: "escalated_at" };

function toTask(r: Row): TeacherTask {
  return {
    key: r.key,
    classId: r.class_id,
    text: JSON.parse(r.text_json) as Bi,
    openedAt: new Date(r.opened_at),
    ...(r.person_id !== null ? { personId: r.person_id } : {}),
    ...(r.every_min !== null ? { every: r.every_min } : {}),
    ...(r.acked_at !== null ? { ackedAt: new Date(r.acked_at) } : {}),
    ...(r.acked_by !== null ? { ackedBy: r.acked_by } : {}),
    ...(r.seen_asked_at !== null ? { seenAskedAt: new Date(r.seen_asked_at) } : {}),
    ...(r.reminded_at !== null ? { remindedAt: new Date(r.reminded_at) } : {}),
    ...(r.escalated_at !== null ? { escalatedAt: new Date(r.escalated_at) } : {}),
    ...(r.done_at !== null ? { doneAt: new Date(r.done_at) } : {}),
  };
}

/**
 * What teachers were asked to do (pack tables `p_linglot_teacher_tasks`, `p_linglot_teacher_task_links`). Features open
 * tasks (through `tellTeachers`) and close them when they see the work done; only `teacher-watch` sends the follow-ups.
 */
export class TeacherTasks {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now"> }) {}

  private at(): string {
    return this.o.clock.now().toISOString();
  }

  /** Opens the task; `created: false` when the key was opened before (nothing changes then). `outboxId`: the request as sent. */
  open(t: { key: string; classId: string; text: Bi; personId?: string; every?: number; outboxId?: string }): { task: TeacherTask; created: boolean } {
    const created =
      this.o.db
        .prepare("INSERT INTO p_linglot_teacher_tasks (key, class_id, person_id, text_json, every_min, opened_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
        .run(t.key, t.classId, t.personId ?? null, JSON.stringify(t.text), t.every ?? null, this.at()).changes > 0;
    if (created && t.outboxId !== undefined && t.outboxId !== "") this.sent(t.key, t.outboxId);
    return { task: this.get(t.key) as TeacherTask, created };
  }

  get(key: string): TeacherTask | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_teacher_tasks WHERE key = ?").get(key) as Row | undefined;
    return r ? toTask(r) : undefined;
  }

  /** Records a message about the task (the request, a reminder), so a heart on it is understood. One message may be about several tasks. */
  sent(key: string, outboxId: string): void {
    this.o.db.prepare("INSERT INTO p_linglot_teacher_task_links (outbox_id, key) VALUES (?, ?) ON CONFLICT DO NOTHING").run(outboxId, key);
  }

  /**
   * Whether the teacher can have read about the task: `waiting` while a message of it is still queued (nothing is followed up then),
   * `sent` with the time the first one went out, `lost` when every one failed or was cancelled.
   */
  delivery(key: string): { state: "waiting" | "lost" } | { state: "sent"; at?: Date } {
    const rows = this.o.db
      .prepare("SELECT o.state AS state, o.sent_at AS at FROM p_linglot_teacher_task_links m JOIN outbox o ON o.id = m.outbox_id WHERE m.key = ? ORDER BY o.sent_at")
      .all(key) as { state: string; at: string | null }[];
    if (rows.some((r) => r.state === "queued" || r.state === "sending")) return { state: "waiting" };
    const sent = rows.find((r) => r.state === "sent");
    if (rows.length > 0 && sent === undefined) return { state: "lost" };
    return { state: "sent", ...(sent?.at ? { at: new Date(sent.at) } : {}) };
  }

  /** The work is done: no follow-up any more. False when there is no such open task. */
  done(key: string): boolean {
    return this.o.db.prepare("UPDATE p_linglot_teacher_tasks SET done_at = ? WHERE key = ? AND done_at IS NULL").run(this.at(), key).changes > 0;
  }

  /** A teacher put a heart on, or quoted, the message `messageId` (Zalo's id): the open tasks it was about are seen. */
  ack(messageId: string, by: string): TeacherTask[] {
    const keys = (
      this.o.db
        .prepare("SELECT DISTINCT m.key FROM p_linglot_teacher_task_links m JOIN outbox o ON o.id = m.outbox_id WHERE o.sent_msg_id = ?")
        .all(messageId) as { key: string }[]
    ).map((r) => r.key);
    return this.acknowledge(keys, by);
  }

  /** The teacher wrote in the class's teacher group (or to the account): everything asked of them there so far is seen. */
  ackAll(classId: string, by: string): TeacherTask[] {
    return this.acknowledge(this.openTasks(classId).filter((t) => t.personId === undefined || t.personId === by).map((t) => t.key), by);
  }

  private acknowledge(keys: string[], by: string): TeacherTask[] {
    const st = this.o.db.prepare("UPDATE p_linglot_teacher_tasks SET acked_at = ?, acked_by = ? WHERE key = ? AND acked_at IS NULL AND done_at IS NULL");
    return keys.filter((k) => st.run(this.at(), by, k).changes > 0).map((k) => this.get(k) as TeacherTask);
  }

  /** Somebody else has it now: they are the one asked from here on, and it counts as seen. `remind`: they get a reminder of their own before the operations group hears. */
  handOver(key: string, to: string, remind: boolean): void {
    this.o.db
      .prepare("UPDATE p_linglot_teacher_tasks SET person_id = ?, acked_at = coalesce(acked_at, ?), acked_by = coalesce(acked_by, ?), reminded_at = CASE WHEN ? THEN NULL ELSE reminded_at END WHERE key = ? AND done_at IS NULL")
      .run(to, this.at(), to, remind ? 1 : 0, key);
  }

  /** A follow-up was sent. */
  mark(key: string, step: TeacherTaskStep): void {
    this.o.db.prepare(`UPDATE p_linglot_teacher_tasks SET ${COLUMN[step]} = ? WHERE key = ?`).run(this.at(), key);
  }

  /** Tasks not done yet, oldest first; of one class when given. */
  openTasks(classId?: string): TeacherTask[] {
    const rows = (
      classId === undefined
        ? this.o.db.prepare("SELECT * FROM p_linglot_teacher_tasks WHERE done_at IS NULL ORDER BY opened_at, key").all()
        : this.o.db.prepare("SELECT * FROM p_linglot_teacher_tasks WHERE done_at IS NULL AND class_id = ? ORDER BY opened_at, key").all(classId)
    ) as Row[];
    return rows.map(toTask);
  }
}
