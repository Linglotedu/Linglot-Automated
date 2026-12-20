import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { WeekStore } from "../../src/domain/weeks.js";
import { scoreOf, type Graded } from "../../src/domain/scoring.js";
import { ClassStore, createLinglotPack, StudentStore } from "../../src/index.js";
import type { Ctx } from "./engine.js";
import { aboutGrading, itemNamed, weekNamed } from "./family.js";

/**
 * Returns, scores and family questions (Phase 3 plan, Task 8): nothing reaches a family before the GV approved the batch,
 * after a restart either; approved work goes to the student's confirmed family group with the line and the framed comment,
 * outside quiet hours; the score lands in `scores.forWeek` and the Monday stats; a student with no family group gets the
 * score only; held work goes nowhere; `grading.mine` reads only the asking family's child and never a key of unreturned
 * work; a dispute shows the GV the page; a correction of returned work is read back and sent again once.
 */

const FEATURE = "grading";
const WEEK = "2026-W52";
const B22 = "B2.2";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const PG_AN = "g-pg-b2-2-an";
const PG_MINH = "g-pg-b2-2-minh";
const PARENT_AN = "ph-an";
const PARENT_MINH = "ph-minh";
const PG_HA = "g-pg-b2-2-ha";
const PARENT_HA = "ph-ha";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; minh: string; an: string; ha: string };

const db = (t: TestBot) => t.bot.services.db;
const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Waits in real time until the jobs stop adding messages and approvals (they draw pages, which takes real time). */
async function quiet(t: TestBot): Promise<void> {
  const count = (): number => (db(t).prepare("SELECT (SELECT COUNT(*) FROM outbox) + (SELECT COUNT(*) FROM asks) + (SELECT COUNT(*) FROM f_grading_returns) AS n").get() as { n: number }).n;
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
/** A minute or two of jobs (the returns run every minute). */
async function minutes(t: TestBot, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await t.run(60_000);
    await quiet(t);
  }
}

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
/** Minh: 1 right, 2 wrong ("goed", key "went"), 3 unsure (read as wrong), 4 right. */
const MINH_ITEMS = [item(1, "right", "went", "went"), item(2, "wrong", "goed", "went"), item(3, "unsure", "has gone", "have gone", "wrong"), item(4, "right", "saw", "saw")];
const PERFECT = [item(1, "right", "went", "went"), item(2, "right", "went", "went"), item(3, "right", "have gone", "have gone"), item(4, "right", "saw", "saw")];

function grade(t: TestBot, o: { studentId: string; items: Graded[] }): string {
  const sub = `sub-${o.studentId}-${++pageN}`;
  const { path, hash } = pageFile(t, sub);
  return ctxOf(t).pack.gradings.draft({
    submissionId: sub,
    studentId: o.studentId,
    classId: B22,
    isoWeek: WEEK,
    pages: [{ page: 24, hash, path, items: o.items }],
    score: scoreOf(o.items).score,
    comment: { vi: "Em làm tốt lắm.", en: "Very good work." },
    keyVersions: ["key-24"],
  }).id;
}

/**
 * Sunday 27/12/2026 07:55. B2.2 (cô Lan, the bot as TA): Lê An (all right) and Đỗ Đức Minh (item 2 wrong, item 3 unsure),
 * each with a confirmed family group; Phạm Hà (all right) with none. Quiet hours 21:30–07:00, as the scenarios were written.
 */
