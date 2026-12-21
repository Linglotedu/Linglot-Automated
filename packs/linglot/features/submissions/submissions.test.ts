import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClaimStore, ClassStore, createLinglotPack, StudentStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { parseUntil } from "./actions.js";
import { captionKind } from "./engine.js";
import { submissionsMigrations } from "./migrations.js";

const FEATURE = "submissions";
const CLASS = "B2.2";
const GV = "gv-co-lan";
const PARENT = "ph-me-hien";
const STUDENT = "hs-hien";
/** Made-up group ids: Hiền's private group (confirmed), An's private group (matched by the sheet only), the main group. */
const PG = "g-pg-b2-2-hien";
const PG_AN = "g-pg-b2-2-an";
const MG = "g-mg-b2-2";
const WEEK = "2026-W52";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; hien: string; an: string; ha: string; k12: string; workbook: string };

/** Tuesday 22/12/2026 10:00. B2.2 (Monday 20:00) with three students; this week's K12 is due Thursday, the Workbook Friday. */
async function start(mode: Mode = "auto"): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(), start: vnDate(2026, 12, 22, 10, 0), enabled: [FEATURE], modes: { [FEATURE]: mode }, heartbeatMs: 3_600_000 });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [hien, an, ha] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Phạm Minh Hiền", row: 1 }, { name: "Lê An", row: 2 }, { name: "Trần Hà", row: 3 }]).map((s) => s.id) as [string, string, string];
  const at = t.clock.now();
  const group = (id: string, kind: "private" | "main", subjectId: string | undefined, source: "person" | "sheet"): void => {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 4 });
    d.classifyGroup(id, { kind, classId: CLASS, ...(subjectId ? { subjectId } : {}), confidence: 1, evidence: { source, detail: "test", at } });
  };
  group(PG, "private", hien, "person");
  group(PG_AN, "private", an, "sheet");
  group(MG, "main", undefined, "person");
  d.setMemberRole(PG, PARENT, { role: "ph", confidence: 1, evidence: { source: "person", detail: "test", at } });
  d.setMemberRole(PG, STUDENT, { role: "hs", confidence: 1, evidence: { source: "person", detail: "test", at } });
  const w = new WeekStore({ db, clock: t.clock, emit: () => {} });
  const k12 = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "K12 buổi 12 (21/12)", dueAt: vnDate(2026, 12, 24, 23, 59) });
  const workbook = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook buổi 12 (21/12)", dueAt: vnDate(2026, 12, 25, 23, 59) });
  t.familiesOn();
  return { t, hien, an, ha, k12, workbook };
}

const subs = (t: TestBot) => new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
const photo = (n: number, name?: string): AttachmentRef => ({ kind: "photo", refId: `p${n}`, url: `https://photo.example.test/p${n}.jpg`, ...(name ? { name } : {}) });
const send = (t: TestBot, thread: string, from: string, n: number, text = "", name?: string) => t.say(thread, from, text, { msgId: `m${n}`, attachments: [photo(n, name)] });
const minutes = (t: TestBot, m: number) => t.run(m * 60_000);
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const screenshots = (t: TestBot): LinglotEvents["screenshot.received"][] => {
  const got: LinglotEvents["screenshot.received"][] = [];
  // The pack's events ride on the platform's bus, typed there with the core's events only.
  const bus = t.bot.services.events as unknown as { on(name: "screenshot.received", fn: (e: LinglotEvents["screenshot.received"]) => void): void };
  bus.on("screenshot.received", (e) => void got.push(e));
  return got;
};
const isVision = (input: AiInput): boolean => (input.images?.length ?? 0) > 0;
const asGv = { kind: "person" as const, zaloId: GV, threadId: GV };

