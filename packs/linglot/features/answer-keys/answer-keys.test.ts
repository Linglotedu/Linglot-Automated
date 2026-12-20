import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { AnswerKeyStore, ClassBooks } from "../../src/domain/keys.js";
import { ClassStore, createLinglotPack, type LinglotEvents } from "../../src/index.js";
import { itemsOfPage } from "./engine.js";
import { answerKeysMigrations } from "./migrations.js";
import { answerKeysIntents } from "./intents.js";
import { bookName, parseTypedKey } from "./parse.js";

const FEATURE = "answer-keys";
const GV = "gv-co-lan";
const GV2 = "gv-thay-nam";
const STUDENT = "hs-hien";
/** Made-up ids: B2.2's GV is cô Lan, B2.3's is thầy Nam; both classes work from the same book. */
const PG = "g-pg-b2-2-hien";
const BOOK = "book-b2-sb";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** Tuesday 22/12/2026 10:00. B2.2 (cô Lan) and B2.3 (thầy Nam) on the same book through the level's entry. */
async function start(mode: Mode = "auto", settings: Record<string, unknown> = { "answer-keys.books": { B2: BOOK } }): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 22, 10, 0),
    enabled: [FEATURE],
    modes: { [FEATURE]: mode },
    settings,
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  const classes = new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} });
  classes.upsert("B2.2", { gvId: GV, startDate: "2026-09-07" }, "test");
  classes.upsert("B2.3", { gvId: GV2, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: "B2.2" });
  d.grantRole(GV2, "gv", { classId: "B2.3" });
  const at = t.clock.now();
  d.upsertGroup({ zaloId: PG, name: PG, memberCount: 3 });
  d.classifyGroup(PG, { kind: "private", classId: "B2.2", confidence: 1, evidence: { source: "person", detail: "test", at } });
  d.setMemberRole(PG, STUDENT, { role: "hs", confidence: 1, evidence: { source: "person", detail: "test", at } });
  return t;
}

