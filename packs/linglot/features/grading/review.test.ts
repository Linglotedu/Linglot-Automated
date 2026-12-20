import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassBooks } from "../../src/domain/keys.js";
import { scoreOf, type Graded } from "../../src/domain/scoring.js";
import { ClassStore, createLinglotPack, StudentStore } from "../../src/index.js";
import type { Ctx } from "./engine.js";
import { gradingIntents } from "./intents.js";
import { parseCorrections } from "./parse.js";

/**
 * Review by the GV (Phase 3 plan, Task 7): the Sunday batch is one approval with the marked pages after it; "ok" approves
 * only the batch it answers; corrections are read back with the new scores and made after "ok"; a name two students share
 * is asked; a correction of approved work is read back as one to send again; Monday 11:00 tells BQL once and notes one
 * fact; a restart never sends the batch twice; in trial mode the batch is a draft.
 */

const FEATURE = "grading";
const WEEK = "2026-W52";
const B22 = "B2.2";
const B17 = "B1.7";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const BOOK = "book-b2-sb";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; minh: string; an: string; minh2: string; ha: string };

const db = (t: TestBot) => t.bot.services.db;
const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Waits in real time until the review job stops adding messages and approvals (it draws pages, which takes real time). */
async function quiet(t: TestBot): Promise<void> {
  const count = (): number => (db(t).prepare("SELECT (SELECT COUNT(*) FROM outbox) + (SELECT COUNT(*) FROM asks) AS n").get() as { n: number }).n;
  let last = -1;
  let same = 0;
  const until = Date.now() + 30_000;
  while (Date.now() < until && same < 4) {
    await pause(40);
    await t.run(0);
    const n = count();
    same = n === last ? same + 1 : 0;
    last = n;
  }
  await t.flush();
}
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await quiet(t);
}

/** A white page file, as the pages step leaves it, with its row (so it can be drawn). */
let pageN = 0;
function pageFile(t: TestBot, submissionId: string): { path: string; hash: string } {
  const dir = join(t.dir, "media", "grading-pages");
  mkdirSync(dir, { recursive: true });
  const n = ++pageN;
  const path = join(dir, `page-${n}.png`);
  const c = createCanvas(600, 800);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 600, 800);
  writeFileSync(path, c.toBuffer("image/png"));
  db(t).prepare("INSERT INTO f_grading_pages (submission_id, idx, path, width, height, hash, created_at) VALUES (?, 0, ?, 600, 800, ?, ?)").run(submissionId, path, `h${n}`, t.clock.now().toISOString());
  return { path, hash: `h${n}` };
}

const item = (n: number, verdict: Graded["verdict"], answer: string, key: string, guess?: "right" | "wrong"): Graded => ({
  exercise: "1",
  item: String(n),
  answer,
  verdict,
  key,
  box: { x: 0.1, y: 0.1 * n, w: 0.3, h: 0.05 },
  ...(guess !== undefined ? { guess, confidence: 0.5 } : { confidence: 0.95 }),
});
/** Minh: 1 right, 2 wrong, 3 unsure ("has gone", key "have gone"), 4 right → 6.75 until item 3 is decided. */
const MINH_ITEMS = [item(1, "right", "went", "went"), item(2, "wrong", "goed", "went"), item(3, "unsure", "has gone", "have gone", "wrong"), item(4, "right", "saw", "saw")];
const PERFECT = [item(1, "right", "went", "went"), item(2, "right", "went", "went"), item(3, "right", "have gone", "have gone"), item(4, "right", "saw", "saw")];

/** A draft grading of one page 24, made the way the grading step stores it. */
function grade(t: TestBot, o: { studentId: string; classId: string; items: Graded[]; late?: boolean }): string {
  const sub = `sub-${o.studentId}-${++pageN}`;
  const { path, hash } = pageFile(t, sub);
  return ctxOf(t).pack.gradings.draft({
    submissionId: sub,
    studentId: o.studentId,
    classId: o.classId,
    isoWeek: WEEK,
    pages: [{ page: 24, hash, path, items: o.items }],
    score: scoreOf(o.items).score,
    comment: { vi: "Em xem lại câu 2 nhé.", en: "Please look at item 2 again." },
    keyVersions: ["key-24"],
    late: o.late === true,
  }).id;
}

