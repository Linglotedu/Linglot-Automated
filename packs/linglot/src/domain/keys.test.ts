import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { AnswerKeyStore, ClassBooks, type KeyItem } from "./keys.js";

const ITEMS: KeyItem[] = [
  { exercise: "1", item: "1", answers: ["went"] },
  { exercise: "1", item: "2", answers: ["saw"] },
  { exercise: "2", item: "1", answers: ["has gone"] },
];

describe("AnswerKeyStore", () => {
  let t: DomainDb;
  let keys: AnswerKeyStore;
  beforeEach(() => {
    t = domainDb();
    keys = new AnswerKeyStore({ db: t.db, clock: t.clock, emit: t.emit });
  });
  afterEach(() => t.close());

  it("drafts a key, approves it once and serves it for the book page", () => {
    const d = keys.draft({ bookId: "book-b2-wb", page: 24, items: ITEMS, fromMediaHash: "h1", by: "gv-lan" });
    expect(d).toMatchObject({ state: "draft", version: 1, bookId: "book-b2-wb", page: 24, fromMediaHash: "h1" });
    expect(keys.forPage("book-b2-wb", 24)).toBeUndefined();
    // The same photo drafted again is the same draft.
    expect(keys.draft({ bookId: "book-b2-wb", page: 24, items: ITEMS, fromMediaHash: "h1", by: "gv-lan" }).id).toBe(d.id);
    const a = keys.approve(d.id, "gv-lan");
    expect(a).toMatchObject({ state: "approved", approvedBy: "gv-lan" });
    expect(keys.approve(d.id, "gv-lan")).toEqual(a);
    expect(t.emitted.filter((e) => e.name === "key.approved")).toEqual([{ name: "key.approved", payload: { keyId: d.id, bookId: "book-b2-wb", page: 24, version: 1, by: "gv-lan" } }]);
    expect(keys.forPage("book-b2-wb", 24)?.id).toBe(d.id);
    expect(keys.forPage("book-b2-wb", 25)).toBeUndefined();
  });

  it("edits a draft in place before approval", () => {
    const d = keys.draft({ bookId: "book-b2-wb", page: 24, items: ITEMS, by: "gv-lan" });
    const e = keys.fix(d.id, { kind: "answers", exercise: "1", item: "2", answers: ["seen"] }, "gv-lan");
    expect(e.id).toBe(d.id);
    expect(e.items).toEqual([ITEMS[0], { exercise: "1", item: "2", answers: ["seen"] }, ITEMS[2]]);
    expect(t.emitted).toEqual([]);
  });

  it("makes a new approved version on a fix and keeps the old one", () => {
    const v1 = keys.approve(keys.draft({ bookId: "book-b2-wb", page: 24, items: ITEMS, by: "gv-lan" }).id, "gv-lan");
    const v2 = keys.fix(v1.id, { kind: "variant", exercise: "Bài 2", item: "câu 1", answer: "'s gone" }, "gv-lan");
    expect(v2).toMatchObject({ version: 2, state: "approved", replacesId: v1.id, approvedBy: "gv-lan" });
    expect(v2.items[2]?.answers).toEqual(["has gone", "'s gone"]);
    expect(keys.get(v1.id)).toMatchObject({ state: "replaced", items: ITEMS });
    expect(keys.forPage("book-b2-wb", 24)?.id).toBe(v2.id);
    // The same variant again changes nothing.
    expect(keys.fix(v2.id, { kind: "variant", exercise: "2", item: "1", answer: "'s gone" }, "gv-lan").id).toBe(v2.id);
    const v3 = keys.fix(v2.id, { kind: "exclude", exercise: "1", item: "1" }, "gv-lan");
    expect(v3.items[0]).toEqual({ exercise: "1", item: "1", answers: ["went"], excluded: true });
    expect(() => keys.fix(v1.id, { kind: "exclude", exercise: "1", item: "2" }, "gv-lan")).toThrow(/replaced/);
    expect(t.emitted.filter((e) => e.name === "key.approved").map((e) => (e.payload as { version: number }).version)).toEqual([1, 2, 3]);
  });

  it("refuses a key that cannot grade", () => {
    expect(() => keys.draft({ bookId: "book-b2-wb", page: 0, items: ITEMS, by: "gv-lan" })).toThrow(RangeError);
    expect(() => keys.draft({ bookId: "book-b2-wb", page: 3, items: [], by: "gv-lan" })).toThrow(RangeError);
    expect(() => keys.draft({ bookId: "book-b2-wb", page: 3, items: [{ exercise: "1", item: "1", answers: [" "] }], by: "gv-lan" })).toThrow(/no accepted answer/);
    expect(() => keys.draft({ bookId: "book-b2-wb", page: 3, items: [ITEMS[0] as KeyItem, { exercise: "Bài 1", item: "1.", answers: ["x"] }], by: "gv-lan" })).toThrow(/twice/);
    const d = keys.draft({ bookId: "book-b2-wb", page: 3, items: ITEMS, by: "gv-lan" });
    expect(() => keys.fix(d.id, { kind: "variant", exercise: "9", item: "9", answer: "x" }, "gv-lan")).toThrow(/no item/);
  });
});

describe("ClassBooks", () => {
  let t: DomainDb;
  let conf: Record<string, string>;
  let books: ClassBooks;
  beforeEach(() => {
    t = domainDb();
    conf = {};
    books = new ClassBooks({ db: t.db, clock: t.clock, configured: () => conf });
  });
  afterEach(() => t.close());

  it("gives a class its own book, else that of its level, and none to a level without one", () => {
    expect(books.of("B2.2")).toBeUndefined();
    conf = { B2: "Prepare 6" };
    expect([books.of("B2.2"), books.of("B2"), books.of("IE8"), books.of("IELTS")]).toEqual(["Prepare 6", "Prepare 6", undefined, undefined]);
    books.set("B2.2", "Mindset", "gv-lan");
    expect([books.of("B2.2"), books.of("B2.3")]).toEqual(["Mindset", "Prepare 6"]);
    expect(books.known()).toEqual(["Mindset", "Prepare 6"]);
    books.clear("B2.2");
    expect(books.of("B2.2")).toBe("Prepare 6");
    expect(() => books.set("B2.3", " ", "gv-lan")).toThrow(RangeError);
  });
});
