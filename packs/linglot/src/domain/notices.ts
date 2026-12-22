import { randomUUID } from "node:crypto";
import type { Db } from "@linglot/core";
import type { LinglotEmit, NoticeKind } from "./events.js";

export type { NoticeKind } from "./events.js";

/** A child who is ill, in the words families use. Read with the accents: without them "ốm" and "ôm" are one. */
const SICK = /(?<!\p{L})(?:ốm|sốt|bệnh|cúm|nằm viện|nhập viện|đau bụng|đau đầu)(?!\p{L})/iu;
const SICK_EN = /\b(?:sick|ill|fever|flu|hospital)\b/iu;
/** Whether a family's words say someone is ill. */
export const saysSick = (text: string): boolean => {
  const t = text.normalize("NFC");
  return SICK.test(t) || SICK_EN.test(t);
};

/** Something a family member (or a stranger: `lead`) told Vinh that a person must know. Never a decision. */
export type Notice = {
  id: string;
  kind: NoticeKind;
  threadId: string;
  studentId?: string;
  classId?: string;
  senderId?: string;
  /** The person's own words, unchanged. */
  text: string;
  at: Date;
  /** The days it is for (yyyy-mm-dd), when the family named them. */
  days?: { from: string; to: string };
  sourceMsgId?: string;
};

export type NewNotice = Omit<Notice, "id">;

type NoticeRow = {
  id: string;
  kind: string;
  thread_id: string;
  student_id: string | null;
  class_id: string | null;
  sender_id: string | null;
  text: string;
  at: string;
  from_day: string | null;
  to_day: string | null;
  source_msg_id: string | null;
};

function toNotice(r: NoticeRow): Notice {
  const n: Notice = { id: r.id, kind: r.kind as NoticeKind, threadId: r.thread_id, text: r.text, at: new Date(r.at) };
  if (r.student_id !== null) n.studentId = r.student_id;
  if (r.class_id !== null) n.classId = r.class_id;
  if (r.sender_id !== null) n.senderId = r.sender_id;
  if (r.from_day !== null) n.days = { from: r.from_day, to: r.to_day ?? r.from_day };
  if (r.source_msg_id !== null) n.sourceMsgId = r.source_msg_id;
  return n;
}

/** Notices from families (pack table `p_linglot_notices`): absences, excuses, extension requests, disputes, questions, leads. */
export class NoticeStore {
  private readonly db: Db;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; emit: LinglotEmit }) {
    this.db = o.db;
    this.emit = o.emit;
  }

  /** Records the notice and emits `notice.added`. With a `sourceMsgId`, the same message twice returns the first notice and emits nothing. */
  add(n: NewNotice): Notice {
    if (n.sourceMsgId !== undefined) {
      const r = this.db.prepare("SELECT * FROM p_linglot_notices WHERE source_msg_id = ?").get(n.sourceMsgId) as NoticeRow | undefined;
      if (r) return toNotice(r);
    }
    const notice: Notice = { ...n, id: randomUUID() };
    this.db
      .prepare("INSERT INTO p_linglot_notices (id, kind, thread_id, student_id, class_id, sender_id, text, at, from_day, to_day, source_msg_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(notice.id, n.kind, n.threadId, n.studentId ?? null, n.classId ?? null, n.senderId ?? null, n.text, n.at.toISOString(), n.days?.from ?? null, n.days?.to ?? null, n.sourceMsgId ?? null);
    this.emit("notice.added", {
      id: notice.id,
      kind: n.kind,
      threadId: n.threadId,
      ...(n.studentId === undefined ? {} : { studentId: n.studentId }),
      ...(n.classId === undefined ? {} : { classId: n.classId }),
    });
    return notice;
  }

  get(id: string): Notice | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_notices WHERE id = ?").get(id) as NoticeRow | undefined;
    return r ? toNotice(r) : undefined;
  }

  /** Notices from `from` on (optionally one student's only), oldest first. */
  since(from: Date, o: { studentId?: string } = {}): Notice[] {
    const rows = (
      o.studentId === undefined
        ? this.db.prepare("SELECT * FROM p_linglot_notices WHERE at >= ? ORDER BY at, rowid").all(from.toISOString())
        : this.db.prepare("SELECT * FROM p_linglot_notices WHERE student_id = ? AND at >= ? ORDER BY at, rowid").all(o.studentId, from.toISOString())
    ) as NoticeRow[];
    return rows.map(toNotice);
  }
}