/**
 * Sunday 27/12/2026 07:55. B2.2 and B1.7, both taught by cô Lan with the bot as TA. B2.2: Đỗ Đức Minh (one unsure answer),
 * Lê An (all right) and Nguyễn Văn Minh; B1.7: Phạm Hà (all right). The week's gradings are drafts.
 */
async function start(o: { mode?: Mode; at?: Date } = {}): Promise<World> {
  tb = await createTestBot({ bilingual: true, pack: createLinglotPack(), start: o.at ?? vnDate(2026, 12, 27, 7, 55), enabled: [FEATURE], modes: { [FEATURE]: o.mode ?? "confirm" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const d = t.bot.services.directory;
  const classes = new ClassStore({ db: db(t), clock: t.clock, directory: d, emit: () => {} });
  classes.upsert(B22, { gvId: GV, startDate: "2026-09-07" }, "test");
  classes.upsert(B17, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: B22 });
  d.grantRole(GV, "gv", { classId: B17 });
  d.grantRole(BQL, "bql");
  const students = new StudentStore(db(t), t.clock);
  const [minh, an, minh2] = students.addMany(B22, [{ name: "Đỗ Đức Minh", row: 1 }, { name: "Lê An", row: 2 }, { name: "Nguyễn Văn Minh", row: 3 }]).map((s) => s.id) as [string, string, string];
  const [ha] = students.addMany(B17, [{ name: "Phạm Hà", row: 1 }]).map((s) => s.id) as [string];
  new ClassBooks({ db: db(t), clock: t.clock, configured: () => ({}) }).set(B22, BOOK, GV);
  // The levels passed their eval set (the level gate), so their batches reach the GV.
  ctxOf(t).pack.accuracy.evals.record(["B1", "B2"].map((level) => ({ level, pages: 30, items: 300, itemsAgreed: 300, scored: 30, scoresAgreed: 30, runAt: t.clock.now() })));
  grade(t, { studentId: an, classId: B22, items: PERFECT });
  grade(t, { studentId: minh, classId: B22, items: MINH_ITEMS, late: true });
  grade(t, { studentId: ha, classId: B17, items: PERFECT });
  return { t, minh, an, minh2, ha };
}

const dm = (t: TestBot, text: string, from = GV) => t.say(from, from, text, { threadKind: "user" });
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const imagesTo = (t: TestBot, thread: string) => t.channel.sent.filter((m) => m.threadId === thread && (m.images?.length ?? 0) > 0);
const openAsks = (t: TestBot, who: string) =>
  db(t).prepare("SELECT code, text_vi FROM asks WHERE state = 'open' AND kind = 'approval' AND approver_json LIKE ? ORDER BY created_at, rowid").all(`%${who}%`) as { code: string; text_vi: string }[];
const batchState = (t: TestBot, classId: string) => (db(t).prepare("SELECT state FROM p_linglot_grading_batches WHERE class_id = ? ORDER BY created_at LIMIT 1").get(classId) as { state: string }).state;
const gradingOf = (t: TestBot, studentId: string) => ctxOf(t).pack.gradings.ofStudent(studentId === "" ? "" : (db(t).prepare("SELECT class_id FROM p_linglot_gradings WHERE student_id = ?").get(studentId) as { class_id: string }).class_id, studentId)[0];
const lapses = (t: TestBot) => db(t).prepare("SELECT person_id, rule, subject_key FROM p_linglot_lapses").all() as { person_id: string; rule: string; subject_key: string }[];
const openAlerts = (t: TestBot) => t.bot.services.alerts.digestItems(new Date(0)).map((a) => a.key).filter((k) => k.startsWith("grading-batch-open:"));
const askFor = (t: TestBot, needle: string): string => openAsks(t, GV).find((a) => a.text_vi.includes(needle))?.code ?? "";
const readBackOf = (t: TestBot, who = GV) => openAsks(t, who).find((a) => a.text_vi.includes("sẽ sửa"));
/** A command run as a person in their direct message; what it answered. */
async function command(t: TestBot, action: string, args: Record<string, unknown>, who = GV): Promise<string> {
  const out = await t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId: who, threadId: who }, reason: "test" });
  await quiet(t);
  return out.messageVi ?? "";
}
/** The outbox id Zalo gave a page message of a grading, so a reply can quote it. */
const pageMsgOf = (t: TestBot, gradingId: string): string =>
  (db(t).prepare("SELECT o.sent_msg_id AS id FROM outbox o JOIN f_grading_page_msgs p ON o.idempotency_key LIKE p.send_key || '%' WHERE p.grading_id = ? AND o.sent_msg_id IS NOT NULL LIMIT 1").get(gradingId) as { id: string }).id;

