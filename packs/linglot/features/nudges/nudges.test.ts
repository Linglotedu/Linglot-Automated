import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, Families, StudentStore, SubmissionStore, WeekStore } from "../../src/index.js";
import { lastDayOf } from "./actions.js";
import { nudgesMigrations } from "./migrations.js";

/**
 * Nudges (feature architecture §4.3; scenarios §3, §8.C): one message per student with work due soon and nothing received,
 * never the same assignment twice in 48 hours, never to a paused student, one round per slot whatever the restarts, and a
 * class reminder asked at night waits for 07:00 and says so.
 */

const FEATURE = "nudges";
const CLASS = "B2.2";
const WEEK = "2026-W52";
const GV = "gv-co-lan";
const SG = "g-staff";
const MG = "g-mg-b2-2";
const PG = { hien: "g-pg-b2-2-hien", an: "g-pg-b2-2-an", ha: "g-pg-b2-2-ha", minh: "g-pg-b2-2-minh" } as const;

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Ids = Record<keyof typeof PG, string>;
type World = { t: TestBot; ids: Ids };

/**
 * B2.2 with its GV and four students, each with a confirmed private group, and the class group. K12 is due Thursday 24/12
 * and Workbook Friday 25/12. An handed in both, Minh the Workbook; Hiền and Hà nothing; Hà's nudges are paused.
 */
async function start(o: { mode?: Mode; at: Date }): Promise<World> {
  // Quiet hours as these scenarios were written: 21:30–07:00.
  tb = await createTestBot({ approveMainPosts: true, pack: createLinglotPack(), start: o.at, modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000, settings: { "outbox.quietStart": "21:30", "outbox.quietEnd": "07:00" } });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [hien, an, ha, minh] = new StudentStore(db, t.clock)
    .addMany(CLASS, [
      { name: "Phạm Minh Hiền", row: 1 },
      { name: "Lê An", row: 2 },
      { name: "Trần Thu Hà", row: 3 },
      { name: "Đỗ Đức Minh", row: 4 },
    ])
    .map((s) => s.id) as [string, string, string, string];
  const ids: Ids = { hien, an, ha, minh };
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  for (const k of Object.keys(PG) as (keyof typeof PG)[]) {
    d.upsertGroup({ zaloId: PG[k], name: PG[k], memberCount: 4 });
    d.classifyGroup(PG[k], { kind: "private", classId: CLASS, subjectId: ids[k], confidence: 1, evidence: person });
  }
  d.upsertGroup({ zaloId: MG, name: MG, memberCount: 30 });
  d.classifyGroup(MG, { kind: "main", classId: CLASS, confidence: 1, evidence: person });
  d.upsertGroup({ zaloId: SG, name: SG, memberCount: 8 });
  d.classifyGroup(SG, { kind: "staff", confidence: 1, evidence: person });
  const w = new WeekStore({ db, clock: t.clock, emit: () => {} });
  const k12 = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "K12 buổi 12", dueAt: vnDate(2026, 12, 24, 23, 59) });
  const workbook = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook buổi 12", dueAt: vnDate(2026, 12, 25, 23, 59) });
  const subs = new SubmissionStore({ db, clock: t.clock, emit: () => {} });
  const got = (studentId: string, assignmentId: string, n: number): void => {
    subs.record({ studentId, classId: CLASS, isoWeek: WEEK, assignmentId, mediaIds: [`m-${n}`], receivedAt: vnDate(2026, 12, 21, 21, 0), sourceMsgId: `msg-${n}`, classifiedBy: "rule", confidence: 0.9 });
  };
  got(an, k12, 1);
  got(an, workbook, 2);
  got(minh, workbook, 3);
  new Families({ db, clock: t.clock, directory: d }).pause(ha, vnDate(2026, 12, 28, 0, 0), GV, "test");
  t.familiesOn();
  return { t, ids };
}

async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const draftsTo = (t: TestBot, thread: string): string[] =>
  (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map(
    (r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "",
  );
const run = (t: TestBot, action: string, zaloId: string, threadId: string, args: Record<string, unknown>) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId, threadId }, reason: "test" });
const ok = (t: TestBot) => t.say(GV, GV, "ok", { threadKind: "user" });