describe("submissions: photos become one submission per burst", () => {
  it("records five photos sent within two minutes as one submission with one 👍, placed by the rules", async () => {
    const { t, hien, workbook } = await start();
    for (let i = 1; i <= 5; i++) {
      // The caption on the first photo says pages: with the K12 still open, an uncaptioned burst would go to the vision tier.
      await send(t, PG, STUDENT, i, i === 1 ? "workbook ạ" : "");
      await t.run(25_000);
    }
    await minutes(t, 3);
    await t.flush();
    const all = subs(t).forWeek(CLASS, WEEK);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ studentId: hien, assignmentId: workbook, mediaIds: ["p1", "p2", "p3", "p4", "p5"], classifiedBy: "rule", late: false });
    expect(t.channel.reactions.map((r) => [r.ref.msgId, r.emoji])).toEqual([["m1", "👍"]]);
    expect(t.ai.calls).toEqual([]);
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("starts a new submission after a quiet gap longer than burstMinutes", async () => {
    const { t } = await start();
    await send(t, PG, STUDENT, 1);
    await minutes(t, 5);
    await send(t, PG, STUDENT, 2);
    await t.flush();
    expect(subs(t).forWeek(CLASS, WEEK)).toHaveLength(2);
    expect(t.channel.reactions).toHaveLength(2);
  });

  it("counts work sent from a parent's phone for the private group's student", async () => {
    const { t, hien } = await start();
    await send(t, PG, PARENT, 1, "Con em nộp bài workbook ạ");
    await t.flush();
    expect(subs(t).forWeek(CLASS, WEEK).map((s) => s.studentId)).toEqual([hien]);
  });

  it("only tracks work from a private group nobody confirmed: no reaction, no message", async () => {
    const { t, an } = await start();
    await send(t, PG_AN, "ph-me-an", 1);
    await minutes(t, 3);
    await t.flush();
    expect(subs(t).forWeek(CLASS, WEEK).map((s) => s.studentId)).toEqual([an]);
    expect(t.channel.reactions).toEqual([]);
    expect(t.bot.services.drafts.list({ feature: FEATURE })).toEqual([]);
  });

  it("drafts the reaction in shadow mode, and still records", async () => {
    const { t } = await start("shadow");
    await send(t, PG, STUDENT, 1);
    await t.flush();
    expect(t.channel.reactions).toEqual([]);
    expect(t.bot.services.drafts.list({ feature: FEATURE }).map((d) => [d.threadId, d.reaction?.emoji])).toEqual([[PG, "👍"]]);
    expect(subs(t).forWeek(CLASS, WEEK)).toHaveLength(1);
  });

  it("keeps one submission when the bot restarts in the middle of a burst", async () => {
    const { t } = await start();
    await send(t, PG, STUDENT, 1);
    await send(t, PG, STUDENT, 2);
    await t.restart();
    await t.run(30_000);
    await send(t, PG, STUDENT, 3);
    await minutes(t, 3);
    await t.flush();
    const all = subs(t).forWeek(CLASS, WEEK);
    expect(all).toHaveLength(1);
    expect(all[0]?.mediaIds).toEqual(["p1", "p2", "p3"]);
    expect(t.channel.reactions).toHaveLength(1);
  });

  it("records a parent's photos in the main group for their child: 👍 and no text there", async () => {
    const { t, hien } = await start();
    await send(t, MG, PARENT, 1);
    await minutes(t, 3);
    await t.flush();
    expect(subs(t).forWeek(CLASS, WEEK).map((s) => s.studentId)).toEqual([hien]);
    expect(t.channel.reactions.map((r) => r.ref.threadId)).toEqual([MG]);
    expect(textsTo(t, MG)).toEqual([]);
  });

  it("never counts photos from the class's staff", async () => {
    const { t } = await start();
    await send(t, PG, GV, 1);
    await send(t, MG, GV, 2);
    await t.flush();
    expect(subs(t).forWeek(CLASS, WEEK)).toEqual([]);
  });

  it("marks work after the Saturday deadline late", async () => {
    const { t, workbook } = await start();
    await t.run(vnDate(2026, 12, 27, 9, 0).getTime() - t.clock.now().getTime());
    await send(t, PG, STUDENT, 1, "workbook ạ");
    expect(subs(t).forWeek(CLASS, WEEK)[0]).toMatchObject({ assignmentId: workbook, late: true });
  }, 120_000);
});