describe("grading review: what the GV types", () => {
  it("reads several corrections in one message, a reply to a page, the class first, and refuses anything unclear as a whole", () => {
    expect(parseCorrections("Minh câu 3 đúng, câu 5 sai; An 8,5")).toEqual({
      ok: true,
      entries: [
        { name: "Minh", changes: [{ kind: "item", item: "3", verdict: "right" }, { kind: "item", item: "5", verdict: "wrong" }] },
        { name: "An", changes: [{ kind: "score", score: 8.5 }] },
      ],
    });
    expect(parseCorrections("Minh bài 2 câu 3 đúng")).toMatchObject({ ok: true, entries: [{ name: "Minh", changes: [{ exercise: "2", item: "3", verdict: "right" }] }] });
    expect(parseCorrections("An câu 5 sai, đáp án là went")).toMatchObject({ ok: true, entries: [{ name: "An", changes: [{ item: "5", verdict: "wrong", key: "went" }] }] });
    expect(parseCorrections("cho An 8,5")).toMatchObject({ ok: true, entries: [{ name: "An", changes: [{ kind: "score", score: 8.5 }] }] });
    expect(parseCorrections("câu 3 đúng")).toMatchObject({ ok: true, entries: [{ changes: [{ item: "3", verdict: "right" }] }] });
    expect(parseCorrections("B2.2: Đức Minh câu 3 đúng")).toMatchObject({ ok: true, classId: "B2.2", entries: [{ name: "Đức Minh" }] });
    expect(parseCorrections("Minh item 3 right; give An 8.5")).toMatchObject({ ok: true, entries: [{ name: "Minh" }, { name: "An", changes: [{ score: 8.5 }] }] });
    expect(parseCorrections("Minh câu 3 đúng, câu năm sai")).toEqual({ ok: false, bad: ["câu năm sai"] });
    expect(parseCorrections("cho An 12")).toMatchObject({ ok: false });
    // A long text is refused at once, never read piece by piece.
    const t0 = Date.now();
    expect(parseCorrections(`Minh câu 3 đúng ${"x".repeat(10_000)}`)).toMatchObject({ ok: false });
    expect(Date.now() - t0).toBeLessThan(50);
  });

  it("matches the review commands, and every pattern answers a 10,000-character line quickly", () => {
    const match = (text: string): string | undefined => gradingIntents.find((i) => i.patterns.some((p) => new RegExp(p.source, `${p.flags}d`).test(text)))?.action;
    expect(match("ok het")).toBe("grading.approve");
    expect(match("duyet bai cham lop b2.2 het")).toBe("grading.approve");
    expect(match("minh cau 3 dung, cau 5 sai; an 8,5")).toBe("grading.correct");
    expect(match("cho an 8,5")).toBe("grading.correct");
    expect(match("nhan xet cua minh: chu dep hon roi, co len")).toBe("grading.comment");
    expect(match("cho chi xem bai cua ha")).toBe("grading.show");
    expect(match("cham lai bai cua ha")).toBe("grading.regrade");
    expect(match("bai minh de chi cham tay")).toBe("grading.hold");
    expect(match("b2.2 cham xong chua?")).toBe("grading.status");
    expect(match("tuan nay cham bai den dau roi?")).toBe("grading.status");
    expect(match("hom nay cac em lam bai tot lam")).toBe(undefined);
    const long = `minh cau 3 dung ${"a ".repeat(5_000)}`;
    const t0 = Date.now();
    for (const i of gradingIntents) for (const p of i.patterns) p.test(long);
    expect(Date.now() - t0).toBeLessThan(50);
  });
});

