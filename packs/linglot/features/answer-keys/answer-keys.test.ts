import { createCanvas } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";
import { foldVi, lintAdditive, lintFeatureTables, vnDate, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { calls, createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
import { AnswerKeyStore, ClassBooks } from "../../src/domain/keys.js";
import { ClassStore, createLinglotPack, type LinglotEvents } from "../../src/index.js";
import { TeacherTasks } from "../../src/domain/teacher-tasks.js";
import { samplePdf } from "../../src/media/pages.js";
import { itemsOfPage, type Ctx } from "./engine.js";
import { answerKeysMigrations } from "./migrations.js";
import { NO_KEY } from "./no-key.js";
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

/** The scripted AI takes exactly this message to mean this tool: what the words said, as the model would pick it. */
const asks = (t: TestBot, text: string, action: string, args: Record<string, unknown>): void => void t.ai.reply((i) => isTurn(i) && messageOf(i).startsWith(text), calls(action, args));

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
  asks(t, "Đáp án trang 24 sách B2 nhé", "key.add", { page: 24, book: "B2" });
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
    expect(itemsOfPage({ exercises: [{ exercise: "Bài 1", items: [{ item: "1", answers: ["went "] }, { item: "2", answers: [] }] }] })).toEqual({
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
      expect(performance.now() - t0).toBeLessThan(50);
    }
    expect(bookName("B2 nhé ạ.")).toBe("B2");
    expect(bookName("Prepare 6 giúp em nhé")).toBe("Prepare 6");
  });

  it("hears that there is no key, and “chưa có” is not that", () => {
    const yes = ["không có đáp án", "ko có key", "em tự chấm đi", "cứ chấm đi", "Dạ không có đáp án đâu em ơi, em cứ tự chấm nhé", "trang 24 không có đáp án", "không có key thì em tự giải rồi chấm đi", "no key, just mark it yourself", "there is no answer key"];
    const not = ["chưa có đáp án", "không có đáp án thì hỏi cô Mai", "em chấm bài này", "đáp án đây em", "cứ gửi đi", "bài này không có gì khó"];
    expect(yes.filter((x) => !NO_KEY.test(foldVi(x)))).toEqual([]);
    expect(not.filter((x) => NO_KEY.test(foldVi(x)))).toEqual([]);
    const t0 = performance.now();
    for (const s of ["khong co key ".repeat(900), `em ${"cu tu ".repeat(26)}x`, `khong co dap an${" em".repeat(45)} x`]) NO_KEY.test(s);
    expect(performance.now() - t0).toBeLessThan(200);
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
    expect(t.ai.calls.filter((c) => isKeyRead(c.input))).toHaveLength(1); // the photo is read once
  });

  it("an edit before “ok” changes only that item, and the “ok” stores the edited list", async () => {
    const t = await start();
    await sendPage24(t);
    asks(t, "bài 1 câu 3 là has gone/has been", "key.fix", { exercise: "1", item: "3", change: "answers", answer: "has gone/has been" });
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

  it("takes a typed key, with no photo", async () => {
    const t = await start();
    asks(t, "đáp án trang 30 bài 2: 1 went, 2 saw/seen", "key.add", { page: 30, exercise: "2", items: "1 went, 2 saw/seen" });
    await t.say(GV, GV, "đáp án trang 30 bài 2: 1 went, 2 saw/seen", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Đã lưu đáp án trang 30 sách book-b2-sb (2 câu)");
    expect(keys(t).forPage(BOOK, 30)?.items).toEqual([{ exercise: "2", item: "1", answers: ["went"] }, { exercise: "2", item: "2", answers: ["saw", "seen"] }]);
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

  it("in shadow mode a typed key is kept all the same: trial mode holds back messages, not what he is told", async () => {
    const t = await start("shadow");
    await sendPage24(t);
    const out = await t.bot.services.commands.run({ action: "key.add", args: { page: 24, book: "B2", exercise: "1", items: "1 went" }, requester: { kind: "person", zaloId: GV, threadId: GV }, reason: "test" });
    expect(out.result?.messageVi).toContain("Đã lưu đáp án trang 24");
    expect(keys(t).forPage(BOOK, 24)?.items).toHaveLength(1);
  });

  it("asks about a book nobody uses, and about a photo whose page differs from the one typed", async () => {
    const t = await start();
    asks(t, "đáp án trang 30 sách Prepre 6 bài 1: 1 went", "key.add", { page: 30, book: "Prepre 6", exercise: "1", items: "1 went" });
    asks(t, "Đáp án trang 25", "key.add", { page: 25 });
    await t.say(GV, GV, "đáp án trang 30 sách Prepre 6 bài 1: 1 went", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Sách “Prepre 6” em chưa gặp");
    t.channel.addMedia("k1", "trang đáp án", "image/jpeg");
    t.ai.reply(isKeyRead, PAGE_24);
    await t.say(GV, GV, "Đáp án trang 25", { ...dm, msgId: "p9", attachments: [photo(1)] });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Ảnh này là trang 24, còn thầy cô nói trang 25");
    expect(rows(t)).toEqual([]);
  });

  it("keeps an item whose answers are only samples as an open question", async () => {
    const t = await start();
    asks(t, "đáp án trang 30 bài 2: 1 went, 2 I like it", "key.add", { page: 30, exercise: "2", items: "1 went, 2 I like it" });
    asks(t, "bài 2 câu 2 là câu mở", "key.fix", { exercise: "2", item: "2", change: "open" });
    await t.say(GV, GV, "đáp án trang 30 bài 2: 1 went, 2 I like it", dm);
    await t.flush();
    await t.say(GV, GV, "bài 2 câu 2 là câu mở", dm);
    await t.flush();
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    expect(keys(t).forPage(BOOK, 30)?.items).toEqual([{ exercise: "2", item: "1", answers: ["went"] }, { exercise: "2", item: "2", answers: ["I like it"], open: true }]);
  });
});

describe("answer-keys: fixing a stored key", () => {
  it("“bài 1 câu 2 chấp nhận cả seen” makes a new version at once, and he says what changed", async () => {
    const t = await start();
    await sendPage24(t);
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    asks(t, "Bài 1 câu 2 chấp nhận cả 'seen'", "key.fix", { exercise: "1", item: "2", change: "variant", answer: "seen" });
    const approved: string[] = [];
    bus(t).on("key.approved", (e) => {
      approved.push(String(e.version));
    });
    await t.say(GV, GV, "Bài 1 câu 2 chấp nhận cả 'seen'", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Đã sửa: trang 24 sách book-b2-sb, bài 1 câu 2: chấp nhận cả “seen” (đang có: saw)");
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
    asks(t, "bỏ câu 2, không tính", "key.fix", { item: "2", change: "exclude" });
    asks(t, "bỏ câu 3, không tính", "key.fix", { item: "3", change: "exclude" });
    await t.say(GV, GV, "bỏ câu 2, không tính", dm);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Câu 2 của bài nào ạ: bài 1, 2?");
    await t.say(GV, GV, "bỏ câu 3, không tính", dm);
    await t.flush();
    await t.say(GV, GV, "ok", dm);
    await t.flush();
    expect(keys(t).forPage(BOOK, 24)?.items[2]).toEqual({ exercise: "1", item: "3", answers: ["has gone"], excluded: true });
  });
});

describe("answer-keys: only the books of one's own classes", () => {
  it("a GV cannot add or change the key of a book only another class uses; the BQL can", async () => {
    const t = await start();
    books(t).set("B2.2", "Prepare 7", GV);
    books(t).set("B2.3", "Prepare 8", GV2);
    asks(t, "đáp án trang 24 sách Prepare 7 bài 1: 1 went, 2 saw", "key.add", { page: 24, book: "Prepare 7", exercise: "1", items: "1 went, 2 saw" });
    asks(t, "trang 24 sách Prepare 7 bài 1 câu 1 là gone", "key.fix", { page: 24, book: "Prepare 7", exercise: "1", item: "1", change: "answers", answer: "gone" });
    asks(t, "đáp án trang 24 sách Prepare 7 bài 1: 1 gone, 2 seen", "key.add", { page: 24, book: "Prepare 7", exercise: "1", items: "1 gone, 2 seen" });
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
    expect(nam).not.toContain("Đã sửa");
    expect(rows(t)).toEqual(before);
    expect(keys(t).forPage("Prepare 7", 24)?.items[0]?.answers).toEqual(["went"]);
    // The management is not bound to a class.
    t.bot.services.directory.grantRole("bql-1", "bql");
    await t.say("bql-1", "bql-1", "trang 24 sách Prepare 7 bài 1 câu 1 là gone", dm);
    await t.flush();
    expect(textsTo(t, "bql-1").join("\n")).toContain("Đã sửa: trang 24 sách Prepare 7, bài 1 câu 1");
  });
});

const TEACHERS = "g-gv-b2-2";
/** B2.2's confirmed teacher group and main group. */
function groups(t: TestBot, classId = "B2.2"): void {
  const d = t.bot.services.directory;
  const evidence = { source: "person" as const, detail: "test", at: t.clock.now() };
  for (const [id, kind] of [[TEACHERS, "teachers"], ["g-chinh-b2-2", "main"]] as const) {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 5 });
    d.classifyGroup(id, { kind, classId, confidence: 1, evidence });
  }
}
const tasks = (t: TestBot, classId = "B2.2"): string[] => new TeacherTasks({ db: t.bot.services.db, clock: t.clock }).openTasks(classId).map((x) => x.text.vi);
/** Minutes on the test clock, each with real time for the job that reads sheets. */
async function minutes(t: TestBot, n: number): Promise<void> {
  const busy = (t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx).pack.busy;
  for (let i = 0; i < n; i++) {
    await t.run(60_000);
    for (let k = 0; k < 1500 && (k < 3 || busy.has("answer-keys:files")); k++) await new Promise((r) => setTimeout(r, 15));
    await t.flush();
  }
}
/** A drawn sheet; every sheet is another picture. */
function sheet(n: number): Buffer {
  const c = createCanvas(700, 900);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 700, 900);
  g.fillStyle = "#000";
  for (let i = 0; i < 12; i++) g.fillRect(60, 60 + i * 60, 100 + ((n * 97 + i * 53) % 450), 18);
  return c.toBuffer("image/jpeg");
}

describe("answer-keys: asking for what is missing", () => {
  it("asks in the teacher group the moment pages are set in the main group without a key, once, as a task that closes when the key is there", async () => {
    const t = await start();
    groups(t);
    await t.say("g-chinh-b2-2", STUDENT, "Workbook trang 60 khó quá");
    await t.say("g-chinh-b2-2", GV, "Các em làm Workbook trang 24, 26 bài 1 nhé");
    await t.run(60_000);
    await t.flush();
    const asked = t.channel.sent.filter((m) => m.threadId === TEACHERS);
    expect(asked.map((m) => m.text)).toEqual(["Cô (Thầy) ơi, bài Workbook trang 24, 26 lớp B2.2 em chưa có đáp án để chấm. Thầy (cô) chụp trang đáp án gửi vào đây giúp em nhé."]);
    expect(asked[0]?.mentionIds).toEqual([GV]);
    expect(tasks(t)).toEqual(["gửi đáp án Workbook trang 24, 26 lớp B2.2"]);
    await bus(t).emit("key.missing", { classId: "B2.2", bookId: BOOK, page: 24 });
    await t.run(24 * 3_600_000);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    const k = keys(t);
    k.approve(k.draft({ bookId: BOOK, page: 24, items: [{ exercise: "1", item: "1", answers: ["a"] }], by: GV }).id, GV);
    await t.run(60_000);
    expect(tasks(t)).toHaveLength(1);
    k.approve(k.draft({ bookId: BOOK, page: 26, items: [{ exercise: "1", item: "1", answers: ["a"] }], by: GV }).id, GV);
    await t.run(60_000);
    expect(tasks(t)).toEqual([]);
  });

  it("asks a class that is off on its first morning back, never at midnight", async () => {
    const t = await start();
    groups(t);
    const { db, directory } = t.bot.services;
    new ClassStore({ db, clock: t.clock, directory, emit: () => {} }).addBreak("B2.2", "2026-12-22", "2026-12-22", "nghỉ lễ", "test");
    await bus(t).emit("key.missing", { classId: "B2.2", bookId: BOOK, page: 24 });
    await t.run(vnDate(2026, 12, 23, 6, 58).getTime() - t.clock.now().getTime());
    expect(textsTo(t, TEACHERS)).toEqual([]);
    await t.run(4 * 60_000);
    await t.flush();
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringContaining("trang 24")]);
  });

  it("does not ask again within an hour of its last message to the group; what was noted meanwhile goes together (BS-8)", async () => {
    const t = await start();
    groups(t);
    const missing = async (page: number) => bus(t).emit("key.missing", { classId: "B2.2", bookId: BOOK, page });
    await missing(24);
    await t.run(60_000);
    await t.flush();
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    await missing(26);
    await t.run(20 * 60_000);
    await missing(28);
    await t.run(38 * 60_000);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    await t.run(3 * 60_000);
    await t.flush();
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringContaining("trang 24"), expect.stringContaining("trang 26, 28")]);
  });

  it("asks which book a class uses when its level has none, and stores the answer at once", async () => {
    const t = await start("auto", {});
    (t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx).pack.classes.upsert("IE8", { gvId: GV }, "test");
    t.bot.services.directory.grantRole(GV, "gv", { classId: "IE8" });
    groups(t, "IE8");
    asks(t, "lớp IE8 dùng sách Mindset", "key.book", { classId: "IE8", book: "Mindset" });
    for (const classId of ["B2.2", "IE8"]) await bus(t).emit("key.missing", { classId });
    await t.run(60_000);
    await t.flush();
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringContaining("Em chưa biết lớp IE8 đang dùng sách Workbook nào")]);
    expect(tasks(t, "IE8")).toHaveLength(1);
    await t.say(TEACHERS, GV, "lớp IE8 dùng sách Mindset", { mentions: ["fake-account"] });
    await t.flush();
    expect(textsTo(t, TEACHERS).join("\n")).toContain("Đã ghi: lớp IE8 dùng sách Mindset");
    expect(books(t).of("IE8")).toBe("Mindset");
    await t.run(60_000);
    expect(tasks(t, "IE8")).toEqual([]);
  });
});