async function start(o: { mode?: Mode; at?: Date; enabled?: string[]; modes?: Record<string, Mode> } = {}): Promise<World> {
  tb = await createTestBot({
    bilingual: true,
    pack: createLinglotPack(),
    start: o.at ?? vnDate(2026, 12, 27, 7, 55),
    enabled: [FEATURE, ...(o.enabled ?? [])],
    modes: { ...o.modes, [FEATURE]: o.mode ?? "confirm" },
    settings: { "pipeline.familyReplies": true, "outbox.quietStart": "21:30", "outbox.quietEnd": "07:00" },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const d = t.bot.services.directory;
  new ClassStore({ db: db(t), clock: t.clock, directory: d, emit: () => {} }).upsert(B22, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: B22 });
  d.grantRole(BQL, "bql");
  const [an, minh, ha] = new StudentStore(db(t), t.clock)
    .addMany(B22, [
      { name: "Lê An", row: 1 },
      { name: "Đỗ Đức Minh", row: 2 },
      { name: "Phạm Hà", row: 3 },
    ])
    .map((s) => s.id) as [string, string, string];
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  for (const [g, id, parent] of [[PG_AN, an, PARENT_AN], [PG_MINH, minh, PARENT_MINH]] as const) {
    d.upsertGroup({ zaloId: g, name: g, memberCount: 4 });
    d.classifyGroup(g, { kind: "private", classId: B22, subjectId: id, confidence: 1, evidence: person });
    d.setMemberRole(g, parent, { role: "ph", confidence: 1, evidence: person });
  }
  // The levels passed their eval set (the level gate), so their batches reach the GV.
  ctxOf(t).pack.accuracy.evals.record(["B1", "B2"].map((level) => ({ level, pages: 30, items: 300, itemsAgreed: 300, scored: 30, scoresAgreed: 30, runAt: t.clock.now() })));
  grade(t, { studentId: an, items: PERFECT });
  grade(t, { studentId: minh, items: MINH_ITEMS });
  grade(t, { studentId: ha, items: PERFECT });
  return { t, an, minh, ha };
}

const dm = (t: TestBot, text: string, from = GV) => t.say(from, from, text, { threadKind: "user" });
const sentTo = (t: TestBot, thread: string) => t.channel.sent.filter((m) => m.threadId === thread);
const textsTo = (t: TestBot, thread: string): string[] => sentTo(t, thread).map((m) => m.text ?? "");
const openAsks = (t: TestBot, who: string) =>
  db(t).prepare("SELECT code, text_vi FROM asks WHERE state = 'open' AND kind = 'approval' AND approver_json LIKE ? ORDER BY created_at, rowid").all(`%${who}%`) as { code: string; text_vi: string }[];
const askFor = (t: TestBot, needle: string): string => openAsks(t, GV).find((a) => a.text_vi.includes(needle))?.code ?? "";
const readBackOf = (t: TestBot) => openAsks(t, GV).find((a) => a.text_vi.includes("sẽ sửa"));
const gradingOf = (t: TestBot, studentId: string) => ctxOf(t).pack.gradings.ofStudent(B22, studentId)[0];
const scoresOf = (t: TestBot, studentId: string) => ctxOf(t).pack.scores.forWeek(B22, WEEK).filter((s) => s.studentId === studentId);
async function command(t: TestBot, action: string, args: Record<string, unknown>, who = GV): Promise<string> {
  const out = await t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId: who, threadId: who }, reason: "test" });
  await quiet(t);
  return out.messageVi ?? "";
}
/** A family member's question to `grading.mine` in their family group; what Vinh answers there. */
async function mine(t: TestBot, parent: string, group: string, question: string): Promise<string> {
  const out = await t.bot.services.commands.run({ action: "grading.mine", args: { question }, requester: { kind: "person", zaloId: parent, threadId: group }, reason: "test" });
  return out.messageVi ?? "";
}
const pageMsgOf = (t: TestBot, gradingId: string, keyPart: string): string =>
  (
    db(t)
      .prepare("SELECT o.sent_msg_id AS id FROM outbox o JOIN f_grading_page_msgs p ON o.idempotency_key LIKE p.send_key || '%' WHERE p.grading_id = ? AND p.send_key LIKE ? AND o.sent_msg_id IS NOT NULL ORDER BY o.rowid DESC LIMIT 1")
      .get(gradingId, `%${keyPart}%`) as { id: string }
  ).id;

describe("grading returns: the words a family uses", () => {
  it("reads the item and the week a family names", () => {
    expect(itemNamed("Sao câu 3 em sai ạ?")).toEqual({ item: "3" });
    expect(itemNamed("cô chấm sai bài 2 câu 5 của cháu")).toEqual({ exercise: "2", item: "5" });
    expect(itemNamed("Bài workbook tuần này em được mấy điểm?")).toBeUndefined();
    const now = vnDate(2026, 12, 27, 10, 0);
    expect(weekNamed("điểm tuần trước", now)).toBe("2026-W51");
    expect(weekNamed("bài tuần này", now)).toBe(WEEK);
    expect(weekNamed("em được mấy điểm", now)).toBeUndefined();
    const t0 = Date.now();
    itemNamed(`bai ${"1 ".repeat(5_000)}`);
    expect(Date.now() - t0).toBeLessThan(50);
  });

  it("a dispute is about grading only when it names an item or uses grading words", () => {
    expect(aboutGrading("Cô chấm nhầm câu 3 của cháu rồi ạ")).toBe(true);
    expect(aboutGrading("Điểm của cháu sai rồi ạ")).toBe(true);
    expect(aboutGrading("I think item 4 was marked wrong")).toBe(true);
    expect(aboutGrading("Cháu nộp bài rồi mà báo thiếu ạ")).toBe(false);
    expect(aboutGrading("He handed it in on Friday but it says missing")).toBe(false);
  });
});

