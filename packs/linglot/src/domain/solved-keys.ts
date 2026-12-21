import { randomUUID } from "node:crypto";
import type { Clock, Db } from "@linglot/core";
import { normalizeLabel, type AnswerKey, type KeyItem } from "./scoring.js";

type Row = { id: string; book_id: string; page: number; version: number; items_json: string; cut: number; created_at: string };

/** A key Vinh worked out himself. `cut`: the photo it was made from did not show the whole page. */
export type SolvedKey = AnswerKey & { cut: boolean };

/** Who made a solved key. Never a person: nobody approved it. */
const SELF = "vinh";

const toKey = (r: Row): SolvedKey => ({
  id: r.id, bookId: r.book_id, page: r.page, version: r.version, state: "solved", items: JSON.parse(r.items_json) as KeyItem[], draftedBy: SELF, draftedAt: new Date(r.created_at), cut: r.cut === 1,
});

/**
 * Book pages the teachers said have no answer key, and the provisional keys Vinh made for them by solving the exercises. Kept apart
 * from the teachers' keys (`AnswerKeyStore`): a solved key is never shown, counted or approved as one, and a teacher's key for the
 * page always comes first.
 */
export class SolvedKeys {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now"> }) {}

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

  /** Keeps what was solved of a page. Items solved before from another photo of it stay; the new answer to the same item counts. */
  save(bookId: string, page: number, items: readonly KeyItem[], cut: boolean): SolvedKey {
    const label = (i: KeyItem): string => `${normalizeLabel(i.exercise)}\u0000${normalizeLabel(i.item)}`;
    const before = this.forPage(bookId, page);
    const fresh = new Set(items.map(label));
    const all = [...(before?.items ?? []).filter((i) => !fresh.has(label(i))), ...items];
    const id = randomUUID();
    this.o.db
      .prepare("INSERT INTO p_linglot_solved_keys (id, book_id, page, version, items_json, cut, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, bookId, page, (before?.version ?? 0) + 1, JSON.stringify(all), cut ? 1 : 0, this.o.clock.now().toISOString());
    return this.get(id) as SolvedKey;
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
