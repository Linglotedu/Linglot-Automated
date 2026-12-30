import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { printedKeyOf } from "../grading/printed-key.js";
import { placesOf, questionOf } from "../media/places.js";
import { AnswerKeyStore } from "./keys.js";
import { Library } from "./library.js";
import { loadPreparedBook } from "./prepared-book.js";

type Sheet = Record<string, unknown>;
const sheet = (pages: number[], more: Sheet = {}): Sheet => ({ pages, tasks: "", key: [], ...more });
const item = (n: number, ...answers: string[]) => ({ exercise: "1", item: String(n), answers });

describe("loadPreparedBook", () => {
  let t: DomainDb;
  let root: string;
  let dir: string;
  let library: Library;
  let keys: AnswerKeyStore;
  beforeEach(() => {
    t = domainDb();
    root = dirname(t.db.name);
    dir = join(root, "prepared");
    library = new Library({ db: t.db, clock: t.clock, dir: join(root, "media", "kept", "books") });
    keys = new AnswerKeyStore({ db: t.db, clock: t.clock, emit: t.emit });
  });
  afterEach(() => t.close());

  const write = (sheets: Sheet[], pictures: number[], more: Sheet = {}): void => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    writeFileSync(join(dir, "book.json"), JSON.stringify({ bookId: "Prepare 5", title: "Workbook Prepare 5", answersFrom: "Teacher's Book Prepare 5", sheets, ...more }));
    for (const n of pictures) writeFileSync(join(dir, `${String(n).padStart(4, "0")}.jpg`), `ảnh ${n}`);
  };
  const load = () => loadPreparedBook(dir, { db: t.db, clock: t.clock, dataDir: root });

  it("puts a book in with its pages and answers, and again in place of the copy before", async () => {
    write([sheet([]), sheet([24], { tasks: "Complete the sentences.", key: [item(1, "went"), item(2, "saw", "seen")] }), sheet([25])], [1, 2, 3]);
    expect(await load()).toEqual({ title: "Workbook Prepare 5", replaced: false, sheets: 3, pages: 2, keys: 1, teachers: [] });
    const [q] = library.questionPages("prepare 5", [24]);
    expect(q && [readFileSync(q.path, "utf8"), q.workbook, library.printedKey(q)?.title]).toEqual(["ảnh 2", true, "Teacher's Book Prepare 5"]);
    expect(keys.forPage("Prepare 5", 24)?.items).toEqual([item(1, "went"), item(2, "saw", "seen")]);
    const before = keys.forPage("Prepare 5", 24)?.id;

    // The same folder again changes nothing; only the pictures that changed need to be there.
    await load();
    expect(keys.forPage("Prepare 5", 24)?.id).toBe(before);
    write([sheet([]), sheet([24], { key: [item(1, "gone")] }), sheet([25], { key: [item(1, "late")] })], [2]);
    expect(await load()).toMatchObject({ replaced: true, keys: 2 });
    expect(library.ready("Prepare 5")).toHaveLength(1);
    expect([24, 25].map((p) => keys.forPage("Prepare 5", p)?.items)).toEqual([[item(1, "gone")], [item(1, "late")]]);
  });

  it("takes along where the questions of a page stand, and says which of these files has a mistake", async () => {
    write([sheet([24], { key: [item(1, "went")] }), sheet([25])], [1, 2]);
    const places = { "Bài 1": { box: [0.1, 0.2, 0.9, 0.4], items: { "1": { lines: [[0.1, 0.25, 0.6, 0.26]], gaps: [[0.3, 0.26, 0.4]], end: 0.27, words: [["The", 0.12, 0.15, 0]] } } } };
    writeFileSync(join(dir, "0001.places.json"), JSON.stringify(places));
    await load();
    const [q] = library.questionPages("prepare 5", [24]);
    const kept = await placesOf(q?.path ?? "");
    expect([questionOf(kept, "1", "1")?.end, questionOf(kept, "1", "1b")?.gaps, questionOf(kept, "2", "1")]).toEqual([0.27, [[0.3, 0.26, 0.4]], undefined]);
    expect(await placesOf(library.questionPages("prepare 5", [25])[0]?.path ?? "")).toBeUndefined();
    // A line lower than the page: nothing is loaded.
    writeFileSync(join(dir, "0001.places.json"), JSON.stringify({ "1": { ...places["Bài 1"], box: [0.1, 0.2, 0.9, 14] } }));
    writeFileSync(join(dir, "0002.jpg"), "ảnh mới");
    await expect(load()).rejects.toThrow(/0001\.places\.json/u);
    expect(readFileSync(library.questionPages("prepare 5", [25])[0]?.path ?? "", "utf8")).toBe("ảnh 2");
  });

  it("leaves a teacher's correction alone, and forgets an answer the book no longer gives", async () => {
    write([sheet([24], { key: [item(1, "went")] }), sheet([25], { key: [item(1, "saw")] })], [1, 2]);
    await load();
    const had = keys.forPage("Prepare 5", 24);
    keys.fix(had?.id ?? "", { kind: "answers", exercise: "1", item: "1", answers: ["had gone"] }, "gv-lan");
    write([sheet([24], { key: [item(1, "goes")] }), sheet([25])], []);
    expect((await load()).teachers).toEqual([24]);
    expect(keys.forPage("Prepare 5", 24)?.items[0]?.answers).toEqual(["had gone"]);
    expect(keys.forPage("Prepare 5", 25)?.items).toEqual([]); // nothing to fill in there: nobody is asked for its answers
    expect(keys.count()).toBe(1);
  });

  it("looks first where the page number and the instructions agree, and gives every page of the work its turn", () => {
    const sheets = (words: string) => [24, 25, 60].map((page) => ({ pages: [page], tasks: `Complete the ${words} on page ${["one", "two", "three"][[24, 25, 60].indexOf(page)]} with the verbs from the box.` }));
    for (const [n, words] of ["sentences about sport", "email from Lucy", "article about robots", "phrases about music"].entries()) library.put(`b${n}`, { bookId: `Prepare ${n}`, title: `Student's Book Prepare ${n}`, by: "gv-lan", sheets: sheets(words) });
    const where = (work: Partial<Parameters<Library["likelyPages"]>[1]>, bookId?: string) => library.likelyPages(bookId, { seen: [], named: [], near: [], ...work }, 4).map((q) => `${q.bookId.slice(-1)}/${q.page}`);
    const robots = "Complete the article about robots on page two with the verbs from the box";
    // Four books have a page 25: the one with these exercises is looked at first, not the first by name.
    expect(where({ seen: [robots], named: [25] })[0]).toBe("2/25");
    // Two pages of work: neither pushes the other out.
    expect(where({ seen: [robots, "Complete the email from Lucy on page three with the verbs from the box"] }).slice(0, 2)).toEqual(["2/25", "1/60"]);
    expect(where({ named: [25], near: [24] })).toEqual(["0/25", "1/25", "2/25", "3/25"]);
    expect(where({ named: [25], near: [24] }, "Prepare 3")).toEqual(["3/25", "3/24"]);
  });

  it("keeps a student's book beside the workbook: a page of the same number with its own answers, which are no homework keys", async () => {
    const tasks = "Match the sentences to the rules about time.";
    write([sheet([24], { tasks, key: [item(1, "went")] })], [1]);
    await load();
    keys.fix(keys.forPage("Prepare 5", 24)?.id ?? "", { kind: "answers", exercise: "1", item: "1", answers: ["had gone"] }, "gv-lan");
    write([sheet([24], { tasks, key: [item(1, "c")] }), sheet([25])], [1, 2], { title: "Student's Book Prepare 5" });
    expect((await load()).teachers).toEqual([]);
    const answers = (list: ReturnType<Library["questionPages"]>) => list.map((q) => [q.title, printedKeyOf({ library, keys }, q)?.items[0]?.answers]);
    const both = [["Student's Book Prepare 5", ["c"]], ["Workbook Prepare 5", ["had gone"]]];
    expect(answers(library.questionPages("Prepare 5", [24]))).toEqual(both);
    expect(answers(library.pagesWithTasks("Prepare 5", tasks))).toEqual(both);
    expect(answers(library.questionPages("Prepare 5", [25]))).toEqual([["Student's Book Prepare 5", undefined]]);
    expect(keys.approvedPages("Prepare 5")).toEqual([24]);
  });

  it("names every mistake and writes nothing", async () => {
    write([sheet([24]), sheet([24]), sheet([25], { key: [item(1, "a"), item(1, "b")] })], [1, 2, 3]);
    await expect(load()).rejects.toThrow(/page 24 is there twice[\s\S]*item 1\/1 is there twice/u);
    write([sheet([24]), sheet([25])], [1]);
    await expect(load()).rejects.toThrow("0002.jpg");
    write([sheet([24])], [1], { title: "Prepare 5" });
    await expect(load()).rejects.toThrow("Workbook");
    expect(library.ready()).toEqual([]);
  });
});