describe("grading review: the batch for the GV", () => {
  it("(confirm) sends each class's batch Sunday 08:00 with the pages after it, unsure first; 'ok' approves only the batch it answers", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    const asks = openAsks(t, GV);
    expect(asks).toHaveLength(2);
    const summary = asks.find((a) => a.text_vi.includes("lớp B2.2"))?.text_vi ?? "";
    expect(summary).toContain("Bài workbook lớp B2.2 tuần 21/12–27/12");
    expect(summary).toContain("1. Đỗ Đức Minh: 6,75 · 1 câu chưa chắc · nộp muộn");
    expect(summary).toContain("2. Lê An: 10");
    expect(summary).toContain("ok hết");
    // The pages follow, one student per message, Minh (unsure) first.
    const pages = imagesTo(t, GV);
    expect(pages.length).toBe(3);
    const b22 = pages.filter((m) => (m.text ?? "").includes("Minh") || (m.text ?? "").includes("Lê An")).map((m) => m.text ?? "");
    expect(b22[0]).toContain("Đỗ Đức Minh");
    expect(b22[1]).toContain("Lê An");
    // A bare "ok" with two batches waiting approves nothing: Vinh asks which.
    await dm(t, "ok");
    await quiet(t);
    expect(batchState(t, B22)).toBe("open");
    expect(batchState(t, B17)).toBe("open");
    // The code of B1.7's batch approves that batch only.
    await dm(t, `${askFor(t, "lớp B1.7")} ok`);
    await quiet(t);
    expect(batchState(t, B17)).toBe("approved");
    expect(batchState(t, B22)).toBe("open");
    // B2.2 has an unsure answer: "ok" does not approve it, "ok hết" does (the unsure item as read: wrong).
    await dm(t, "ok");
    await quiet(t);
    expect(batchState(t, B22)).toBe("open");
    expect(textsTo(t, GV).join("\n")).toContain("Còn 1 câu");
    await dm(t, `${askFor(t, "lớp B2.2")} ok hết`);
    // The note is read by the grading job once a minute, so the approval lands within the next minute.
    await t.run(61_000);
    await quiet(t);
    expect(batchState(t, B22)).toBe("approved");
    expect(gradingOf(t, w.minh)).toMatchObject({ state: "approved", score: 5 });
  });

  it("reads corrections back with the new scores, applies them after 'ok', draws the pages again and keeps the batch open", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    const before = imagesTo(t, GV).length;
    await dm(t, "Đức Minh câu 3 đúng; An 8,5");
    await quiet(t);
    const readBack = openAsks(t, GV).find((a) => a.text_vi.includes("sẽ sửa"));
    expect(readBack?.text_vi).toContain("Đỗ Đức Minh: bài 1 câu 3 → đúng, điểm 6,75 → 7,5");
    expect(readBack?.text_vi).toContain("Lê An: điểm 10 → 8,5");
    expect(gradingOf(t, w.minh)?.score).toBe(6.75); // nothing changed yet
    await dm(t, `${readBack?.code ?? ""} ok`);
    await quiet(t);
    expect(gradingOf(t, w.minh)).toMatchObject({ state: "draft", score: 7.5 });
    expect(gradingOf(t, w.an)).toMatchObject({ state: "draft", score: 8.5, scoreOverride: 8.5 });
    const dis = ctxOf(t).pack.gradings.disagreements({ since: new Date(0) });
    expect(dis.map((d) => d.kind).sort()).toEqual(["item", "score"]);
    expect(batchState(t, B22)).toBe("open");
    // The changed pages are drawn again and sent; the answer the GV accepted is offered for the key.
    expect(imagesTo(t, GV).length).toBe(before + 2);
    expect(textsTo(t, GV).join("\n")).toContain("“trang 24 sách book-b2-sb bài 1 câu 3 chấp nhận cả has gone”");
  });

  it("asks which student when two share the name, and changes nothing", async () => {
    const { t } = await start();
    await until(t, 27, 8, 2);
    await dm(t, "Minh câu 3 đúng");
    await quiet(t);
    expect(textsTo(t, GV).join("\n")).toContain("“Minh” là bạn nào: Đỗ Đức Minh hay Nguyễn Văn Minh?");
    expect(openAsks(t, GV).filter((a) => a.text_vi.includes("sẽ sửa"))).toEqual([]);
  });

  it("reads back a correction of approved work as one to send again", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    await dm(t, `${askFor(t, "lớp B1.7")} ok`);
    await quiet(t);
    await dm(t, "Phạm Hà câu 2 sai");
    await quiet(t);
    const readBack = openAsks(t, GV).find((a) => a.text_vi.includes("sẽ sửa"));
    // Phạm Hà has no confirmed family group (Task 8): the new score is recorded, nothing is sent.
    expect(readBack?.text_vi).toContain("Phạm Hà: bài 1 câu 2 → sai, điểm 10 → 7,5 (bài đã duyệt nhưng chưa có nhóm gia đình đã xác nhận");
    await dm(t, `${readBack?.code ?? ""} ok`);
    await t.run(60_000);
    await quiet(t);
    expect(gradingOf(t, w.ha)).toMatchObject({ state: "approved", score: 7.5 });
    expect(ctxOf(t).pack.scores.forWeek(B17, WEEK).find((x) => x.studentId === w.ha)?.value).toBe(7.5);
  });

  it("reminds the GV Sunday 20:00, and on Monday 11:00 tells BQL once and notes one fact for the GV", async () => {
    const { t } = await start();
    await until(t, 27, 8, 2);
    await dm(t, `${askFor(t, "lớp B1.7")} ok`);
    await quiet(t);
    await until(t, 27, 20, 2);
    expect(textsTo(t, GV).filter((x) => x.includes("Nhắc")).length).toBe(1);
    await until(t, 28, 11, 2);
    await until(t, 28, 13, 0);
    expect(openAlerts(t)).toEqual([`grading-batch-open:${B22}:${WEEK}`]);
    expect(lapses(t)).toEqual([{ person_id: GV, rule: "Điều 19 b", subject_key: `grading-review:${B22}:${WEEK}` }]);
    expect(textsTo(t, GV).filter((x) => x.includes("Nhắc")).length).toBe(1);
    // BQL may approve it.
    await t.say("control", BQL, "duyệt bài chấm lớp B2.2 hết", { threadKind: "group" });
    await quiet(t);
    expect(batchState(t, B22)).toBe("approved");
  });

  it("never sends the batch twice after a restart, and sends late work at 18:00", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    expect(openAsks(t, GV)).toHaveLength(2);
    const pages = imagesTo(t, GV).length;
    await t.restart();
    await until(t, 27, 9, 0);
    expect(openAsks(t, GV)).toHaveLength(2);
    expect(imagesTo(t, GV).length).toBe(pages);
    // Late work graded on Sunday afternoon goes in a late batch at 18:00 with only its own pages.
    grade(t, { studentId: w.minh2, classId: B22, items: PERFECT, late: true });
    await until(t, 27, 18, 2);
    const late = openAsks(t, GV).find((a) => a.text_vi.startsWith("Bài workbook nộp muộn lớp B2.2"));
    expect(late?.text_vi).toContain("Nguyễn Văn Minh: 10 · nộp muộn");
    expect(imagesTo(t, GV).length).toBe(pages + 1);
    // An approval of the older round counts for nothing.
    await dm(t, `${askFor(t, "Bài workbook lớp B2.2")} ok`);
    await quiet(t);
    expect(batchState(t, B22)).toBe("open");
  });

  it("(shadow) keeps the batch and its pages as drafts and opens no approval", async () => {
    const { t } = await start({ mode: "shadow" });
    await until(t, 27, 8, 2);
    expect(openAsks(t, GV)).toEqual([]);
    expect(t.channel.sent.filter((m) => m.threadId === GV)).toEqual([]);
    const drafts = db(t).prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ?").all(GV) as { message_json: string }[];
    expect(drafts.some((d) => d.message_json.includes("Bài workbook lớp B2.2"))).toBe(true);
    expect(drafts.filter((d) => d.message_json.includes('"images"')).length).toBe(3);
    // Switched on after Sunday's draft: the week's work reaches the GV for real at 18:00, once; when its approval expires a day
    // later, the GV is asked again with a new code.
    t.bot.services.modes.set(FEATURE, "confirm", { kind: "admin-page" }, "test");
    await until(t, 27, 18, 2);
    expect(openAsks(t, GV)).toHaveLength(2);
    expect(imagesTo(t, GV)).toHaveLength(3);
    await until(t, 28, 18, 2);
    expect(openAsks(t, GV)).toHaveLength(2);
  });

  it("a refused 'ok' opens the batch again with a live code: the GV decides the unsure item, then a plain 'ok' approves", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    await dm(t, `${askFor(t, "lớp B1.7")} ok`);
    await quiet(t);
    await dm(t, "ok");
    await quiet(t);
    expect(batchState(t, B22)).toBe("open");
    // The "ok" closed the old approval; a new one is open for the batch and the refusal names its code.
    const again = askFor(t, "lớp B2.2");
    expect(again).not.toBe("");
    expect(textsTo(t, GV).join("\n")).toContain(`trả lời “${again} ok”`);
    // The Sunday reminder quotes the live code.
    await until(t, 27, 20, 2);
    expect(textsTo(t, GV).filter((x) => x.includes("Nhắc")).join("\n")).toContain(again);
    await dm(t, "Đức Minh câu 3 đúng");
    await quiet(t);
    await dm(t, `${readBackOf(t)?.code ?? ""} ok`);
    await quiet(t);
    expect(gradingOf(t, w.minh)).toMatchObject({ state: "draft", score: 7.5 });
    await dm(t, "ok");
    await quiet(t);
    expect(batchState(t, B22)).toBe("approved");
    expect(gradingOf(t, w.minh)).toMatchObject({ state: "approved", score: 7.5 });
  });

  it("an 'ok' to a batch that gained work since it was sent approves nothing and sends the batch again", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    const old = askFor(t, "Bài workbook lớp B2.2");
    grade(t, { studentId: w.minh2, classId: B22, items: PERFECT, late: true });
    await dm(t, `${old} ok`);
    await quiet(t);
    expect(batchState(t, B22)).toBe("open");
    expect(textsTo(t, GV).join("\n")).toContain("Có bài {{me}} chấm xong sau khi gửi lượt bài: Nguyễn Văn Minh".replace("{{me}}", "em"));
    const fresh = openAsks(t, GV).find((a) => a.text_vi.includes("Nguyễn Văn Minh"));
    expect(fresh?.code).toBeDefined();
    expect(fresh?.code).not.toBe(old);
  });
});