const keys = (t: TestBot) => new AnswerKeyStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
const books = (t: TestBot) => new ClassBooks({ db: t.bot.services.db, clock: t.clock, configured: () => ({ B2: BOOK }) });
const rows = (t: TestBot) => t.bot.services.db.prepare("SELECT book_id, page, state, version, items_json FROM p_linglot_answer_keys ORDER BY version").all() as { book_id: string; page: number; state: string; version: number; items_json: string }[];
const photo = (n: number): AttachmentRef => ({ kind: "photo", refId: `k${n}`, url: `https://photo.example.test/k${n}.jpg` });
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const isKeyRead = (input: AiInput): boolean => (input.images?.length ?? 0) > 0 && (input.system ?? "").includes("teacher's book");
const openAsks = (t: TestBot): number => (t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks WHERE state = 'open'").get() as { n: number }).n;
const dm = { threadKind: "user" as const };
type Bus = {
  emit(name: "key.missing", e: LinglotEvents["key.missing"]): Promise<void>;
  on(name: "key.approved", fn: (e: LinglotEvents["key.approved"]) => void): void;
};
const bus = (t: TestBot): Bus => t.bot.services.events as unknown as Bus;

/** Page 24 as the vision tier reads it: exercise 1 with three items, exercise 2 with two. */
const PAGE_24 = {
  page: 24,
  exercises: [
    { exercise: "1", items: [{ item: "1", answers: ["went"] }, { item: "2", answers: ["saw"] }, { item: "3", answers: ["has gone"] }] },
    { exercise: "2", items: [{ item: "1", answers: ["a"] }, { item: "2", answers: ["c"] }] },
  ],
};

/** Cô Lan sends the photo of page 24 and "Đáp án trang 24 sách B2 nhé" in her direct message. */
async function sendPage24(t: TestBot, from = GV): Promise<void> {
  t.channel.addMedia("k1", "trang đáp án", "image/jpeg");
  t.ai.reply(isKeyRead, PAGE_24);
  await t.say(from, from, "", { ...dm, msgId: "p1", attachments: [photo(1)] });
  await t.say(from, from, "Đáp án trang 24 sách B2 nhé", { ...dm, msgId: "p2" });
  await t.flush();
}

describe("answer-keys: parsing", () => {
  it("reads a typed key, one exercise or several, with accepted variants", () => {
    expect(parseTypedKey("1 went, 2 saw/seen, 3 ‘has gone’.", "1")).toEqual({
      items: [
        { exercise: "1", item: "1", answers: ["went"] },
        { exercise: "1", item: "2", answers: ["saw", "seen"] },
        { exercise: "1", item: "3", answers: ["has gone"] },
      ],
      bad: [],
    });
    expect(parseTypedKey("bài 1: 1. went 2. saw; bài 2: 1 a, 2 c").items.map((i) => `${i.exercise}/${i.item}=${i.answers.join("|")}`)).toEqual(["1/1=went", "1/2=saw", "2/1=a", "2/2=c"]);
  });

  it("never files items under a guessed exercise, and names what it could not read", () => {
    expect(parseTypedKey("1 went, 2 saw")).toMatchObject({ items: [], bad: ["1 went", "2 saw"] });
    expect(parseTypedKey("1 went, two saw", "1")).toMatchObject({ bad: ["two saw"] });
  });

  it("drops the politeness after a book's name, and items the page shows without an answer", () => {
    expect(bookName("B2 nhé ạ")).toBe("B2");
    expect(bookName("Prepare 6")).toBe("Prepare 6");
    expect(itemsOfPage({ page: 3, exercises: [{ exercise: "Bài 1", items: [{ item: "1", answers: ["went "] }, { item: "2", answers: [] }] }] })).toEqual({
      items: [{ exercise: "1", item: "1", answers: ["went"] }],
      unread: ["1/2"],
    });
  });

  it("reads a 10,000-character line of politeness in under 50 ms (no backtracking)", () => {
    const lines = [
      `b2${" nhe a".repeat(1_700)} x`,
      `bo cau 3${" nhe".repeat(2_500)}x`,
      `bo cau 3${" , nhe".repeat(1_700)}x`,
      `cau 3 khong tinh${" nhe".repeat(2_500)}x`,
      `dap an trang 24 sach b2${" nhe a".repeat(1_700)} x`,
      `xem dap an trang 24 sach b2${" nhe a".repeat(1_700)} x`,
      `dap an trang 24 sach${" b2 :".repeat(2_500)}\nx`,
    ];
    for (const line of lines) {
      const t0 = performance.now();
      bookName(line);
      for (const intent of answerKeysIntents) for (const p of intent.patterns) new RegExp(p.source, `${p.flags}d`).exec(line);
      expect(performance.now() - t0).toBeLessThan(50);
    }
    expect(bookName("B2 nhé ạ.")).toBe("B2");
    expect(bookName("Prepare 6 giúp em nhé")).toBe("Prepare 6");
  });

  it("keeps its tables additive and prefixed", () => {
    for (const m of answerKeysMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

describe("answer-keys: adding a key", () => {
  it("photo → numbered read-back by DM → “ok” → approved, and used by a second class on the same book", async () => {
    const t = await start();
    await sendPage24(t);
    const dmText = textsTo(t, GV).join("\n");
    expect(dmText).toContain("Đáp án trang 24, sách book-b2-sb:\nBài 1\n1. went\n2. saw\n3. has gone\nBài 2\n1. a\n2. c");
    expect(dmText).toContain("trả lời “ok”");
    expect(dmText).toContain("Bản đọc lại đáp án trang 24 sách book-b2-sb (5 câu) ở trên (#A1).");
    expect(rows(t)).toMatchObject([{ book_id: BOOK, page: 24, state: "draft" }]);
    expect(keys(t).forPage(BOOK, 24)).toBeUndefined();
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    expect(rows(t)).toMatchObject([{ state: "approved", version: 1 }]);
    // B2.3 (thầy Nam's class) is on the same book: the same key grades it.
    expect(books(t).of("B2.3")).toBe(BOOK);
    expect(keys(t).forPage(books(t).of("B2.3") as string, 24)?.items).toHaveLength(5);
    expect(t.ai.calls.map((c) => [c.method, c.tier])).toEqual([["extract", "vision"]]);
  });

  it("an edit before “ok” changes only that item, and the “ok” stores the edited list", async () => {
    const t = await start();
    await sendPage24(t);
    await t.say(GV, GV, "bài 1 câu 3 là has gone/has been", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Đã sửa trong bản nháp: trang 24 sách book-b2-sb, bài 1 câu 3: has gone → has gone / has been.");
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    const k = keys(t).forPage(BOOK, 24);
    expect(k?.version).toBe(1);
    expect(k?.items).toEqual([
      { exercise: "1", item: "1", answers: ["went"] },
      { exercise: "1", item: "2", answers: ["saw"] },
      { exercise: "1", item: "3", answers: ["has gone", "has been"] },
      { exercise: "2", item: "1", answers: ["a"] },
      { exercise: "2", item: "2", answers: ["c"] },
    ]);
  });

  it("takes a typed key, with no photo and no AI", async () => {
    const t = await start();
    await t.say(GV, GV, "đáp án trang 30 bài 2: 1 went, 2 saw/seen", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Đáp án trang 30, sách book-b2-sb:\nBài 2\n1. went\n2. saw / seen");
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    expect(keys(t).forPage(BOOK, 30)?.items).toEqual([{ exercise: "2", item: "1", answers: ["went"] }, { exercise: "2", item: "2", answers: ["saw", "seen"] }]);
    expect(t.ai.calls).toEqual([]);
  });

  it("never creates a key from a student's photo in a private group", async () => {
    const t = await start();
    t.channel.addMedia("k1", "trang đáp án", "image/jpeg");
    t.ai.reply(isKeyRead, PAGE_24);
    await t.say(PG, STUDENT, "Đáp án trang 24 sách B2", { msgId: "s1", attachments: [photo(1)] });
    await t.flush();
    expect(rows(t)).toEqual([]);
    expect(openAsks(t)).toBe(0);
    expect(t.ai.calls.filter((c) => c.tier === "vision")).toEqual([]);
    expect(textsTo(t, PG)).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM f_answer_keys_photos").get()).toEqual({ n: 0 });
  });

  it("in shadow mode the read-back is a trial draft and nothing is stored", async () => {
    const t = await start("shadow");
    await sendPage24(t);
    const out = await t.bot.services.commands.run({ action: "key.add", args: { page: 24, book: "B2", exercise: "1", items: "1 went" }, requester: { kind: "person", zaloId: GV, threadId: GV }, reason: "test" });
    expect(out.result?.messageVi).toContain("(Chế độ thử: chưa lưu gì.) Đáp án trang 24, sách book-b2-sb:");
    expect(rows(t)).toEqual([]);
    expect(openAsks(t)).toBe(0);
    expect(keys(t).forPage(BOOK, 24)).toBeUndefined();
  });

  it("refuses a book nobody uses, and a photo whose page differs from the one typed", async () => {
    const t = await start();
    await t.say(GV, GV, "đáp án trang 30 sách Prepre 6 bài 1: 1 went", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("chưa biết sách “Prepre 6”");
    t.channel.addMedia("k1", "trang đáp án", "image/jpeg");
    t.ai.reply(isKeyRead, PAGE_24);
    await t.say(GV, GV, "Đáp án trang 25", { ...dm, msgId: "p9", attachments: [photo(1)] });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Ảnh là trang 24 nhưng thầy cô ghi trang 25");
    expect(rows(t)).toEqual([]);
  });
});

describe("answer-keys: fixing a stored key", () => {
  it("“bài 1 câu 2 chấp nhận cả seen” is read back, then makes a new version on “ok”", async () => {
    const t = await start();
    await sendPage24(t);
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    const approved: string[] = [];
    bus(t).on("key.approved", (e) => {
      approved.push(String(e.version));
    });
    await t.say(GV, GV, "Bài 1 câu 2 chấp nhận cả 'seen'", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Sửa đáp án trang 24 sách book-b2-sb, bài 1 câu 2: chấp nhận cả “seen” (đang có: saw)?");
    expect(keys(t).forPage(BOOK, 24)?.version).toBe(1);
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    const k = keys(t).forPage(BOOK, 24);
    expect(k?.version).toBe(2);
    expect(k?.items[1]).toEqual({ exercise: "1", item: "2", answers: ["saw", "seen"] });
    expect(rows(t).map((r) => r.state)).toEqual(["replaced", "approved"]);
    expect(approved).toEqual(["2"]);
  });

  it("“bỏ câu 4, không tính” asks which exercise when the item number is in two, and excludes it when it is not", async () => {
    const t = await start();
    await sendPage24(t);
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    await t.say(GV, GV, "bỏ câu 2, không tính", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Câu 2 của bài nào ạ?");
    await t.say(GV, GV, "bỏ câu 3, không tính", dm);
    await t.flush();
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    expect(keys(t).forPage(BOOK, 24)?.items[2]).toEqual({ exercise: "1", item: "3", answers: ["has gone"], excluded: true });
  });
});

describe("answer-keys: only the books of one's own classes", () => {
  it("a GV cannot add or change the key of a book only another class uses; the BQL can", async () => {
    const t = await start("auto", { "answer-keys.books": { "B2.2": "Prepare 7", "B2.3": "Prepare 8" } });
    await t.say(GV, GV, "đáp án trang 24 sách Prepare 7 bài 1: 1 went, 2 saw", dm);
    await t.flush();
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    expect(keys(t).forPage("Prepare 7", 24)?.state).toBe("approved");
    const before = rows(t);
    await t.say(GV2, GV2, "trang 24 sách Prepare 7 bài 1 câu 1 là gone", dm);
    await t.flush();
    await t.say(GV2, GV2, "đáp án trang 24 sách Prepare 7 bài 1: 1 gone, 2 seen", dm);
    await t.flush();
    await t.say(GV2, GV2, "ok", dm);
    await t.flush();
    const nam = textsTo(t, GV2).join("\n");
    expect(nam).toContain("Sách Prepare 7 không phải sách của lớp");
    expect(nam).not.toContain("Sửa đáp án");
    expect(rows(t)).toEqual(before);
    expect(keys(t).forPage("Prepare 7", 24)?.items[0]?.answers).toEqual(["went"]);
    // The management is not bound to a class.
    t.bot.services.directory.grantRole("bql-1", "bql");
    await t.say("bql-1", "bql-1", "trang 24 sách Prepare 7 bài 1 câu 1 là gone", dm);
    await t.flush();
    expect(textsTo(t, "bql-1").join("\n")).toContain("Sửa đáp án trang 24 sách Prepare 7, bài 1 câu 1");
  });
});

describe("answer-keys: asking for what is missing", () => {
  it("asks the class's GV in one message a day, never twice for the same page", async () => {
    const t = await start();
    const ev = bus(t);
    await ev.emit("key.missing", { classId: "B2.2", bookId: BOOK, page: 24 });
    await ev.emit("key.missing", { classId: "B2.2", bookId: BOOK, page: 26 });
    await ev.emit("key.missing", { classId: "B2.3", bookId: BOOK, page: 24 });
    // Wednesday 08:00: one message to cô Lan with both pages; thầy Nam is not asked for the page already asked.
    await t.run(22 * 3_600_000);
    await t.flush();
    const lan = textsTo(t, GV);
    expect(lan).toHaveLength(1);
    expect(lan[0]).toContain("- sách book-b2-sb, trang 24 (lớp B2.2)\n- sách book-b2-sb, trang 26 (lớp B2.2)");
    expect(textsTo(t, GV2)).toEqual([]);
    // The same page again: never asked a second time, on any later day.
    await ev.emit("key.missing", { classId: "B2.2", bookId: BOOK, page: 24 });
    await t.run(24 * 3_600_000);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
  });

  it("asks once which book a class uses, and stores the GV's answer after “ok”", async () => {
    const t = await start("auto", {});
    await bus(t).emit("key.missing", { classId: "B2.2" });
    await t.run(22 * 3_600_000);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Lớp B2.2 dùng sách nào ạ?");
    await t.say(GV, GV, "lớp B2.2 dùng sách Prepare 6", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Ghi: lớp B2.2 dùng sách Prepare 6?");
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    expect(new ClassBooks({ db: t.bot.services.db, clock: t.clock, configured: () => ({}) }).of("B2.2")).toBe("Prepare 6");
    await bus(t).emit("key.missing", { classId: "B2.2" });
    await t.run(24 * 3_600_000);
    await t.flush();
    expect(textsTo(t, GV).filter((x) => x.includes("dùng sách nào"))).toHaveLength(1);
  });
});
