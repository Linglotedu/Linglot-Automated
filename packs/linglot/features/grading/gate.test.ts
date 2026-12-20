import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { scoreOf, type Graded } from "../../src/domain/scoring.js";
import { ClassStore, createLinglotPack, StudentStore } from "../../src/index.js";
import type { Ctx } from "./engine.js";
import { gradingIntents } from "./intents.js";

/**
 * The level gate and the accuracy loop (Phase 3 plan, Task 9): a level without a passed eval set is graded silently in
 * `confirm` (nothing to the GV, its batches stay silent after it passes); `grading.status` says why; `grading.accuracy`
 * reports agreement per level to BQL and chuyên môn; the rotation student is left out of the batch and compared with the
 * GV's own score; the morning message carries the Monday line.
 */

const FEATURE = "grading";
const B22 = "B2.2";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const CM_B1 = "cm-co-hoa";
const WEEK = "2026-W52";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const db = (t: TestBot) => t.bot.services.db;
const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Waits in real time until the jobs stop adding messages and approvals (pages are drawn in real time). */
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
async function until(t: TestBot, at: Date): Promise<void> {
  await t.run(at.getTime() - t.clock.now().getTime());
  await quiet(t);
}

let pageN = 0;
function pageFile(t: TestBot, submissionId: string): { path: string; hash: string } {
  const dir = join(t.dir, "media", "grading-pages");
  mkdirSync(dir, { recursive: true });
  const n = ++pageN;
  const path = join(dir, `gate-${n}.png`);
  const c = createCanvas(600, 800);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 600, 800);
  writeFileSync(path, c.toBuffer("image/png"));
  db(t).prepare("INSERT INTO f_grading_pages (submission_id, idx, path, width, height, hash, created_at) VALUES (?, 0, ?, 600, 800, ?, ?)").run(submissionId, path, `h${n}`, t.clock.now().toISOString());
  return { path, hash: `h${n}` };
}

const item = (n: number, verdict: Graded["verdict"], answer: string, key: string): Graded => ({ exercise: "1", item: String(n), answer, verdict, key, confidence: 0.95, box: { x: 0.1, y: 0.1 * n, w: 0.3, h: 0.05 } });
const FOUR = [item(1, "right", "went", "went"), item(2, "wrong", "goed", "went"), item(3, "right", "saw", "saw"), item(4, "right", "ate", "ate")];

function grade(t: TestBot, studentId: string, isoWeek = WEEK): string {
  const sub = `sub-${studentId}-${++pageN}`;
  const { path, hash } = pageFile(t, sub);
  return ctxOf(t).pack.gradings.draft({
    submissionId: sub,
    studentId,
    classId: B22,
    isoWeek,
    pages: [{ page: 24, hash, path, items: FOUR }],
    score: scoreOf(FOUR).score,
    comment: { vi: "Em xem lại câu 2 nhé.", en: "Please look at item 2 again." },
    keyVersions: ["key-24"],
  }).id;
}

type World = { t: TestBot; an: string; minh: string };

/** Sunday 27/12/2026 07:55: B2.2 (cô Lan, the bot as TA) with Lê An and Đỗ Đức Minh graded as drafts. */
async function start(o: { mode?: Mode; at?: Date } = {}): Promise<World> {
  tb = await createTestBot({
    bilingual: true,
    pack: createLinglotPack(),
    start: o.at ?? vnDate(2026, 12, 27, 7, 55),
    enabled: [FEATURE, "control-room"],
    modes: { [FEATURE]: o.mode ?? "confirm", "control-room": "auto" },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const d = t.bot.services.directory;
  new ClassStore({ db: db(t), clock: t.clock, directory: d, emit: () => {} }).upsert(B22, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: B22 });
  d.grantRole(BQL, "bql");
  d.grantRole(CM_B1, "chuyen_mon", { classId: "B1" });
  const [an, minh] = new StudentStore(db(t), t.clock).addMany(B22, [{ name: "Lê An", row: 1 }, { name: "Đỗ Đức Minh", row: 2 }]).map((s) => s.id) as [string, string];
  grade(t, an);
  grade(t, minh);
  return { t, an, minh };
}

const passB2 = (t: TestBot, pages = 30): void => ctxOf(t).pack.accuracy.evals.record([{ level: "B2", pages, items: pages * 10, itemsAgreed: pages * 10, scored: pages, scoresAgreed: pages, runAt: t.clock.now() }]);
const gvAsks = (t: TestBot) => (db(t).prepare("SELECT COUNT(*) AS n FROM asks WHERE approver_json LIKE ?").get(`%${GV}%`) as { n: number }).n;
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
async function command(t: TestBot, action: string, args: Record<string, unknown>, who: string): Promise<string> {
  const out = await t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId: who, threadId: who }, reason: "test" });
  return out.messageVi ?? "";
}