describe("grading returns: approved work back to the families", () => {
  it("sends nothing before approval (a restart either); then each family gets its child's pages, the score is recorded, no family group means score only, held work goes nowhere", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    const summary = openAsks(t, GV).find((a) => a.text_vi.includes("lớp B2.2"))?.text_vi ?? "";
    expect(summary).toContain("Chưa có nhóm gia đình đã xác nhận (duyệt xong");
    expect(summary).toContain("Phạm Hà.");
    await t.restart();
    await until(t, 27, 9, 0);
    expect(sentTo(t, PG_AN)).toEqual([]);
    expect(sentTo(t, PG_MINH)).toEqual([]);
    expect(ctxOf(t).pack.scores.forWeek(B22, WEEK)).toEqual([]);
    // Minh's work is graded by hand: it leaves the batch.
    await command(t, "grading.hold", { student: "Đỗ Đức Minh", classId: B22, nonce: "h1" });
    await dm(t, `${readBackOf(t)?.code ?? ""} ok`);
    await quiet(t);
    await dm(t, `${askFor(t, "lớp B2.2")} ok`);
    await quiet(t);
    expect(textsTo(t, GV).join("\n")).toContain("chỉ ghi điểm, không gửi bài: Phạm Hà");
    await minutes(t, 2);
    const an = sentTo(t, PG_AN);
    expect(an).toHaveLength(1);
    expect(an[0]?.text).toContain("gửi bài Workbook tuần này cô đã chấm nhé: 10/10.");
    expect(an[0]?.text).toContain("10/10.\nEm làm tốt lắm.");
    expect(an[0]?.images?.length).toBe(1);
    expect(sentTo(t, PG_MINH)).toEqual([]);
    expect(gradingOf(t, w.an)?.state).toBe("returned");
    expect(gradingOf(t, w.minh)?.state).toBe("held");
    expect(gradingOf(t, w.ha)?.state).toBe("approved");
    expect(scoresOf(t, w.an)).toMatchObject([{ kind: "workbook", value: 10, source: "bot", reviewedBy: GV }]);
    expect(scoresOf(t, w.an)[0]?.returnedAt).toBeInstanceOf(Date);
    expect(scoresOf(t, w.ha)).toMatchObject([{ kind: "workbook", value: 10, source: "bot" }]);
    expect(scoresOf(t, w.ha)[0]?.returnedAt).toBeUndefined();
    expect(scoresOf(t, w.minh)).toEqual([]);
    // Once: later minutes and a restart send nothing again.
    await t.restart();
    await minutes(t, 3);
    expect(sentTo(t, PG_AN)).toHaveLength(1);
  });

  it("a return approved at 22:00 waits for 07:00", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    await until(t, 27, 22, 0);
    await dm(t, `${askFor(t, "lớp B2.2")} ok hết`);
    await quiet(t);
    await minutes(t, 3);
    expect(gradingOf(t, w.an)?.state).toBe("approved");
    expect(sentTo(t, PG_AN)).toEqual([]);
    await until(t, 28, 6, 58);
    expect(sentTo(t, PG_AN)).toEqual([]);
    await until(t, 28, 7, 3);
    expect(sentTo(t, PG_AN)).toHaveLength(1);
    expect(sentTo(t, PG_MINH)).toHaveLength(1);
    expect(gradingOf(t, w.an)?.returnedAt?.getTime()).toBeGreaterThanOrEqual(vnDate(2026, 12, 28, 7, 0).getTime());
    // Sent on Monday, the work of last week is named by its dates.
    expect(sentTo(t, PG_AN)[0]?.text).toContain("gửi bài Workbook tuần 21/12–27/12 cô đã chấm nhé: 10/10.");
  });

  it("the score lands in the Monday stats draft as a number", async () => {
    const w = await start({ enabled: ["weekly-stats"], modes: { "weekly-stats": "confirm" } });
    const { t } = w;
    const d = t.bot.services.directory;
    d.upsertGroup({ zaloId: "g-main-b2-2", name: "B2.2", memberCount: 30 });
    d.classifyGroup("g-main-b2-2", { kind: "main", classId: B22, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    const weeks = new WeekStore({ db: db(t), clock: t.clock, emit: () => {} });
    weeks.upsert(B22, WEEK, { startDate: "2026-12-21", status: "posted" }, "test");
    weeks.addAssignment({ classId: B22, isoWeek: WEEK, kind: "workbook", title: "Workbook trang 24", dueAt: vnDate(2026, 12, 26, 23, 59) });
    await until(t, 27, 8, 2);
    await dm(t, `${askFor(t, "lớp B2.2")} ok hết`);
    await quiet(t);
    await minutes(t, 2);
    expect(typeof scoresOf(t, w.minh)[0]?.value).toBe("number");
    expect(scoresOf(t, w.minh)[0]?.value).toBe(5);
    await until(t, 28, 8, 3);
    const draft = textsTo(t, GV).find((x) => x.includes("Thống kê bài tập tuần 21/12–27/12 lớp B2.2")) ?? "";
    expect(draft).toContain("Lê An: Workbook 10");
    expect(draft).toContain("Đỗ Đức Minh: Workbook 5");
  });
});

