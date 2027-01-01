import { foldVi, type Clock, type Db } from "@linglot/core";
import { levelIn } from "./classes.js";
import type { LinglotEmit } from "./events.js";

/** Who a note may answer: families (and staff), or staff only (fees, refunds, staff matters, complaints). */
export type NoteAudience = "family" | "staff";

/** The notebook's step that keeps an answer a person gave a family through him, after that person's "ok"; the hand-off offers it. */
export const KEEP_ACTION = "memory.keep";

/** Where a note holds: one class, one level ("B2"), or every class (both absent). */
export type NoteScope = { classId?: string; level?: string };

/** Something the management taught Vinh to answer ("ghi nhớ: lớp B2 nghỉ Tết từ 25/1 đến 5/2"). */
export type Note = {
  id: number;
  /** The person's own words, unchanged. */
  text: string;
  scope: NoteScope;
  audience: NoteAudience;
  expiresAt?: Date;
  by: string;
  createdAt: Date;
  forgottenBy?: string;
  forgottenAt?: Date;
};

type NoteRow = {
  id: number;
  text: string;
  class_id: string | null;
  level: string | null;
  audience: string;
  expires_at: string | null;
  by: string;
  created_at: string;
  forgotten_by: string | null;
  forgotten_at: string | null;
};

function toNote(r: NoteRow): Note {
  const scope: NoteScope = {};
  if (r.class_id !== null) scope.classId = r.class_id;
  if (r.level !== null) scope.level = r.level;
  const n: Note = { id: r.id, text: r.text, scope, audience: r.audience === "family" ? "family" : "staff", by: r.by, createdAt: new Date(r.created_at) };
  if (r.expires_at !== null) n.expiresAt = new Date(r.expires_at);
  if (r.forgotten_by !== null) n.forgottenBy = r.forgotten_by;
  if (r.forgotten_at !== null) n.forgottenAt = new Date(r.forgotten_at);
  return n;
}

/** Words that make a note staff-only whatever was asked: fees, refunds, staff matters, complaints (plan decision 5). */
const STAFF_ONLY = /\b(?:hoc phi|tien hoc|phi|hoan tien|hoan phi|tra lai tien|dong tien|chuyen khoan|luong|giao vien moi|nghi viec|khieu nai|phan nan|fee|fees|refund|refunds|payment|salary|complaint|complaints|staff)\b/u;

/** The audience a note must have: `staff` when the text is about fees, refunds, staff or complaints, else the one asked for. */
export function audienceFor(text: string, wanted: NoteAudience = "family"): NoteAudience {
  return STAFF_ONLY.test(foldVi(text)) ? "staff" : wanted;
}

/**
 * Knowledge notes (pack table `p_linglot_notes`). A note answers only inside its scope and audience, and never after it
 * expired or was forgotten. A forgotten note is kept (who and when), never used again.
 */
export class NoteStore {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
  }

  /**
   * Stores a note, in place of those it makes untrue (`replaces`), and emits `note.saved`. The audience is forced to `staff` for fees, refunds,
   * staff and complaints; a class scope wins over a level. An empty text or an end already past is refused.
   */
  add(n: { text: string; scope: NoteScope; audience: NoteAudience; expiresAt?: Date | undefined; by: string; replaces?: readonly number[] }): Note {
    const text = n.text.trim();
    if (text === "") throw new RangeError("A note needs text");
    const now = this.clock.now();
    if (n.expiresAt !== undefined && n.expiresAt.getTime() <= now.getTime()) throw new RangeError("The note's end date is already past");
    const audience = audienceFor(text, n.audience);
    const classId = n.scope.classId ?? null;
    const level = classId !== null ? (levelIn(this.db, classId) ?? n.scope.level ?? null) : (n.scope.level ?? null);
    const id = this.db.transaction((): number => {
      const added = this.db
        .prepare('INSERT INTO p_linglot_notes (text, class_id, level, audience, expires_at, "by", created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(text, classId, level, audience, n.expiresAt?.toISOString() ?? null, n.by, now.toISOString()).lastInsertRowid;
      for (const old of n.replaces ?? []) this.forget(old, n.by);
      return Number(added);
    })();
    this.emit("note.saved", { noteId: id, audience, ...(classId !== null ? { classId } : {}), ...(level !== null ? { level } : {}), by: n.by });
    return this.get(id) as Note;
  }

  get(id: number): Note | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_notes WHERE id = ?").get(id) as NoteRow | undefined;
    return r ? toNote(r) : undefined;
  }

  /** Notes still in use at `at` (not forgotten, not expired), oldest first. */
  active(at: Date = this.clock.now()): Note[] {
    const rows = this.db.prepare("SELECT * FROM p_linglot_notes WHERE forgotten_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY id").all(at.toISOString()) as NoteRow[];
    return rows.map(toNote);
  }

  /** Notes dropped since `since`, oldest first. */
  forgotten(since: Date): Note[] {
    return (this.db.prepare("SELECT * FROM p_linglot_notes WHERE forgotten_at >= ? ORDER BY forgotten_at, id").all(since.toISOString()) as NoteRow[]).map(toNote);
  }

  /**
   * The notes that may answer about `classId` for `audience` at `at`: every-class notes, the class's level's and the
   * class's own; a family is answered only from `family` notes, staff from both. Expired and forgotten notes never.
   */
  inScope(o: { classId: string; audience: NoteAudience; at?: Date }): Note[] {
    const level = levelIn(this.db, o.classId);
    return this.active(o.at).filter((n) => {
      if (o.audience === "family" && n.audience !== "family") return false;
      if (n.scope.classId !== undefined) return n.scope.classId === o.classId;
      if (n.scope.level !== undefined) return n.scope.level === level;
      return true;
    });
  }

  /** Corrects the words (the dashboard), and with them who may hear it. False when it is unknown or no longer used. */
  reword(id: number, text: string, audience: NoteAudience): boolean {
    return this.db.prepare("UPDATE p_linglot_notes SET text = ?, audience = ? WHERE id = ? AND forgotten_at IS NULL").run(text, audienceFor(text, audience), id).changes > 0;
  }

  /** Stops using a note (kept with who and when). False when it is unknown or already forgotten. */
  forget(id: number, by: string): boolean {
    return this.db.prepare('UPDATE p_linglot_notes SET forgotten_by = ?, forgotten_at = ? WHERE id = ? AND forgotten_at IS NULL').run(by, this.clock.now().toISOString(), id).changes > 0;
  }
}
