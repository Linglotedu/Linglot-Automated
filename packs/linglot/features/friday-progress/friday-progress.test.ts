import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, ScoreStore, StudentStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { fridayProgressMigrations } from "./migrations.js";
import { looksLikeTable } from "./observers.js";

/**
 * The Friday table (BS-1 §6, §10): 20:30, a picture with the results so far, no approval; each child's list of missing work
 * follows once it is out; a table a teacher posted counts instead; a trial is a draft; a class without its group gets an alert.
 */

const FEATURE = "friday-progress";
const CLASS = "B2.2";
const WEEK = "2026-W52";
const KEY = `friday-table:${CLASS}:${WEEK}`;
const GV = "gv-co-lan";
const MG = "g-mg-b2-2";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; done: LinglotEvents["stats.friday"][] };

/** B2.2 on Friday evening: Workbook due Thursday (An has 8.6, Minh handed his in), TAK12 today (no list sent), the notebook on Saturday. */
async function start(o: { mode?: Mode; at?: Date; mainGroup?: boolean; work?: boolean } = {}): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(), start: o.at ?? vnDate(2026, 12, 25, 20, 20), enabled: [FEATURE, "control-room", "post-check"], modes: { [FEATURE]: o.mode ?? "auto", "post-check": "off" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [an, , minh] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Lê An", row: 1 }, { name: "Trần Thu Hà", row: 2 }, { name: "Đỗ Đức Minh", row: 3 }]).map((s) => s.id) as [string, string, string];
  if (o.mainGroup !== false) {
    d.upsertGroup({ zaloId: MG, name: MG, memberCount: 30 });
    d.classifyGroup(MG, { kind: "main", classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  }
  if (o.work !== false) {
    const w = new WeekStore({ db, clock: t.clock, emit: () => {} });
    const wb = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook 12", dueAt: vnDate(2026, 12, 24, 23, 59) });
    w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "TAK12", dueAt: vnDate(2026, 12, 25, 23, 59) });
    w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "notebook", title: "Vở ghi", dueAt: vnDate(2026, 12, 26, 23, 59) });
    new ScoreStore({ db, clock: t.clock, emit: () => {} }).record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "workbook", assignmentId: wb, value: 8.6, source: "bot", returnedAt: vnDate(2026, 12, 24, 21, 0) });
    new SubmissionStore({ db, clock: t.clock, emit: () => {} }).record({ studentId: minh, classId: CLASS, isoWeek: WEEK, assignmentId: wb, mediaIds: ["m"], receivedAt: vnDate(2026, 12, 24, 20, 0), sourceMsgId: "x", classifiedBy: "rule", confidence: 0.9 });
  }
  const done: World["done"] = [];
  (t.bot.services.events as unknown as { on(n: "stats.friday", f: (e: LinglotEvents["stats.friday"]) => void): void }).on("stats.friday", (e) => void done.push(e));
  return { t, done };
}