describe("grading review: replies to a page, hold, regrade, comment", () => {
  it("binds a reply to a page image to its student for five minutes", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    const minhG = gradingOf(t, w.minh)?.id ?? "";
    await dm(t, "câu 3 đúng", GV);
    await quiet(t);
    expect(readBackOf(t)).toBeUndefined(); // no page quoted: whose work is not known
    await t.say(GV, GV, "câu 3 đúng", { threadKind: "user", quote: { msgId: pageMsgOf(t, minhG), senderId: "bot" } });
    await quiet(t);
    expect(readBackOf(t)?.text_vi).toContain("Đỗ Đức Minh: bài 1 câu 3 → đúng, điểm 6,75 → 7,5");
    // The binding is kept for five minutes, then a bare "câu 4 sai" no longer knows whose page it is.
    const rows = (): number => (db(t).prepare("SELECT COUNT(*) AS n FROM f_grading_quotes WHERE grading_id = ?").get(minhG) as { n: number }).n;
    expect(rows()).toBe(1);
    await t.run(6 * 60_000);
    await quiet(t);
    const asksBefore = openAsks(t, GV).length;
    await dm(t, "câu 4 sai");
    await quiet(t);
    expect(openAsks(t, GV).length).toBe(asksBefore);
  });

  it("holds a student's work for hand grading after 'ok', and the batch approves without it", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    await command(t, "grading.hold", { student: "Đỗ Đức Minh", classId: B22, nonce: "h1" });
    const rb = readBackOf(t);
    expect(rb?.text_vi).toContain("Bài của Đỗ Đức Minh để");
    expect(gradingOf(t, w.minh)?.state).toBe("draft");
    await dm(t, `${rb?.code ?? ""} ok`);
    await quiet(t);
    expect(gradingOf(t, w.minh)?.state).toBe("held");
    await dm(t, `${askFor(t, "lớp B2.2")} ok`);
    await quiet(t);
    expect(batchState(t, B22)).toBe("approved");
    expect(gradingOf(t, w.minh)?.state).toBe("held");
    expect(gradingOf(t, w.an)?.state).toBe("approved");
  });

  it("regrades a student's work after 'ok': the old grading is dropped", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    const before = gradingOf(t, w.an)?.id ?? "";
    await command(t, "grading.regrade", { student: "Lê An", classId: B22, nonce: "r1" });
    const rb = readBackOf(t);
    expect(rb?.text_vi).toContain("Chấm lại bài của Lê An từ đầu");
    expect(ctxOf(t).pack.gradings.get(before)?.state).toBe("draft");
    await dm(t, `${rb?.code ?? ""} ok`);
    await quiet(t);
    expect(ctxOf(t).pack.gradings.get(before)?.state).toBe("superseded");
  });

  it("replaces a student's comment with the GV's words after 'ok' and sends the redrawn page", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    const pages = imagesTo(t, GV).length;
    await command(t, "grading.comment", { student: "Lê An", classId: B22, text: "Chữ đẹp hơn rồi, cố lên", nonce: "c1" });
    const rb = readBackOf(t);
    expect(rb?.text_vi).toContain("Nhận xét trên bài của Lê An: “Chữ đẹp hơn rồi, cố lên”");
    await dm(t, `${rb?.code ?? ""} ok`);
    await quiet(t);
    expect(gradingOf(t, w.an)?.comment.vi).toBe("Chữ đẹp hơn rồi, cố lên");
    expect(imagesTo(t, GV).length).toBe(pages + 1);
  });
});