describe("submissions: what the work is", () => {
  it("files a Workbook photo under this week's assignment when last week's is still open for the child", async () => {
    const { t, workbook } = await start();
    const w = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    w.addAssignment({ classId: CLASS, isoWeek: "2026-W51", kind: "workbook", title: "Workbook buổi 11 (14/12)", dueAt: vnDate(2026, 12, 19, 23, 59) });
    await send(t, PG, STUDENT, 1, "workbook ạ");
    expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: workbook, isoWeek: WEEK, late: false });
    expect(subs(t).forWeek(CLASS, "2026-W51", { closed: true })).toEqual([]);
  });

  it("places an uncaptioned page by the rules in this week, not last week's open one", async () => {
    const { t, hien, k12, workbook } = await start();
    const w = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    w.addAssignment({ classId: CLASS, isoWeek: "2026-W51", kind: "workbook", title: "Workbook buổi 11 (14/12)", dueAt: vnDate(2026, 12, 19, 23, 59) });
    subs(t).mark({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: k12, by: GV });
    await send(t, PG, STUDENT, 1);
    expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: workbook, isoWeek: WEEK });
  });

  it("lets the vision tier file a page of last week's book under last week: late, not done, and this week stays open", async () => {
    const { t } = await start();
    const w = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    const last = w.addAssignment({ classId: CLASS, isoWeek: "2026-W51", kind: "workbook", title: "Workbook buổi 11 (14/12)", dueAt: vnDate(2026, 12, 19, 23, 59) });
    t.channel.addMedia("p1", "trang", "image/jpeg");
    t.ai.reply(isVision, { choice: "a1", confidence: 0.95 });
    await send(t, PG, STUDENT, 1, "", "Screenshot_1.png");
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).bySource("m1")?.classifiedBy).toBe("ai"));
    expect(t.ai.calls[0]?.input.system).toContain("Workbook buổi 11");
    expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: last, isoWeek: "2026-W51", late: true, closed: true });
    expect(subs(t).forWeek(CLASS, "2026-W51")).toEqual([]);
  });

  it("reads the kind from the caption and hands a K12 result to scores-capture", async () => {
    const { t, k12, hien } = await start();
    const got = screenshots(t);
    await send(t, PG, STUDENT, 1, "K12 của em ạ");
    await minutes(t, 3);
    expect(subs(t).forWeek(CLASS, WEEK)[0]).toMatchObject({ assignmentId: k12, classifiedBy: "rule" });
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ studentId: hien, classId: CLASS, kind: "k12", assignmentId: k12, threadId: PG, attachments: [photo(1)] });
    expect(t.ai.calls).toEqual([]);
  });

  it("asks the vision tier when unsure, with the open assignments as the only options", async () => {
    const { t, k12 } = await start();
    const got = screenshots(t);
    t.channel.addMedia("p1", "ảnh màn hình", "image/png");
    t.ai.reply(isVision, { choice: "a1", confidence: 0.92 });
    await send(t, PG, STUDENT, 1, "", "Screenshot_20261222.png");
    await t.flush();
    expect(t.ai.calls).toEqual([]);
    await minutes(t, 3);
    // The photo is downloaded to disk first: wait for the real file system, not the bot's clock.
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(t.ai.calls.map((c) => c.tier)).toEqual(["vision"]);
    expect(t.ai.calls[0]?.input.system).toContain("a1: K12 buổi 12 (21/12) (k12");
    expect(subs(t).forWeek(CLASS, WEEK)[0]).toMatchObject({ assignmentId: k12, classifiedBy: "ai", confidence: 0.92 });
    expect(got.map((e) => e.kind)).toEqual(["k12"]);
  });

  it("sends an uncaptioned photo to the vision tier while a K12 is open, so a K12 screenshot is not filed as a page", async () => {
    const { t, k12 } = await start();
    const got = screenshots(t);
    t.channel.addMedia("p1", "ảnh kết quả", "image/jpeg");
    t.ai.reply(isVision, { choice: "a1", confidence: 0.9 });
    await send(t, PG, STUDENT, 1);
    expect(subs(t).forWeek(CLASS, WEEK)[0]?.confidence).toBeLessThan(0.7);
    await minutes(t, 3);
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(t.ai.calls.map((c) => c.tier)).toEqual(["vision"]);
    expect(subs(t).forWeek(CLASS, WEEK)[0]).toMatchObject({ assignmentId: k12, classifiedBy: "ai" });
    expect(got.map((e) => e.kind)).toEqual(["k12"]);
  });

  it("places an uncaptioned photo by the rules once the student's K12 is in", async () => {
    const { t, hien, k12, workbook } = await start();
    subs(t).mark({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: k12, by: GV });
    await send(t, PG, STUDENT, 1);
    await minutes(t, 3);
    await t.flush();
    expect(subs(t).forWeek(CLASS, WEEK).find((s) => s.sourceMsgId === "m1")).toMatchObject({ assignmentId: workbook, classifiedBy: "rule" });
    expect(t.ai.calls).toEqual([]);
  });

  it("asks once for clearer pages when the vision tier cannot read them", async () => {
    const { t } = await start();
    t.channel.addMedia("p1", "ảnh mờ", "image/jpeg");
    t.ai.reply(isVision, { choice: "unreadable", confidence: 0.9 });
    await send(t, PG, STUDENT, 1, "", "Screenshot_1.jpg");
    await minutes(t, 3);
    await vi.waitFor(() => expect(t.ai.calls).toHaveLength(1));
    await minutes(t, 3);
    await t.flush();
    // A private group reads as the parents' place: Vinh is "em" and they are "gia đình".
    expect(textsTo(t, PG)).toEqual(["Ảnh bài vừa gửi em chưa xem rõ được. Gia đình chụp lại rõ hơn (đủ sáng, thẳng trang) rồi gửi vào đây giúp em nhé."]);
  });

  it("keeps the rules' reading when the vision tier fails, never crashing", async () => {
    const { t } = await start();
    t.channel.addMedia("p1", "ảnh", "image/png");
    t.ai.failWith(new Error("AI off"));
    await send(t, PG, STUDENT, 1, "", "Screenshot_2.png");
    await minutes(t, 3);
    await vi.waitFor(() => expect(t.ai.calls).toHaveLength(1));
    await t.flush();
    expect(subs(t).forWeek(CLASS, WEEK)[0]).toMatchObject({ classifiedBy: "rule" });
    expect(subs(t).forWeek(CLASS, WEEK)[0]?.assignmentId).toBeUndefined();
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("moves the burst when a later photo's caption names the kind", async () => {
    const { t, k12 } = await start();
    const got = screenshots(t);
    await send(t, PG, STUDENT, 1);
    await send(t, PG, STUDENT, 2, "đây là K12 ạ");
    await minutes(t, 3);
    expect(subs(t).forWeek(CLASS, WEEK)).toMatchObject([{ assignmentId: k12, mediaIds: ["p1", "p2"] }]);
    expect(got.map((e) => e.kind)).toEqual(["k12"]);
  });

  it("reads kinds from captions without accents", () => {
    expect(captionKind("bai TAK12 cua em")).toBe("k12");
    expect(captionKind("em gửi vở ghi ạ")).toBe("notebook");
    expect(captionKind("Shadowing tuần này")).toBe("shadowing");
    expect(captionKind("em vô nhóm nộp bài")).toBeUndefined();
    expect(captionKind("vở chữa workbook ạ")).toBe("workbook_fix");
    expect(captionKind("vo chua bai viet")).toBe("writing_fix");
    expect(captionKind("em chưa làm xong workbook ạ")).toBe("workbook");
    expect(captionKind("em gửi vở chữa bài")).toBeUndefined();
  });
});