describe("answer-keys: photos and files", () => {
  it("reads a photo sent in the teacher group that was asked for it, without a command; “duyệt” there stores it", async () => {
    const t = await start();
    groups(t);
    t.ai.reply(isKeyRead, { exercises: PAGE_24.exercises });
    t.channel.addMedia("k1", sheet(1), "image/jpeg");
    // Nobody asked: a photo there is only a photo.
    await t.say(TEACHERS, GV, "", { msgId: "p0", attachments: [photo(1)] });
    await minutes(t, 3);
    expect(t.ai.calls).toEqual([]);
    await bus(t).emit("key.missing", { classId: "B2.2", bookId: BOOK, page: 24 });
    await minutes(t, 1);
    await t.say(TEACHERS, GV, "đáp án đây em", { msgId: "p1", attachments: [photo(1)] });
    await minutes(t, 3);
    const said = textsTo(t, TEACHERS).at(-1) ?? "";
    // The sheet shows no page number: it is the one page that was asked for.
    expect(said).toContain("Đáp án trang 24, sách book-b2-sb:\nBài 1\n1. went");
    expect(said).toContain("trả lời “duyệt” thì em lưu");
    expect(keys(t).forPage(BOOK, 24)).toBeUndefined();
    await t.say(TEACHERS, GV, "duyệt");
    await t.flush();
    expect(keys(t).forPage(BOOK, 24)?.items).toHaveLength(5);
    expect(textsTo(t, TEACHERS).at(-1)).toContain("em lưu đáp án trang 24 rồi ạ");
  }, 60_000);

  it("reads a whole key book sent by the management sheet by sheet and asks once: pages by their number, the unit kept, a known page left alone", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("bql-1", "bql");
    const k = keys(t);
    k.approve(k.draft({ bookId: BOOK, page: 5, items: [{ exercise: "1", item: "1", answers: ["old"] }], by: GV }).id, GV);
    const ex = (exercise: string, ...answers: string[]) => ({ exercise, items: answers.map((a, i) => ({ item: String(i + 1), answers: [a] })) });
    const sheets = [
      { page: 4, unit: "1", exercises: [ex("1", "am", "is")], more: [{ page: 5, unit: "1", exercises: [ex("1", "new")] }] },
      { page: 6, unit: "2", exercises: [ex("1", "go")] },
      // No number: it goes on with page 6.
      { page: null, exercises: [ex("2", "went", "saw")] },
      { unreadable: true, exercises: [] },
      { page: 7, unit: "2", exercises: [{ exercise: "1", items: [{ item: "1", answers: ["I like it."], open: true }] }] },
    ];
    sheets.forEach((s, i) => t.ai.reply((input) => isKeyRead(input) && t.ai.calls.filter((c) => isKeyRead(c.input)).length === i + 1, s));
    sheets.forEach((_, i) => t.channel.addMedia(`k${i + 1}`, sheet(i + 1), "image/jpeg"));
    asks(t, "đáp án cả sách B2", "key.add", { book: "B2" });
    await t.say("bql-1", "bql-1", "đáp án cả sách B2", { ...dm, msgId: "b1", attachments: sheets.map((_, i) => photo(i + 1)) });
    await t.flush();
    expect(textsTo(t, "bql-1")).toEqual([expect.stringContaining("em nhận đáp án sách book-b2-sb rồi ạ")]);
    await minutes(t, 3);
    const said = textsTo(t, "bql-1").at(-1) ?? "";
    expect(said).toContain("Em đọc xong đáp án sách book-b2-sb rồi ạ: 3 trang (4, 6, 7), Unit 1, 2, 6 câu.");
    expect(said).toContain("Trang 5 có đáp án từ trước, em giữ nguyên bản cũ.");
    expect(said).toContain("Tờ số 4 em không đọc được");
    expect(openAsks(t)).toBe(1);
    await t.say("bql-1", "bql-1", "ok", dm);
    await t.flush();
    expect(k.approvedPages(BOOK)).toEqual([4, 5, 6, 7]);
    expect(k.forPage(BOOK, 5)?.items[0]?.answers).toEqual(["old"]);
    expect(k.forPage(BOOK, 6)?.items.map((i) => `${i.exercise}/${i.item}`)).toEqual(["1/1", "2/1", "2/2"]);
    expect(k.forPage(BOOK, 7)?.items[0]?.open).toBe(true);
    asks(t, "xem đáp án trang 6 sách B2", "key.show", { page: 6, book: "B2" });
    await t.say("bql-1", "bql-1", "xem đáp án trang 6 sách B2", dm);
    await t.flush();
    expect(textsTo(t, "bql-1").at(-1)).toContain("Đáp án trang 6 (Unit 2), sách book-b2-sb:");
  }, 60_000);

  it("does not read a file of more than ten pages: a whole answer book goes to Trí", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("bql-1", "bql");
    t.channel.addMedia("long", samplePdf(11), "application/pdf");
    asks(t, "đáp án cả sách B2", "key.add", { book: "B2" });
    await t.say("bql-1", "bql-1", "đáp án cả sách B2", { ...dm, msgId: "long-1", attachments: [{ kind: "file", refId: "long", url: "https://file.example.test/long.pdf", name: "answers.pdf" }] });
    await t.flush();
    await minutes(t, 2);
    expect(textsTo(t, "bql-1").at(-1)).toMatch(/có 11 trang.*gửi cho Trí/u);
    expect(t.ai.calls.filter((c) => isKeyRead(c.input))).toEqual([]);
    expect(openAsks(t)).toBe(0);
  }, 60_000);
});