describe("grading review: who may see and change which class", () => {
  const MAI = "gv-co-mai";

  it("a class with no GV: the batch's approval goes to BQL, no pages are sent, and BQL approves it", async () => {
    const { t } = await start();
    new ClassStore({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} }).upsert("B1.8", { startDate: "2026-09-07" }, "test");
    const [lan] = new StudentStore(db(t), t.clock).addMany("B1.8", [{ name: "Trần Lan", row: 1 }]).map((s) => s.id) as [string];
    grade(t, { studentId: lan, classId: "B1.8", items: PERFECT });
    await until(t, 27, 8, 2);
    const ask = (db(t).prepare("SELECT code, approver_json FROM asks WHERE state = 'open' AND kind = 'approval' AND text_vi LIKE '%lớp B1.8%'").get() as { code: string; approver_json: string } | undefined);
    expect(ask?.approver_json).toContain("bql");
    expect(t.channel.sent.filter((m) => (m.images?.length ?? 0) > 0 && (m.text ?? "").includes("Trần Lan"))).toEqual([]);
    await t.say("control", BQL, `${ask?.code ?? ""} ok`, { threadKind: "group" });
    await quiet(t);
    expect(batchState(t, "B1.8")).toBe("approved");
  });

  it("a GV of B2.2 only cannot see or change B1.7's work, and no answer names or confirms a B1.7 student", async () => {
    const { t } = await start();
    t.bot.services.directory.grantRole(MAI, "gv", { classId: B22 });
    new StudentStore(db(t), t.clock).addMany(B17, [{ name: "Trần Minh", row: 2 }, { name: "Vũ Minh", row: 3 }]);
    await until(t, 27, 8, 2);
    const known = await command(t, "grading.show", { student: "Hà", classId: B17, nonce: "s1" }, MAI);
    const twoOf = await command(t, "grading.show", { student: "Minh", classId: B17, nonce: "s2" }, MAI);
    const nobody = await command(t, "grading.show", { student: "Zung", classId: B17, nonce: "s3" }, MAI);
    expect(twoOf).toBe(known);
    expect(nobody).toBe(known);
    for (const x of [known, twoOf, nobody]) for (const name of ["Phạm Hà", "Trần Minh", "Vũ Minh"]) expect(x).not.toContain(name);
    // With no class named, only B2.2 is searched.
    const unnamed = await command(t, "grading.show", { student: "Phạm Hà", nonce: "s4" }, MAI);
    expect(unnamed).not.toContain("B1.7");
    expect(imagesTo(t, MAI)).toEqual([]);
    // Corrections: refused, nothing read back.
    await dm(t, "B1.7: Phạm Hà câu 2 sai", MAI);
    await quiet(t);
    expect(textsTo(t, MAI).join("\n")).toContain("lớp B1.7 thì");
    expect(readBackOf(t, MAI)).toBeUndefined();
    await command(t, "grading.hold", { student: "Phạm Hà", classId: B17, nonce: "h2" }, MAI);
    expect(readBackOf(t, MAI)).toBeUndefined();
  });
});

