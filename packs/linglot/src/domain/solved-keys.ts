import { randomUUID } from "node:crypto";
import type { Clock, Db } from "@linglot/core";
import type { LinglotEmit } from "./events.js";
import { applyChange, type KeyItemChange } from "./keys.js";
import { normalizeAnswer, normalizeLabel, type AnswerKey, type KeyItem } from "./scoring.js";

type Row = { id: string; book_id: string; page: number; version: number; items_json: string; cut: number; created_at: string };

/** A key Vinh worked out himself. `cut`: the photo it was made from did not show the whole page. */
export type SolvedKey = AnswerKey & { cut: boolean };

/** A correction of a solved key: as for a teacher's key, or an answer that turned out wrong with no better one given. */
type SolvedChange = KeyItemChange | { kind: "reject"; exercise: string; item: string; answer: string };

/** Who made a solved key. Never a person: nobody approved it. */
const SELF = "vinh";

const toKey = (r: Row): SolvedKey => ({
  id: r.id, bookId: r.book_id, page: r.page, version: r.version, state: "solved", items: JSON.parse(r.items_json) as KeyItem[], draftedBy: SELF, draftedAt: new Date(r.created_at), cut: r.cut === 1,
});

const label = (i: Pick<KeyItem, "exercise" | "item">): string => `${normalizeLabel(i.exercise)}\u0000${normalizeLabel(i.item)}`;

/** The item as the teacher left it: with an answer it is no longer unsure. */
function settledItem(i: KeyItem, by: string): KeyItem {
  const { unsure, lacks, ...rest } = i;
  const open = i.answers.length === 0 ? { ...(unsure !== undefined ? { unsure } : {}), ...(lacks !== undefined ? { lacks } : {}) } : {};
  return { ...rest, ...open, fixedBy: by };
}

/**
 * Book pages the teachers said have no answer key, and the provisional keys Vinh made for them by solving the exercises. Kept apart
 * from the teachers' keys (`AnswerKeyStore`): a solved key is never shown, counted or approved as one, and a teacher's key for the
 * page always comes first.
 */
export class SolvedKeys {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {}

  /** A teacher or the management said the page has no key. */
  sayNone(bookId: string, page: number, by: string): void {
    this.o.db.prepare("INSERT OR IGNORE INTO p_linglot_no_keys (book_id, page, said_by, at) VALUES (?, ?, ?, ?)").run(bookId, page, by, this.o.clock.now().toISOString());
  }

  noneSaid(bookId: string, page: number): boolean {
    return this.o.db.prepare("SELECT 1 FROM p_linglot_no_keys WHERE book_id = ? AND page = ?").get(bookId, page) !== undefined;
  }

  /** The pages of a book said to have no key, in order. */
  nonePages(bookId: string): number[] {
    return (this.o.db.prepare("SELECT page FROM p_linglot_no_keys WHERE book_id = ? ORDER BY page").all(bookId) as { page: number }[]).map((r) => r.page);
  }

  /** Keeps what was solved of a page. Items solved before from another photo of it, or corrected by a teacher, stay. */
  save(bookId: string, page: number, items: readonly KeyItem[], cut: boolean): SolvedKey {
    const fresh = new Set(items.map(label));
    const stay = (this.forPage(bookId, page)?.items ?? []).filter((i) => i.fixedBy !== undefined || !fresh.has(label(i)));
    const kept = new Set(stay.map(label));
    return this.put(bookId, page, [...stay, ...items.filter((i) => !kept.has(label(i)))], cut);
  }

  /**
   * A teacher corrected an item, or confirmed an answer he was not sure of: a new version (the old one stays for the work marked with it)
   * and `solved.changed`. Undefined when the page has no solved key, or nothing changes. An answer called wrong settles no other one.
   */
  fix(bookId: string, page: number, change: SolvedChange, by: string): SolvedKey | undefined {
    const key = this.forPage(bookId, page);
    if (key === undefined) return undefined;
    const at = label(change);
    let items: KeyItem[];
    if (change.kind === "reject") {
      items = key.items.map((i) => {
        const left = i.answers.filter((a) => normalizeAnswer(a) !== normalizeAnswer(change.answer));
        return label(i) !== at || left.length === i.answers.length ? i : { ...i, answers: left, ...(left.length === 0 ? { unsure: true } : {}) };
      });
    } else items = applyChange(key.items, change);
    const confirms = change.kind !== "reject" && key.items.some((i) => label(i) === at && i.unsure === true);
    if (JSON.stringify(items) === JSON.stringify(key.items) && !confirms) return undefined;
    const settled = (i: KeyItem): KeyItem => (change.kind === "reject" ? { ...i, fixedBy: by } : settledItem(i, by));
    const next = this.put(bookId, page, items.map((i) => (label(i) === at ? settled(i) : i)), key.cut);
    this.o.emit("solved.changed", { keyId: next.id, bookId, page });
    return next;
  }

  private put(bookId: string, page: number, all: readonly KeyItem[], cut: boolean): SolvedKey {
    const id = randomUUID();
    this.o.db
      .prepare("INSERT INTO p_linglot_solved_keys (id, book_id, page, version, items_json, cut, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, bookId, page, (this.forPage(bookId, page)?.version ?? 0) + 1, JSON.stringify(all), cut ? 1 : 0, this.o.clock.now().toISOString());
    return this.get(id) as SolvedKey;
  }

  /** The class's teachers were shown the answers of this page. */
  tell(classId: string, bookId: string, page: number): void {
    this.o.db.prepare("INSERT OR IGNORE INTO p_linglot_solved_told (class_id, book_id, page, at) VALUES (?, ?, ?, ?)").run(classId, bookId, page, this.o.clock.now().toISOString());
  }

  wasTold(classId: string, bookId: string, page: number): boolean {
    return this.o.db.prepare("SELECT 1 FROM p_linglot_solved_told WHERE class_id = ? AND book_id = ? AND page = ?").get(classId, bookId, page) !== undefined;
  }

  /** The solved keys these classes' teachers were shown since `since`, latest first. */
  toldTo(classIds: readonly string[], since: Date): SolvedKey[] {
    const rows = this.o.db.prepare("SELECT class_id, book_id, page FROM p_linglot_solved_told WHERE at >= ? ORDER BY at DESC").all(since.toISOString()) as { class_id: string; book_id: string; page: number }[];
    const pages = new Map(rows.filter((r) => classIds.includes(r.class_id)).map((r) => [`${r.book_id}|${r.page}`, r]));
    return [...pages.values()].flatMap((r) => this.forPage(r.book_id, r.page) ?? []);
  }

  get(id: string): SolvedKey | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_solved_keys WHERE id = ?").get(id) as Row | undefined;
    return r ? toKey(r) : undefined;
  }

  /** The latest solved key of a page. */
  forPage(bookId: string, page: number): SolvedKey | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_solved_keys WHERE book_id = ? AND page = ? ORDER BY version DESC LIMIT 1").get(bookId, page) as Row | undefined;
    return r ? toKey(r) : undefined;
  }
}