/** The notebook and the two corrections books, all due on Tuesday; TAK12 and the Workbook are in. */
async function withBooks(): Promise<World & { books: Record<"notebook" | "workbook_fix" | "writing_fix", string> }> {
  const w = await start();
  const { t, hien, k12, workbook } = w;
  const books = { notebook: "as-notebook", workbook_fix: "as-workbook-fix", writing_fix: "as-writing-fix" };
  const add = t.bot.services.db.prepare("INSERT INTO p_linglot_assignments (id, class_id, iso_week, kind, title, due_at, subject_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  for (const [kind, id] of Object.entries(books)) add.run(id, CLASS, WEEK, kind, `${kind} buổi 12`, vnDate(2026, 12, 22, 23, 59).toISOString(), kind, t.clock.now().toISOString());
  for (const id of [k12, workbook]) subs(t).mark({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: id, by: GV });
  return { ...w, books };
}

describe("submissions: the three books", () => {
  it("asks the child which book it is, in private, and files it by the answer", async () => {
    const { t, books } = await withBooks();
    t.channel.addMedia("p1", "trang vở", "image/jpeg");
    t.ai.reply(isVision, { choice: "which-book", confidence: 0.9, neat: true });
    await send(t, MG, PARENT, 1);
    await minutes(t, 3);
    await vi.waitFor(() => expect(t.ai.calls).toHaveLength(1));
    await minutes(t, 1);
    await t.flush();
    expect(textsTo(t, MG)).toEqual([]);
    expect(textsTo(t, PG)).toEqual(["Hiền ơi, em vừa gửi vở ghi, vở chữa Workbook hay vở chữa bài viết thế? Em nhắn thầy một câu để thầy ghi cho đúng nhé."]);
    await t.say(PG, STUDENT, "vở chữa workbook ạ");
    expect(subs(t).bySource("m1")?.assignmentId).toBe(books.workbook_fix);
  });

  it("a neat one gets its one line in private, once a week, also when it came to the main group; an ordinary one none", async () => {
    const { t, books } = await withBooks();
    t.channel.addMedia("p1", "trang vở", "image/jpeg");
    t.channel.addMedia("p2", "trang vở", "image/jpeg");
    t.ai.reply(isVision, { choice: "a3", confidence: 0.95, neat: true });
    for (const [n, calls] of [[1, 1], [2, 2]] as const) {
      await send(t, MG, PARENT, n, "vở ghi của con ạ");
      await minutes(t, 3);
      await vi.waitFor(() => expect(t.ai.calls).toHaveLength(calls));
      await minutes(t, 1);
      await t.flush();
    }
    expect(subs(t).bySource("m1")?.assignmentId).toBe(books.notebook);
    expect(textsTo(t, MG)).toEqual([]);
    expect(textsTo(t, PG)).toEqual(["Em ghi bài rõ ràng, sạch đẹp."]);
  });
});

describe("submissions: em nộp rồi", () => {
  const claims = (t: TestBot) => new ClaimStore({ db: t.bot.services.db, clock: t.clock }).forWeek(CLASS, WEEK).map((c) => [c.studentId, c.kind, c.day]);

  it("is noted for TAK12 without the AI, and never counts as handed in", async () => {
    const { t, hien } = await start();
    await t.say(PG, STUDENT, "Em làm xong TAK12 rồi ạ");
    // Like every untagged word of a family, it is answered after the minutes left to the teacher.
    await minutes(t, 6);
    await t.flush();
    expect(claims(t)).toEqual([[hien, "k12", "2026-12-24"]]);
    expect(subs(t).forWeek(CLASS, WEEK)).toEqual([]);
    expect(textsTo(t, PG)).toEqual(["Thế là tốt rồi, thầy ghi nhận em đã xong TAK12 nhé."]);
    expect(t.ai.calls).toEqual([]);
  });

  it("does not settle paper work: he says which photo he has not seen", async () => {
    const { t } = await start();
    await t.say(PG, PARENT, "con nộp workbook rồi ạ");
    // Like every untagged word of a family, it is answered after the minutes left to the teacher.
    await minutes(t, 6);
    await t.flush();
    expect(claims(t)).toEqual([]);
    expect(textsTo(t, PG)).toEqual(["Em chưa thấy ảnh Workbook, gia đình nhắc con chụp gửi vào nhóm này giúp em nhé ạ."]);
  });

  it("is nobody's to say for a child in the class group, nor a teacher's", async () => {
    const { t } = await start();
    await t.say(MG, STUDENT, "Em làm xong TAK12 rồi ạ");
    await t.say(PG, GV, "Em làm xong TAK12 rồi ạ");
    await t.flush();
    expect(claims(t)).toEqual([]);
    expect(t.channel.sent).toEqual([]);
  });
});

describe("submissions: the staff tools", () => {
  it("lists who has not handed in each assignment", async () => {
    const { t } = await start();
    await send(t, PG, STUDENT, 1, "workbook");
    const out = await t.bot.services.commands.run({ action: "homework.missing", args: { classId: CLASS }, requester: asGv, reason: "test" });
    expect(out.status).toBe("done");
    expect(out.result?.messageVi).toContain("K12 (K12 buổi 12 (21/12), hạn 24/12): thiếu 3/3: Phạm Minh Hiền, Lê An, Trần Hà");
    expect(out.result?.messageVi).toContain("Workbook (Workbook buổi 12 (21/12), hạn 25/12): thiếu 2/3: Lê An, Trần Hà");
  });

  it("answers the typed question in a direct message without asking the AI", async () => {
    const { t } = await start();
    await t.say(GV, GV, "B2.2 ai chua nop workbook?", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, GV).at(-1)).toContain("Workbook (Workbook buổi 12 (21/12), hạn 25/12): thiếu 3/3");
    expect(textsTo(t, GV).at(-1)).not.toContain("K12 buổi 12");
    expect(t.ai.calls).toEqual([]);
  });

  it("records work a GV received privately, and counts late work on time", async () => {
    const { t, an, k12 } = await start();
    const out = await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student: "Lê An", kind: "k12" }, requester: asGv, reason: "test" });
    expect(out.status).toBe("done");
    expect(subs(t).forWeek(CLASS, WEEK)).toMatchObject([{ studentId: an, assignmentId: k12, classifiedBy: "person" }]);
    const nobody = await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student: "Bình", kind: "k12" }, requester: asGv, reason: "test" });
    expect(nobody.result?.messageVi).toContain("chưa có bạn nào tên “Bình”");
  });

  it("asks which assignment when a mark names no kind and the week has several, recording nothing", async () => {
    const { t } = await start();
    const out = await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student: "Lê An" }, requester: asGv, reason: "test" });
    expect(out.status).toBe("done");
    expect(out.result?.messageVi).toContain("Lê An nộp bài nào rồi ạ?");
    expect(out.result?.data).toMatchObject({ ok: false, need: "bài nào" });
    expect(subs(t).forWeek(CLASS, WEEK)).toEqual([]);
  });

  it("files a mark with no kind under the week's only assignment, so the student leaves the missing list", async () => {
    const { t, an } = await start();
    const last = "2026-W51";
    const only = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: last, kind: "workbook", title: "Workbook buổi 11 (14/12)", dueAt: vnDate(2026, 12, 18, 23, 59) });
    const out = await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student: "Lê An", week: "last" }, requester: asGv, reason: "test" });
    expect(out.result?.messageVi).toContain("Đã ghi");
    // Handed in after its due date, it counts in the week it came in (this week), still under last week's assignment.
    expect([...subs(t).forWeek(CLASS, last), ...subs(t).forWeek(CLASS, WEEK)]).toMatchObject([{ studentId: an, assignmentId: only }]);
    const missing = await t.bot.services.commands.run({ action: "homework.missing", args: { classId: CLASS, week: "last" }, requester: asGv, reason: "test" });
    expect(missing.result?.messageVi).toContain("thiếu 2/3: Phạm Minh Hiền, Trần Hà");
  });

  it("refuses a GV of another class", async () => {
    const { t } = await start();
    const out = await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student: "An" }, requester: { kind: "person", zaloId: "gv-other", threadId: "gv-other" }, reason: "test" });
    expect(out.status).toBe("denied");
  });

  it("gives more time and tells the family's private group", async () => {
    const { t, hien, k12 } = await start();
    const out = await t.bot.services.commands.run({ action: "submission.extend", args: { classId: CLASS, student: "Minh Hiền", kind: "k12", until: "chủ nhật" }, requester: asGv, reason: "test" });
    expect(out.status).toBe("done");
    expect(subs(t).extensionOf(hien, k12)?.dueAt).toEqual(vnDate(2026, 12, 27, 23, 59));
    await t.flush();
    expect(textsTo(t, PG)).toEqual(["Hiền ơi, thầy cô cho em nộp K12 đến hết ngày 27/12 nhé."]);
  });

  it("changes nothing in shadow mode: the family's line is a draft", async () => {
    const { t, hien, k12 } = await start("shadow");
    await t.bot.services.commands.run({ action: "submission.extend", args: { classId: CLASS, student: "Minh Hiền", kind: "k12", until: "27/12" }, requester: asGv, reason: "test" });
    expect(subs(t).extensionOf(hien, k12)).toBeUndefined();
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    expect(t.bot.services.drafts.list({ feature: FEATURE }).map((d) => d.threadId)).toEqual([PG]);
  });

  it("reads the last day of an extension", () => {
    expect(parseUntil("chủ nhật", "2026-12-22")).toBe("2026-12-27");
    expect(parseUntil("thứ 3", "2026-12-22")).toBe("2026-12-22");
    expect(parseUntil("27/12", "2026-12-22")).toBe("2026-12-27");
    expect(parseUntil("5/1", "2026-12-22")).toBe("2027-01-05");
    expect(parseUntil("31/2", "2026-12-22")).toBeUndefined();
    expect(parseUntil("tuần sau", "2026-12-22")).toBe("2027-01-03");
    expect(parseUntil("lúc nào cũng được", "2026-12-22")).toBeUndefined();
  });
});

describe("submissions: migrations", () => {
  it("are additive and stay in the feature's tables", () => {
    for (const m of submissionsMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});