describe("nudges: the rounds and a class reminder (scenarios §8.C)", () => {
  it("nudges Tuesday at 19:00, and Wednesday's class reminder skips the student nudged Tuesday and the paused one", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 22, 18, 50) });
    await until(t, 22, 18, 59);
    expect(Object.values(PG).flatMap((g) => textsTo(t, g))).toEqual([]);
    await until(t, 22, 19, 5);
    // Due within 3 days: K12 (Thursday), not yet the Workbook (Friday 23:59).
    expect(textsTo(t, PG.hien)).toEqual(["Hiền ơi, em còn thiếu K12 (hạn thứ 5, 24/12) nhé. Làm xong em chụp bài gửi vào nhóm này nha."]);
    expect(textsTo(t, PG.minh)).toHaveLength(1);
    expect(textsTo(t, PG.an)).toEqual([]);
    expect(textsTo(t, PG.ha)).toEqual([]);

    // Wednesday: the GV asks for a class reminder. The read-back names who is nudged and who is skipped, and why.
    await until(t, 23, 10, 0);
    const out = await run(t, "homework.remindClass", GV, SG, { classId: CLASS });
    expect(out.status).toBe("done");
    await t.flush();
    const readBack = textsTo(t, GV).join("\n");
    expect(readBack).toContain("nhắc riêng 1 bạn chưa nộp: Phạm Minh Hiền");
    expect(readBack).toContain("Trần Thu Hà (đang tạm dừng nhắc)");
    expect(readBack).toContain("Đỗ Đức Minh (đã được nhắc trong 48 giờ qua)");
    expect(textsTo(t, MG)).toEqual([]);
    await ok(t);
    await t.flush();
    // The class group: what is due, no names. Hiền: only the Workbook (K12 was named to her yesterday). Minh: nothing new.
    const mg = textsTo(t, MG);
    expect(mg).toHaveLength(1);
    expect(mg[0]).toContain("K12 (hạn thứ 5, 24/12)");
    for (const name of ["Hiền", "An", "Hà", "Minh"]) expect(mg[0]).not.toContain(name);
    expect(textsTo(t, PG.hien).at(-1)).toBe("Hiền ơi, em còn thiếu Workbook (hạn thứ 6, 25/12) nhé. Làm xong em chụp bài gửi vào nhóm này nha.");
    expect(textsTo(t, PG.minh)).toHaveLength(1);
    expect(textsTo(t, PG.ha)).toEqual([]);
    expect(textsTo(t, GV).join("\n")).toContain("Đã nhắn nhóm lớp B2.2 và nhắc riêng 1 bạn: Phạm Minh Hiền.");

    // Once per class per day.
    const again = await run(t, "homework.remindClass", GV, SG, { classId: CLASS });
    expect(again.result?.messageVi).toContain("nhắc lớp B2.2 lúc 10:00 rồi");
  }, 240_000);

  it("a restart at 18:59 on Thursday still gives one round", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 24, 18, 50) });
    await until(t, 24, 18, 59);
    await t.restart();
    await until(t, 24, 19, 3);
    await t.restart();
    await until(t, 24, 19, 30);
    expect(textsTo(t, PG.hien)).toHaveLength(1);
    expect(textsTo(t, PG.hien)[0]).toContain("K12 (hạn thứ 5, 24/12), Workbook (hạn thứ 6, 25/12)");
    expect(textsTo(t, PG.minh)).toHaveLength(1);
    expect(textsTo(t, PG.ha)).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT state FROM f_nudges_steps WHERE \"key\" = ?").get(`nudges:${CLASS}:${WEEK}-4`)).toEqual({ state: "done" });
  }, 240_000);

  it("a class reminder asked at 22:00 waits for 07:00 and says so", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 22, 22, 0) });
    await run(t, "homework.remindClass", GV, SG, { classId: CLASS });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Đang giờ im lặng nên tin đi lúc 07:00 23/12.");
    await ok(t);
    await t.flush();
    expect(textsTo(t, GV).filter((x) => x.startsWith("Đã nhắn nhóm lớp B2.2"))).toEqual([expect.stringContaining("tin đi lúc 07:00 23/12") as string]);
    await until(t, 23, 6, 55);
    expect([MG, PG.hien, PG.minh].flatMap((g) => textsTo(t, g))).toEqual([]);
    await until(t, 23, 7, 10);
    expect(textsTo(t, MG)).toHaveLength(1);
    expect(textsTo(t, PG.hien)).toHaveLength(1);
    expect(textsTo(t, PG.minh)).toHaveLength(1);
    // The Tuesday round's window closed while it was night: it is skipped, never sent late.
    expect(t.bot.services.db.prepare("SELECT state FROM f_nudges_steps WHERE \"key\" = ?").get(`nudges:${CLASS}:${WEEK}-2`)).toEqual({ state: "skipped" });
  }, 240_000);

  it("a nudge approved at 23:45 is checked again at 07:00: work handed in at 23:50 is never asked for", async () => {
    const { t, ids } = await start({ at: vnDate(2026, 12, 22, 23, 40) });
    await run(t, "homework.remindClass", GV, SG, { classId: CLASS });
    await t.flush();
    await until(t, 22, 23, 45);
    await ok(t);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("nhắc riêng 2 bạn: Phạm Minh Hiền, Đỗ Đức Minh");
    // Hiền hands in both pieces at 23:50, after the approval.
    await until(t, 22, 23, 50);
    const s = t.bot.services;
    const subs = new SubmissionStore({ db: s.db, clock: t.clock, emit: () => {} });
    for (const [i, a] of new WeekStore({ db: s.db, clock: t.clock, emit: () => {} }).assignments(CLASS, WEEK).entries()) {
      subs.record({ studentId: ids.hien, classId: CLASS, isoWeek: WEEK, assignmentId: a.id, mediaIds: [`late-${i}`], receivedAt: t.clock.now(), sourceMsgId: `late-msg-${i}`, classifiedBy: "rule", confidence: 0.9 });
    }
    await until(t, 23, 7, 10);
    expect(textsTo(t, PG.hien)).toEqual([]);
    // Minh still has K12 missing: his nudge goes, and the outbox drops it if it cannot go before K12 is due.
    expect(textsTo(t, PG.minh)).toEqual(["Minh ơi, em còn thiếu K12 (hạn thứ 5, 24/12) nhé. Làm xong em chụp bài gửi vào nhóm này nha."]);
    const row = s.db.prepare("SELECT deadline FROM outbox WHERE thread_id = ?").get(PG.minh) as { deadline: string | null };
    expect(row.deadline).toBe(vnDate(2026, 12, 24, 23, 59).toISOString());
    expect(s.db.prepare("SELECT state, reason FROM f_nudges_held WHERE student_id = ?").get(ids.hien)).toEqual({ state: "dropped", reason: "nothing missing any more" });
  }, 240_000);

  it("in trial mode the round is drafts only", async () => {
    const { t } = await start({ mode: "shadow", at: vnDate(2026, 12, 22, 18, 58) });
    await until(t, 22, 19, 5);
    expect(Object.values(PG).flatMap((g) => textsTo(t, g))).toEqual([]);
    expect(draftsTo(t, PG.hien)).toHaveLength(1);
    expect(draftsTo(t, PG.ha)).toEqual([]);
  }, 240_000);
});

