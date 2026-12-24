import { randomUUID } from "node:crypto";
import type { Clock, Db } from "@linglot/core";
import { levelOf } from "./classes.js";
import type { LinglotEmit } from "./events.js";
import { normalizeLabel, type AnswerKey, type KeyItem, type KeyState } from "./scoring.js";

export type { AnswerKey, KeyItem } from "./scoring.js";

/**
 * One change to a key: set an item's accepted answers (adds the item when the page has none of that label), accept one
 * more answer, leave an item out of the score, or say its answers are samples (an open question).
 */
export type KeyItemChange =
  | { kind: "answers"; exercise: string; item: string; answers: string[] }
  | { kind: "variant"; exercise: string; item: string; answer: string }
  | { kind: "exclude"; exercise: string; item: string }
  | { kind: "open"; exercise: string; item: string };

/** Who approved a key copied from a book of the centre: nobody did, the book prints it. A teacher's word comes before it. */
export const BY_BOOK = "library";

type KeyRow = {
  id: string;
  book_id: string;
  page: number;
  version: number;
  state: string;
  items_json: string;
  from_media_hash: string | null;
  drafted_by: string;
  drafted_at: string;
  approved_by: string | null;
  approved_at: string | null;
  replaces_id: string | null;
};

function toKey(r: KeyRow): AnswerKey {
  const k: AnswerKey = {
    id: r.id,
    bookId: r.book_id,
    page: r.page,
    version: r.version,
    state: r.state as KeyState,
    items: JSON.parse(r.items_json) as KeyItem[],
    draftedBy: r.drafted_by,
    draftedAt: new Date(r.drafted_at),
  };
  if (r.from_media_hash !== null) k.fromMediaHash = r.from_media_hash;
  if (r.approved_by !== null) k.approvedBy = r.approved_by;
  if (r.approved_at !== null) k.approvedAt = new Date(r.approved_at);
  if (r.replaces_id !== null) k.replacesId = r.replaces_id;
  return k;
}

const sameLabel = (i: Pick<KeyItem, "exercise" | "item">, exercise: string, item: string): boolean =>
  normalizeLabel(i.exercise) === normalizeLabel(exercise) && normalizeLabel(i.item) === normalizeLabel(item);

/** Refuses a key that cannot grade: a blank label, an item twice, or an item that counts with no accepted answer. */
function checkItems(items: readonly KeyItem[]): void {
  if (items.length === 0) throw new RangeError("An answer key needs at least one item");
  const seen = new Set<string>();
  for (const i of items) {
    if (i.exercise.trim() === "" || i.item.trim() === "") throw new RangeError("Every key item needs an exercise and an item");
    const label = `${normalizeLabel(i.exercise)}\u0000${normalizeLabel(i.item)}`;
    if (seen.has(label)) throw new RangeError(`Key item ${i.exercise}/${i.item} appears twice`);
    seen.add(label);
    if (i.excluded !== true && !i.answers.some((a) => a.trim() !== "")) throw new RangeError(`Key item ${i.exercise}/${i.item} has no accepted answer`);
  }
}

/** The items after `change`; the same array when nothing changes. */
export function applyChange(items: KeyItem[], change: KeyItemChange): KeyItem[] {
  const idx = items.findIndex((i) => sameLabel(i, change.exercise, change.item));
  const cur = idx === -1 ? undefined : items[idx];
  let next: KeyItem;
  if (change.kind === "answers") {
    const answers = change.answers.map((a) => a.trim()).filter((a) => a !== "");
    if (cur && JSON.stringify(cur.answers) === JSON.stringify(answers) && cur.excluded !== true) return items;
    next = { ...(cur ?? { exercise: change.exercise.trim(), item: change.item.trim() }), answers };
    delete next.excluded;
  } else {
    if (!cur) throw new RangeError(`The key has no item ${change.exercise}/${change.item}`);
    if (change.kind === "variant") {
      const answer = change.answer.trim();
      if (answer === "" || cur.answers.includes(answer)) return items;
      next = { ...cur, answers: [...cur.answers, answer] };
    } else if (change.kind === "open") {
      if (cur.open === true) return items;
      next = { ...cur, open: true };
    } else {
      if (cur.excluded === true) return items;
      next = { ...cur, excluded: true };
    }
  }
  return idx === -1 ? [...items, next] : items.map((i, n) => (n === idx ? next : i));
}

/**
 * Answer keys by book and page (pack table `p_linglot_answer_keys`). A key is drafted from the teacher's page or typed,
 * approved once by a GV, and reused by every class on that book. A fix of an approved key is a new approved version; the
 * old one is kept (state `replaced`) so a grading made with it still reads it.
 */