describe("grading: the level gate", () => {
  it("(confirm) a level without an eval result stays drafting: nothing to the GV, status says why; its batch stays silent after the level passes", async () => {
    const { t, an } = await start();
    await until(t, vnDate(2026, 12, 27, 8, 30));
    expect(gvAsks(t)).toBe(0);
    expect(textsTo(t, GV)).toEqual([]);
    expect((db(t).prepare("SELECT COUNT(*) AS n FROM f_grading_silent").get() as { n: number }).n).toBe(1);
    const status = await command(t, "grading.status", { classId: B22 }, GV);
    expect(status).toContain("Trình độ B2 đang chấm thử");
    expect(status).toContain("chưa chạy bộ chấm thử");
    expect(status).toContain("2 chấm thử lúc trình độ chưa đạt bộ chấm thử, không gửi giáo viên");

    // Too few pages is not enough either.
    passB2(t, 29);
    expect(await command(t, "grading.status", { classId: B22 }, GV)).toContain("bộ chấm thử chưa đạt (29 trang");

    // The level passes on Monday: the silent batch is never sent (not even as late work), the next week's is.
    passB2(t);
    await until(t, vnDate(2026, 12, 28, 18, 30));
    expect(gvAsks(t)).toBe(0);
    expect(await command(t, "grading.status", { classId: B22 }, GV)).not.toContain("Trình độ B2 đang chấm thử");
    grade(t, an, "2026-W53");
    await until(t, vnDate(2027, 1, 3, 8, 30));
    expect(gvAsks(t)).toBe(1);
    expect(textsTo(t, GV).some((x) => x.includes("Lê An"))).toBe(true);
  }, 120_000);

  it("(shadow) drafts the batch as usual for Tri to read, and only marks nothing silent", async () => {
    const { t } = await start({ mode: "shadow" });
    await until(t, vnDate(2026, 12, 27, 8, 30));
    expect((db(t).prepare("SELECT COUNT(*) AS n FROM f_grading_silent").get() as { n: number }).n).toBe(0);
    expect((db(t).prepare("SELECT COUNT(*) AS n FROM f_grading_rounds").get() as { n: number }).n).toBe(1);
  }, 60_000);

  it("leaves the rotation student out of the batch (held for the GV) and compares the GV's own score", async () => {
    const { t, minh } = await start();
    passB2(t);
    db(t).prepare("INSERT INTO p_linglot_rotation (class_id, iso_week, student_id, set_by, set_at) VALUES (?, ?, ?, 'test', ?)").run(B22, WEEK, minh, t.clock.now().toISOString());
    await until(t, vnDate(2026, 12, 27, 8, 30));
    const summary = (db(t).prepare("SELECT text_vi FROM asks WHERE approver_json LIKE ?").get(`%${GV}%`) as { text_vi: string }).text_vi;
    expect(summary).toContain("Lê An");
    expect(summary).not.toContain("Đỗ Đức Minh");
    expect(ctxOf(t).pack.gradings.ofStudent(B22, minh)[0]?.state).toBe("held");
    // The GV's own score of Minh's work (7.5 by the bot), through scores.enter.
    ctxOf(t).pack.scores.record({ classId: B22, isoWeek: WEEK, studentId: minh, kind: "workbook", value: 8, source: "gv" });
    const [b2] = ctxOf(t).pack.accuracy.levels();
    expect(b2).toMatchObject({ level: "B2", gradings: 1, scored: 1, scoresAgreed: 0, items: 0 });
  }, 60_000);
});

describe("grading: the accuracy loop", () => {
  it("reports agreement per level to BQL, only their level to a scoped chuyên môn, and a Monday line in the morning message", async () => {
    const { t, an, minh } = await start({ at: vnDate(2026, 12, 20, 10, 0) });
    passB2(t);
    const c = ctxOf(t);
    // Minh's item 2 was right after all, and An's score is the GV's own: one item of eight changed, one score of two moved.
    const batch = c.pack.gradings.openBatches(B22)[0];
    const minhG = c.pack.gradings.ofStudent(B22, minh)[0];
    const anG = c.pack.gradings.ofStudent(B22, an)[0];
    if (!batch || !minhG || !anG) throw new Error("no batch");
    c.pack.gradings.correct(minhG.id, { kind: "item", exercise: "1", item: "2", verdict: "right" }, GV);
    c.pack.gradings.correct(anG.id, { kind: "score", score: 7.75 }, GV);
    expect(c.pack.gradings.approve(batch.id, GV).ok).toBe(true);

    const bql = await command(t, "grading.accuracy", {}, BQL);
    expect(bql).toContain("B2: 4 tuần qua giáo viên giữ nguyên 87,5 % số câu đã chấm (8 câu)");
    expect(bql).toContain("50,0 % số bài điểm lệch không quá 0,25 (2 bài)");
    expect(bql).toContain("bộ chấm thử đạt (30 trang");
    expect(bql).not.toContain("§5.1");
    expect(await command(t, "grading.accuracy", { level: "B2" }, CM_B1)).toContain("chỉ báo độ chính xác");
    expect(await command(t, "grading.accuracy", {}, CM_B1)).not.toContain("B2:");

    // Monday 21/12 07:30: the morning message carries the line.
    await until(t, vnDate(2026, 12, 21, 7, 35));
    const digest = textsTo(t, "control").find((x) => x.includes("Tin buổi sáng")) ?? "";
    expect(digest).toContain("Chấm bài (thứ 2, độ chính xác theo trình độ):");
    expect(digest).toContain("B2: 4 tuần qua giáo viên giữ nguyên 87,5 %");
  }, 60_000);

  it("matches the accuracy question in both languages", () => {
    const match = (text: string): string | undefined => gradingIntents.find((i) => i.patterns.some((p) => p.test(text)))?.action;
    expect(match("cham bai co chinh xac khong?")).toBe("grading.accuracy");
    expect(match("do chinh xac cham bai b2")).toBe("grading.accuracy");
    expect(match("grading accuracy")).toBe("grading.accuracy");
  });
});