describe("nudges: a teacher's requests", () => {
  it("nudges the student of the family group the GV asks in, at once, once a day", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const out = await run(t, "homework.remindStudent", GV, PG.hien, {});
    expect(out.status).toBe("done");
    await t.flush();
    expect(textsTo(t, PG.hien)).toEqual(["Hiền ơi, em còn thiếu K12 (hạn thứ 5, 24/12), Workbook (hạn thứ 6, 25/12) nhé. Làm xong em chụp bài gửi vào nhóm này nha."]);
    const again = await run(t, "homework.remindStudent", GV, PG.hien, {});
    expect(again.result?.messageVi).toContain("đã nhắc Phạm Minh Hiền rồi");
    await t.flush();
    expect(textsTo(t, PG.hien)).toHaveLength(1);
    // Anyone who is not the class's staff gets nothing.
    const parent = await run(t, "homework.remindStudent", "ph-me-hien", PG.hien, {});
    expect(parent.result?.messageVi).toBeUndefined();
  }, 240_000);

  it("pauses a student to the end of Sunday by default and resumes on request", async () => {
    const { t, ids } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const fam = new Families({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory });
    const out = await run(t, "student.pause", GV, SG, { classId: CLASS, student: "Phạm Minh Hiền" });
    expect(out.result?.messageVi).toContain("tạm dừng nhắc bài cho Phạm Minh Hiền (lớp B2.2) đến hết chủ nhật, 27/12");
    expect(fam.pausedUntil(ids.hien)).toEqual(vnDate(2026, 12, 28, 0, 0));
    const back = await run(t, "student.resume", GV, SG, { classId: CLASS, student: "Phạm Minh Hiền" });
    expect(back.result?.messageVi).toContain("Đã bỏ tạm dừng");
    expect(fam.pausedUntil(ids.hien)).toBeUndefined();
  }, 240_000);

  it("lets a chuyên môn act only on the classes of their own level, and a GV only on their own class", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const d = t.bot.services.directory;
    d.grantRole("cm-b1", "chuyen_mon", { classId: "B1" });
    d.grantRole("cm-b2", "chuyen_mon", { classId: "B2" });
    d.grantRole("gv-b17", "gv", { classId: "B1.7" });
    expect((await run(t, "homework.remindClass", "cm-b1", SG, { classId: CLASS })).status).toBe("denied");
    expect((await run(t, "homework.remindClass", "gv-b17", SG, { classId: CLASS })).status).toBe("denied");
    expect((await run(t, "student.pause", "gv-b17", SG, { classId: CLASS, student: "Phạm Minh Hiền" })).status).toBe("denied");
    expect((await run(t, "homework.remindClass", "cm-b2", SG, { classId: CLASS })).status).not.toBe("denied");
  }, 240_000);
});

describe("nudges: pieces", () => {
  it("reads the last day of a pause", () => {
    expect(lastDayOf("27/12", "2026-12-23")).toBe("2026-12-27");
    expect(lastDayOf("3/1", "2026-12-23")).toBe("2027-01-03");
    expect(lastDayOf("2027-01-05", "2026-12-23")).toBe("2027-01-05");
    expect(lastDayOf("31/02", "2026-12-23")).toBeUndefined();
    expect(lastDayOf("mai", "2026-12-23")).toBeUndefined();
  });

  it("migrations are additive and use the feature's own tables", () => {
    for (const m of nudgesMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