describe("grading returns: what families ask, disputes and corrections", () => {
  it("grading.mine answers only the asking family's child, and never shows a key of work not returned", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    // Before approval: being graded, no score, no key.
    const before = await mine(t, PARENT_MINH, PG_MINH, "Sao câu 2 em sai ạ?");
    expect(before).toContain("cô đang chấm, xong");
    expect(before).not.toContain("went");
    expect(before).not.toMatch(/\d\/10/u);
    await dm(t, `${askFor(t, "lớp B2.2")} ok hết`);
    await quiet(t);
    await minutes(t, 2);
    expect(gradingOf(t, w.minh)?.state).toBe("returned");
    // Each family hears its own child only.
    const score = await mine(t, PARENT_MINH, PG_MINH, "Bài workbook tuần này em được mấy điểm?");
    expect(score).toContain("Minh được 5/10");
    expect(score).toContain("bài 1 câu 2, bài 1 câu 3");
    const item = await mine(t, PARENT_MINH, PG_MINH, "Sao câu 2 em sai ạ?");
    expect(item).toContain("Minh ghi “goed”, đáp án là “went”");
    const anItem = await mine(t, PARENT_AN, PG_AN, "Sao câu 2 em sai ạ?");
    expect(anItem).toContain("An ghi “went”, câu này đúng rồi");
    expect(anItem).not.toContain("goed");
    expect(await mine(t, PARENT_AN, PG_AN, "em được mấy điểm?")).toContain("An được 10/10");
    // Nowhere else: no family group, no answer.
    expect(await mine(t, PARENT_AN, "g-unknown", "em được mấy điểm?")).toBe("");
  });

  it("approved work recorded with no family group is never promised: a family confirmed later hears it was graded and the GV is told once", async () => {
    const w = await start();
    const { t } = w;
    await until(t, 27, 8, 2);
    await dm(t, `${askFor(t, "lớp B2.2")} ok hết`);
    await quiet(t);
    await minutes(t, 2);
    expect(gradingOf(t, w.ha)?.state).toBe("approved");
    // The next day Hà's family group is confirmed; nothing is sent there later.
    await until(t, 28, 9, 0);
    const d = t.bot.services.directory;
    const person = { source: "person" as const, detail: "test", at: t.clock.now() };
    d.upsertGroup({ zaloId: PG_HA, name: PG_HA, memberCount: 3 });
    d.classifyGroup(PG_HA, { kind: "private", classId: B22, subjectId: w.ha, confidence: 1, evidence: person });
    d.setMemberRole(PG_HA, PARENT_HA, { role: "ph", confidence: 1, evidence: person });
    await minutes(t, 2);
    expect(sentTo(t, PG_HA)).toEqual([]);
    const gvBefore = textsTo(t, GV).length;
    const answer = await mine(t, PARENT_HA, PG_HA, "điểm em mấy?");
    expect(answer).not.toContain("đang chấm");
    expect(answer).not.toContain("xong em gửi");
    expect(answer).toContain("đã chấm xong");
    expect(answer).toContain("đã báo cô gửi bài");
    await quiet(t);
    const told = textsTo(t, GV).slice(gvBefore).filter((x) => x.includes("Gia đình Phạm Hà (B2.2) hỏi về bài"));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("chưa có nhóm gia đình đã xác nhận");
    expect(told[0]).toContain("gửi bài cho gia đình");
    // Asked again: the GV is not told twice.
    await mine(t, PARENT_HA, PG_HA, "điểm em mấy?");
    await quiet(t);
    expect(textsTo(t, GV).filter((x) => x.includes("Gia đình Phạm Hà (B2.2) hỏi về bài"))).toHaveLength(1);
  });

  it("a dispute about work marked missing gives the GV no grading page, even with returned work", async () => {
    const w = await start({ enabled: ["handoff"], modes: { handoff: "auto" } });
    const { t } = w;
    await until(t, 27, 8, 2);
    await dm(t, `${askFor(t, "lớp B2.2")} ok hết`);
    await quiet(t);
    await minutes(t, 2);
    expect(gradingOf(t, w.minh)?.state).toBe("returned");
    const pagesBefore = sentTo(t, GV).filter((m) => (m.images?.length ?? 0) > 0).length;
    const out = await t.bot.services.commands.run({
      action: "family.notice",
      args: { kind: "dispute", text: "Cháu nộp bài rồi mà báo thiếu ạ" },
      requester: { kind: "person", zaloId: PARENT_MINH, threadId: PG_MINH },
      reason: "test",
    });
    expect(out.status).toBe("done");
    await quiet(t);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM f_grading_disputes").get()).toEqual({ n: 0 });
    expect(textsTo(t, GV).join("\n")).not.toContain("không đồng ý với bài chấm đã gửi");
    expect(sentTo(t, GV).filter((m) => (m.images?.length ?? 0) > 0).length).toBe(pagesBefore);
  });

  it("a dispute shows the GV the page; the GV's correction is read back, made, and the work goes back to the family once", async () => {
    const w = await start({ enabled: ["handoff"], modes: { handoff: "auto" } });
    const { t } = w;
    await until(t, 27, 8, 2);
    await dm(t, `${askFor(t, "lớp B2.2")} ok hết`);
    await quiet(t);
    await minutes(t, 2);
    expect(sentTo(t, PG_MINH)).toHaveLength(1);
    const g = gradingOf(t, w.minh);
    expect(g?.score).toBe(5);
    const out = await t.bot.services.commands.run({
      action: "family.notice",
      args: { kind: "dispute", text: "Cô chấm nhầm câu 3 của cháu rồi ạ, cháu viết has gone" },
      requester: { kind: "person", zaloId: PARENT_MINH, threadId: PG_MINH },
      reason: "test",
    });
    expect(out.status).toBe("done");
    await quiet(t);
    expect(db(t).prepare("SELECT grading_id, item FROM f_grading_disputes").all()).toEqual([{ grading_id: g?.id, item: "3" }]);
    expect(textsTo(t, GV).join("\n")).toContain("không đồng ý với bài chấm đã gửi (bài 1 câu 3)");
    // The GV replies to that page: read back with the new score and the return, made after "ok".
    await t.say(GV, GV, "câu 3 đúng", { threadKind: "user", quote: { msgId: pageMsgOf(t, g?.id ?? "", "dispute-pages"), senderId: "bot" } });
    await quiet(t);
    const rb = readBackOf(t);
    expect(rb?.text_vi).toContain("Đỗ Đức Minh: bài 1 câu 3 → đúng, điểm 5 → 7,5, và gửi lại bài cho Đỗ Đức Minh");
    expect(sentTo(t, PG_MINH)).toHaveLength(1);
    await dm(t, `${rb?.code ?? ""} ok`);
    await quiet(t);
    const again = sentTo(t, PG_MINH);
    expect(again).toHaveLength(2);
    expect(again[1]?.text).toContain("Cô đã chấm lại bài 1 câu 3 nhé: 7,5/10.");
    expect(again[1]?.images?.length).toBe(1);
    expect(scoresOf(t, w.minh)).toMatchObject([{ value: 7.5 }]);
    expect(textsTo(t, GV).join("\n")).toContain("đã gửi lại bài đã sửa của Đỗ Đức Minh cho gia đình");
    // Once: a repeated "ok", more minutes and a restart send nothing more.
    await dm(t, `${rb?.code ?? ""} ok`);
    await t.restart();
    await minutes(t, 3);
    expect(sentTo(t, PG_MINH)).toHaveLength(2);
  });
});