export class AnswerKeyStore {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
  }

  /** How many book pages have approved answers. */
  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_answer_keys WHERE state = 'approved' AND items_json <> '[]'").get() as { n: number }).n;
  }

  get(keyId: string): AnswerKey | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_answer_keys WHERE id = ?").get(keyId) as KeyRow | undefined;
    return r ? toKey(r) : undefined;
  }

  /**
   * A draft key for a book page, waiting for a GV's approval. The same photo (`fromMediaHash`) drafted again for the same
   * page returns the draft already made.
   */
  draft(d: { bookId: string; page: number; items: KeyItem[]; fromMediaHash?: string; by: string }): AnswerKey {
    if (d.bookId.trim() === "") throw new RangeError("An answer key needs a book");
    if (!Number.isInteger(d.page) || d.page <= 0) throw new RangeError(`Invalid page ${d.page}`);
    checkItems(d.items);
    if (d.fromMediaHash !== undefined) {
      const same = this.db
        .prepare("SELECT * FROM p_linglot_answer_keys WHERE book_id = ? AND page = ? AND from_media_hash = ? AND state = 'draft' ORDER BY version DESC LIMIT 1")
        .get(d.bookId, d.page, d.fromMediaHash) as KeyRow | undefined;
      if (same) return toKey(same);
    }
    return this.insert({ bookId: d.bookId, page: d.page, items: d.items, state: "draft", by: d.by, ...(d.fromMediaHash === undefined ? {} : { fromMediaHash: d.fromMediaHash }) });
  }

  /** Approves a draft and emits `key.approved`. Approving it again changes nothing; a replaced version cannot be approved. */
  approve(keyId: string, by: string): AnswerKey {
    const k = this.mustGet(keyId);
    if (k.state === "approved") return k;
    if (k.state === "replaced") throw new RangeError(`Key ${keyId} was replaced by a later version`);
    const at = this.clock.now();
    this.db.prepare("UPDATE p_linglot_answer_keys SET state = 'approved', approved_by = ?, approved_at = ? WHERE id = ?").run(by, at.toISOString(), keyId);
    const approved = this.mustGet(keyId);
    this.emitApproved(approved, by);
    return approved;
  }

  /**
   * Changes one item. A draft is edited in place (nothing was graded with it). An approved key gets a new approved
   * version by `by` (the old one becomes `replaced` and is kept) and `key.approved` is emitted, so drafts can be re-scored.
   * A change that changes nothing returns the key as it is.
   */
  fix(keyId: string, change: KeyItemChange, by: string): AnswerKey {
    const k = this.mustGet(keyId);
    if (k.state === "replaced") throw new RangeError(`Key ${keyId} was replaced by a later version`);
    const items = applyChange(k.items, change);
    if (items === k.items) return k;
    checkItems(items);
    if (k.state === "draft") {
      this.db.prepare("UPDATE p_linglot_answer_keys SET items_json = ? WHERE id = ?").run(JSON.stringify(items), keyId);
      return this.mustGet(keyId);
    }
    const next = this.db.transaction(() => {
      this.db.prepare("UPDATE p_linglot_answer_keys SET state = 'replaced' WHERE id = ?").run(keyId);
      return this.insert({ bookId: k.bookId, page: k.page, items, state: "approved", by, replacesId: keyId });
    })();
    this.emitApproved(next, by);
    return next;
  }

  /**
   * The answers a workbook of the centre prints, by page: they take the place of what it gave before. A page that is only a text has an
   * empty key: nothing on it is marked, and nobody is asked for its answers. A page a teacher gave or corrected the key of keeps it; those
   * pages are returned.
   */
  fromBook(bookId: string, printed: ReadonlyMap<number, KeyItem[]>): number[] {
    const kept: number[] = [];
    for (const page of new Set([...this.approvedPages(bookId), ...printed.keys()])) {
      const items = printed.get(page);
      let had = this.forPage(bookId, page);
      while (had?.approvedBy === BY_BOOK && JSON.stringify(had.items) !== JSON.stringify(items)) {
        this.db.prepare("UPDATE p_linglot_answer_keys SET state = 'replaced' WHERE id = ?").run(had.id);
        had = this.forPage(bookId, page);
      }
      if (items === undefined) continue;
      if (had === undefined) this.emitApproved(this.insert({ bookId, page, items, state: "approved", by: BY_BOOK }), BY_BOOK);
      else if (had.approvedBy !== BY_BOOK) kept.push(page);
    }
    return kept.sort((a, b) => a - b);
  }

  /** The latest approved key of a book page. */
  forPage(bookId: string, page: number): AnswerKey | undefined {
    const r = this.db
      .prepare("SELECT * FROM p_linglot_answer_keys WHERE book_id = ? AND page = ? AND state = 'approved' ORDER BY version DESC LIMIT 1")
      .get(bookId, page) as KeyRow | undefined;
    return r ? toKey(r) : undefined;
  }

  /** The pages of a book that have an approved key, in order. */
  approvedPages(bookId: string): number[] {
    return (this.db.prepare("SELECT DISTINCT page FROM p_linglot_answer_keys WHERE book_id = ? AND state = 'approved' ORDER BY page").all(bookId) as { page: number }[]).map((r) => r.page);
  }

  /**
   * The key `by` dealt with last since `since`: a draft they made that is still a draft, or a version they approved
   * (or fixed). "Bài 3 câu 2 chấp nhận cả …" with no page names this one.
   */
  recentBy(by: string, since: Date): AnswerKey | undefined {
    const at = since.toISOString();
    const r = this.db
      .prepare(
        `SELECT * FROM p_linglot_answer_keys
         WHERE (state = 'draft' AND drafted_by = ? AND drafted_at >= ?) OR (state = 'approved' AND approved_by = ? AND approved_at >= ?)
         ORDER BY COALESCE(approved_at, drafted_at) DESC, version DESC LIMIT 1`,
      )
      .get(by, at, by, at) as KeyRow | undefined;
    return r ? toKey(r) : undefined;
  }

  /** The books that have a key (any state), for matching a book a person names. */
  bookIds(): string[] {
    return (this.db.prepare("SELECT DISTINCT book_id FROM p_linglot_answer_keys ORDER BY book_id").all() as { book_id: string }[]).map((r) => r.book_id);
  }

  private mustGet(keyId: string): AnswerKey {
    const k = this.get(keyId);
    if (!k) throw new RangeError(`No answer key ${keyId}`);
    return k;
  }

  private insert(o: { bookId: string; page: number; items: KeyItem[]; state: KeyState; by: string; fromMediaHash?: string; replacesId?: string }): AnswerKey {
    const max = this.db.prepare("SELECT MAX(version) AS v FROM p_linglot_answer_keys WHERE book_id = ? AND page = ?").get(o.bookId, o.page) as { v: number | null };
    const at = this.clock.now().toISOString();
    const id = randomUUID();
    const approved = o.state === "approved";
    this.db
      .prepare(
        `INSERT INTO p_linglot_answer_keys (id, book_id, page, version, state, items_json, from_media_hash, drafted_by, drafted_at, approved_by, approved_at, replaces_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, o.bookId, o.page, (max.v ?? 0) + 1, o.state, JSON.stringify(o.items), o.fromMediaHash ?? null, o.by, at, approved ? o.by : null, approved ? at : null, o.replacesId ?? null);
    return this.mustGet(id);
  }

  private emitApproved(k: AnswerKey, by: string): void {
    this.emit("key.approved", { keyId: k.id, bookId: k.bookId, page: k.page, version: k.version, by });
  }
}

/**
 * The book each class works from. The setting `answer-keys.books` (keys: a class id or a level such as "B2") names it;
 * a class's own entry in the setting comes first, then the book a GV named for the class (`set`), then its level's entry.
 */
export class ClassBooks {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly configured: () => Record<string, string>;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; configured: () => Record<string, string> }) {
    this.db = o.db;
    this.clock = o.clock;
    this.configured = o.configured;
  }

  /** The class's book id; undefined when nobody said (then the GV is asked once). */
  of(classId: string): string | undefined {
    const conf = this.configured();
    const own = conf[classId]?.trim();
    if (own) return own;
    const r = this.db.prepare("SELECT book_id FROM p_linglot_class_books WHERE class_id = ?").get(classId) as { book_id: string } | undefined;
    if (r) return r.book_id;
    const level = levelOf(classId);
    const byLevel = level === undefined ? undefined : conf[level]?.trim();
    return byLevel === "" ? undefined : byLevel;
  }

  /** Every book id named anywhere: the setting's values and the books GVs named for their classes. */
  known(): string[] {
    const named = (this.db.prepare("SELECT DISTINCT book_id FROM p_linglot_class_books").all() as { book_id: string }[]).map((r) => r.book_id);
    const conf = Object.values(this.configured()).map((b) => b.trim()).filter((b) => b !== "");
    return [...new Set([...conf, ...named])].sort();
  }

  /** The class works from no named book any more. */
  clear(classId: string): void {
    this.db.prepare("DELETE FROM p_linglot_class_books WHERE class_id = ?").run(classId);
  }

  /** Stores the book a GV named for the class (the latest answer counts). */
  set(classId: string, bookId: string, by: string): void {
    if (bookId.trim() === "") throw new RangeError("A book id cannot be blank");
    this.db
      .prepare(
        `INSERT INTO p_linglot_class_books (class_id, book_id, set_by, set_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (class_id) DO UPDATE SET book_id = excluded.book_id, set_by = excluded.set_by, set_at = excluded.set_at`,
      )
      .run(classId, bookId.trim(), by, this.clock.now().toISOString());
  }
}