/** Drawing a picture takes real time, which the fake clock does not wait for: runs on until nothing new is written. */
async function quiet(t: TestBot): Promise<void> {
  const count = (): number => (t.bot.services.db.prepare("SELECT (SELECT COUNT(*) FROM outbox) + (SELECT COUNT(*) FROM asks) AS n").get() as { n: number }).n;
  let last = -1;
  for (let same = 0, i = 0; i < 400 && same < 8; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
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
const sent = (t: TestBot, thread = MG) => t.channel.sent.filter((m) => m.threadId === thread);
const step = (t: TestBot): unknown => t.bot.services.db.prepare('SELECT state, "by" FROM f_friday_progress_steps WHERE "key" = ?').get(KEY);

describe("friday-progress: the provisional table", () => {
  it("at 20:30 the picture goes out by itself, with no name in the words; then each child's list may follow", async () => {
    const { t, done } = await start();
    await until(t, 25, 20, 29);
    expect(sent(t)).toEqual([]);
    expect(done).toEqual([]);
    await until(t, 25, 20, 32);
    const [post, ...more] = sent(t);
    expect(more).toEqual([]);
    expect(post?.images).toHaveLength(1);
    expect(existsSync(post?.images?.[0] ?? "")).toBe(true);
    expect(post?.text).toBe("Thống kê bài tập tạm thời lớp B2.2, tuần 21/12 - 27/12.");
    expect(done.map((e) => [e.classId, e.isoWeek])).toEqual([[CLASS, WEEK]]);
    expect(step(t)).toEqual({ state: "done", by: null });

    await t.restart();
    await until(t, 25, 22, 0);
    expect(sent(t)).toHaveLength(1);
  }, 240_000);

  it("(shadow) a draft only, and nobody's list is brought forward", async () => {
    const { t, done } = await start({ mode: "shadow" });
    await until(t, 25, 20, 35);
    expect(sent(t)).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'draft' AND feature = ? AND thread_id = ?").get(FEATURE, MG)).toEqual({ n: 1 });
    expect(done).toEqual([]);
  }, 240_000);

  it("a class without its one main group: nothing is posted, the management hears why, and the children's lists still go", async () => {
    const { t, done } = await start({ mainGroup: false });
    await until(t, 25, 20, 35);
    expect(t.bot.services.alerts.since(new Date(0)).some((a) => a.key.startsWith("friday-progress-no-main:B2.2"))).toBe(true);
    expect(done).toHaveLength(1);
  }, 240_000);

  it("a week without homework has no table and no missed step; one the bot slept through is skipped, never posted late", async () => {
    const { t } = await start({ work: false });
    await until(t, 25, 20, 35);
    expect(step(t)).toBeUndefined();
    await tb?.close();
    const late = await start({ at: vnDate(2026, 12, 25, 22, 40) });
    await until(late.t, 25, 22, 45);
    expect(sent(late.t)).toEqual([]);
    expect(step(late.t)).toEqual({ state: "skipped", by: null });
  }, 240_000);

  it("a table a teacher posted first counts: as text, or as a picture that shows this class's results", async () => {
    const { t, done } = await start({ at: vnDate(2026, 12, 25, 15, 0) });
    await t.say(MG, GV, "Thống kê tạm thời tiến độ tuần này của lớp nhé");
    await until(t, 25, 20, 35);
    expect(sent(t)).toEqual([]);
    expect(step(t)).toEqual({ state: "by-person", by: GV });
    // Posted in the afternoon, it does not bring the evening lists forward.
    expect(done).toEqual([]);
    await tb?.close();

    const p = await start({ at: vnDate(2026, 12, 25, 20, 0) });
    let reads = 0;
    p.t.ai.reply((i) => (i.images?.length ?? 0) > 0, () => (reads++ === 0 ? { isResults: false, names: [] } : { isResults: true, names: ["Lê An", "Đỗ Đức Minh"] }));
    for (const id of ["trang-vo", "ket-qua"]) {
      p.t.channel.addMedia(id, id, "image/png");
      await p.t.say(MG, GV, "", { msgId: id, attachments: [{ kind: "photo", refId: id, url: `https://photo.example.test/${id}.jpg` }] });
      await until(p.t, 25, 20, 1 + reads);
    }
    await until(p.t, 25, 20, 35);
    expect(reads).toBe(2);
    expect(step(p.t)).toEqual({ state: "by-person", by: GV });
    expect(sent(p.t)).toEqual([]);
  }, 240_000);
});

describe("friday-progress: pieces", () => {
  it("recognises a table by its marks or its words", () => {
    expect(looksLikeTable("An ✅ Minh ❌ Hà ✅")).toBe(true);
    expect(looksLikeTable("tien do nop bai tuan nay")).toBe(true);
    expect(looksLikeTable("Các con nhớ nộp bài nhé ✅")).toBe(false);
  });

  it("migrations are additive and use the feature's own tables", () => {
    for (const m of fridayProgressMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});
