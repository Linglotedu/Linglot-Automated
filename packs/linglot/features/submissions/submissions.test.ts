import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClaimStore, ClassStore, createLinglotPack, ScoreStore, SessionCalendar, StudentStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { sawWork } from "../../src/domain/submissions.js";
import { parseUntil } from "./actions.js";
import { captionKind, guess, type Ctx } from "./engine.js";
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

/** He answers families in this test; the centre leaves that to the teachers. */
const answering = (t: TestBot): void => void t.bot.services.settings.setOverride("qa", "answers", true, "test", "test");

/** Tuesday 22/12/2026 10:00 (`at`: when he takes the class on). B2.2 (Monday 20:00) with three students; this week's K12 is due Thursday, the Workbook Friday. */
async function start(mode: Mode = "auto", startsAt = vnDate(2026, 12, 22, 10, 0)): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(), start: startsAt, enabled: [FEATURE], modes: { [FEATURE]: mode }, heartbeatMs: 3_600_000 });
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
/** To the first look at a burst sent just now, and until that look has failed: the next one is a minute later, however fast the files are read. */
const firstLookFails = async (t: TestBot): Promise<void> => {
  await minutes(t, 2);
  await vi.waitFor(() => expect(t.bot.services.db.prepare("SELECT state, outcome FROM f_submissions_bursts").all()).toEqual([{ state: "open", outcome: "ai-failed" }]));
  expect(t.ai.calls).toHaveLength(1);
};
/** Moves on until `check` holds. The look that is going on ends first, each time: it reads the files in real time, and only a moving clock starts the next one. */
const passUntil = (t: TestBot, m: number, check: () => void): Promise<void> =>
  vi.waitFor(async () => {
    await minutes(t, m);
    await vi.waitFor(check, { timeout: 3_000 });
  }, { timeout: 15_000 });
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const screenshots = (t: TestBot): LinglotEvents["screenshot.received"][] => {
  const got: LinglotEvents["screenshot.received"][] = [];
  // The pack's events ride on the platform's bus, typed there with the core's events only.
  const bus = t.bot.services.events as unknown as { on(name: "screenshot.received", fn: (e: LinglotEvents["screenshot.received"]) => void): void };
  bus.on("screenshot.received", (e) => void got.push(e));
  return got;
};
/** How the look tier sorts a burst: its choice, the pages, how sure, neat. */
const sorted = (...groups: [string, number[], number?, boolean?][]) => ({ groups: groups.map(([choice, pages, confidence = 0.95, neat]) => ({ choice, pages, confidence, ...(neat ? { neat } : {}) })) });
const isVision = (input: AiInput): boolean => (input.images?.length ?? 0) > 0;
/** The looks at what was handed in; the conversation sees the same pictures. */
const looks = (t: TestBot) => t.ai.calls.filter((c) => c.input.system?.includes("the family's messages, in order:") === true);
const asGv = { kind: "person" as const, zaloId: GV, threadId: GV };

const away = Object.assign(new Error("HTTP 402"), { name: "AiUnavailableError", called: true, away: true });

describe("submissions: the week he takes a class on", () => {
  const wrote = (t: TestBot, n: number, at: Date, more: { text?: string; from?: string; files?: number[]; self?: boolean } = {}): void =>
    t.channel.wrote({ threadId: PG, senderId: more.from ?? STUDENT, msgId: `m${n}`, at, text: more.text ?? "", attachments: (more.files ?? [n]).map((x) => photo(x)), ...(more.self ? { fromSelf: true } : {}) });

  it("reads the family's group back once: what came before he had the list counts as handed in, with no like and no word", async () => {
    const { t, hien, an, k12, workbook } = await start("auto", vnDate(2026, 12, 24, 10, 0));
    wrote(t, 1, vnDate(2026, 12, 19, 20, 0), { text: "workbook ạ" }); // last week's
    wrote(t, 2, vnDate(2026, 12, 22, 20, 0));
    wrote(t, 3, vnDate(2026, 12, 22, 20, 1), { text: "Em gửi workbook ạ", files: [] });
    wrote(t, 4, vnDate(2026, 12, 23, 9, 0), { from: GV, text: "workbook mẫu nhé" });
    wrote(t, 5, vnDate(2026, 12, 23, 9, 5), { self: true, text: "workbook" });
    wrote(t, 6, vnDate(2026, 12, 23, 21, 0), { text: "K12 ạ" });
    // What came a moment ago, live and in the history too, is one piece of work.
    await send(t, PG, STUDENT, 7, "K12 ạ");
    wrote(t, 7, t.clock.now(), { text: "K12 ạ" });
    t.channel.addMedia("p2", "trang workbook", "image/jpeg");
    t.ai.reply(isVision, (i: AiInput) => {
      expect(i.system).toContain("Em gửi workbook ạ");
      return sorted(["a2", [1]]);
    });
    await minutes(t, 5);
    await vi.waitFor(() => expect(subs(t).forWeek(CLASS, WEEK)).toHaveLength(3));
    await minutes(t, 5);
    await t.flush();
    const of = (assignmentId: string) => subs(t).forWeek(CLASS, WEEK).filter((s) => s.studentId === hien && s.assignmentId === assignmentId).flatMap((s) => s.mediaIds).sort();
    expect([of(workbook), of(k12)]).toEqual([["p2"], ["p6", "p7"]]);
    expect(t.channel.reactions.map((r) => r.ref.msgId)).toEqual(["m7"]);
    expect([...textsTo(t, PG), ...textsTo(t, GV)]).toEqual([]);
    // Once, and only the groups he knows whose they are.
    expect(t.channel.historyReads.map((r) => r.groupId)).toEqual([PG]);
    // Now he has seen all of that child's week: what is not there was not handed in. Of the others he cannot say it.
    const pack = (t.bot.services.plugins.ctxOf("submissions") as unknown as Ctx).pack;
    expect([hien, an].map((id) => sawWork(pack, CLASS, WEEK, id, "workbook"))).toEqual([true, false]);
  });

  it("asks Zalo for a group again later when it was refused, three times in all", async () => {
    const { t } = await start("auto", vnDate(2026, 12, 24, 10, 0));
    t.channel.historyRefused.add(PG);
    await minutes(t, 150);
    expect(t.channel.historyReads).toHaveLength(3);
  });

  it("reads back what came earlier on the Monday he joined, and nothing of a class he had before the week began", async () => {
    const { t, workbook } = await start("auto", vnDate(2026, 12, 21, 22, 11));
    wrote(t, 1, vnDate(2026, 12, 21, 21, 59), { text: "workbook ạ" });
    await minutes(t, 5);
    expect(subs(t).forWeek(CLASS, WEEK)).toMatchObject([{ assignmentId: workbook, mediaIds: ["p1"] }]);
    await t.close();
    const known = await start("auto", vnDate(2026, 12, 20, 23, 50));
    await minutes(known.t, 30);
    expect(known.t.channel.historyReads).toEqual([]);
  });
});

describe("submissions: the management may be the parent", () => {
  it("what one of them puts into a child's own group is that child's work, and is looked at; what the class's teachers put there never is", async () => {
    const { t, hien, workbook } = await start();
    const MOTHER = "bql-me-hien";
    t.bot.services.directory.grantRole(MOTHER, "bql");
    t.ai.reply(isVision, () => sorted(["none", [1]]));
    await send(t, PG, GV, 1, "Workbook trang 24");
    await send(t, PG, MOTHER, 2, "Workbook trang 24 ạ");
    expect(subs(t).forWeek(CLASS, WEEK)).toMatchObject([{ studentId: hien, assignmentId: workbook, sourceMsgId: "m2" }]);
    await minutes(t, 20);
    expect(t.channel.reactions.map((r) => r.ref.msgId)).toEqual(["m2"]);
    // Without a word it may be anything, a notice for one: what it shows decides.
    t.channel.addMedia("p3", "lịch nghỉ Tết", "image/jpeg");
    await send(t, PG, MOTHER, 3);
    await minutes(t, 4);
    await vi.waitFor(() => expect(looks(t)).toHaveLength(1));
    await vi.waitFor(() => expect(subs(t).forWeek(CLASS, WEEK).filter((s) => s.assignmentId !== undefined).map((s) => s.sourceMsgId)).toEqual(["m2"]));
    // In the main group the management speaks for the centre.
    await send(t, MG, MOTHER, 4, "Workbook trang 24 ạ");
    expect(subs(t).bySource("m4")).toBeUndefined();
  });
});

describe("submissions: photos become one submission per burst", () => {
  it("records five photos sent within two minutes as one submission with one 👍, placed by the rules", async () => {
    const { t, hien, workbook } = await start();
    for (let i = 1; i <= 5; i++) {
      // The caption on the first photo says pages: with the K12 still open, an uncaptioned burst would go to the look tier.
      await send(t, PG, STUDENT, i, i === 1 ? "workbook ạ" : "");
      await t.run(25_000);
    }
    await minutes(t, 3);
    await t.flush();
    const all = subs(t).forWeek(CLASS, WEEK);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ studentId: hien, assignmentId: workbook, mediaIds: ["p1", "p2", "p3", "p4", "p5"], classifiedBy: "rule", late: false });
    expect(t.channel.reactions.map((r) => [r.ref.msgId, r.emoji])).toEqual([["m1", "👍"]]);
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

  it("homework taken out of the plan and set again later has the work back that came for it, never another homework of that kind", async () => {
    const { t, workbook, k12 } = await start();
    const w = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    await send(t, PG, STUDENT, 1, "workbook ạ");
    await send(t, PG, STUDENT, 2, "K12 ạ");
    await minutes(t, 5);
    const placed = (): (string | undefined)[] => ["m1", "m2"].map((id) => subs(t).bySource(id)?.assignmentId);
    expect(placed()).toEqual([workbook, k12]);
    // The Workbook goes out of the plan; a second TAK12 stands beside the first, and the first goes.
    const k12Again = { kind: "k12" as const, title: "K12 buổi 13", dueAt: vnDate(2026, 12, 26, 23, 59) };
    w.addAssignment({ classId: CLASS, isoWeek: WEEK, ...k12Again });
    w.replaceAssignments(CLASS, WEEK, [k12Again], "test");
    t.bot.services.db.prepare("UPDATE p_linglot_assignments SET created_at = '2026-12-22T00:00:00.000Z'").run();
    await minutes(t, 5);
    expect(placed()).toEqual([undefined, undefined]);
    const dueAt = vnDate(2026, 12, 26, 23, 59);
    w.replaceAssignments(CLASS, WEEK, [k12Again, { kind: "workbook", title: "Workbook 12", dueAt }, { kind: "k12", title: "K12 buổi 14", dueAt }], "test");
    await minutes(t, 2);
    expect(placed()).toEqual([w.assignments(CLASS, WEEK).find((a) => a.kind === "workbook")?.id, undefined]);
    expect(subs(t).bySource("m1")).toMatchObject({ classifiedBy: "rule", late: false });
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

  it("lets the look tier file a page of last week's book under last week: late, not done, and this week stays open", async () => {
    const { t } = await start();
    const w = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    const last = w.addAssignment({ classId: CLASS, isoWeek: "2026-W51", kind: "workbook", title: "Workbook buổi 11 (14/12)", dueAt: vnDate(2026, 12, 19, 23, 59) });
    t.channel.addMedia("p1", "trang", "image/jpeg");
    t.ai.reply(isVision, sorted(["a1", [1], 0.95]));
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
  });

  it("asks the look tier when unsure, with the open assignments as the only options", async () => {
    const { t, k12 } = await start();
    const got = screenshots(t);
    t.channel.addMedia("p1", "ảnh màn hình", "image/png");
    t.ai.reply(isVision, sorted(["a1", [1], 0.92]));
    await send(t, PG, STUDENT, 1, "", "Screenshot_20261222.png");
    await t.flush();
    await minutes(t, 3);
    // The photo is downloaded to disk first: wait for the real file system, not the bot's clock.
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(t.ai.calls.map((c) => c.tier)).toEqual(["look"]);
    expect(t.ai.calls[0]?.input.system).toContain("a1: K12 buổi 12 (21/12) (k12");
    expect(subs(t).forWeek(CLASS, WEEK)[0]).toMatchObject({ assignmentId: k12, classifiedBy: "ai", confidence: 0.92 });
    expect(got.map((e) => e.kind)).toEqual(["k12"]);
  });

  it("sends an uncaptioned photo to the look tier while a K12 is open, so a K12 screenshot is not filed as a page", async () => {
    const { t, k12 } = await start();
    const got = screenshots(t);
    t.channel.addMedia("p1", "ảnh kết quả", "image/jpeg");
    t.ai.reply(isVision, sorted(["a1", [1], 0.9]));
    await send(t, PG, STUDENT, 1);
    expect(subs(t).forWeek(CLASS, WEEK)[0]?.confidence).toBeLessThan(0.7);
    await minutes(t, 3);
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(t.ai.calls.map((c) => c.tier)).toEqual(["look"]);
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
  });

  it("where he answers no family, asks the class's teachers to have an unreadable photo sent again", async () => {
    const { t } = await start();
    t.channel.addMedia("p1", "ảnh mờ", "image/jpeg");
    t.ai.reply(isVision, sorted(["unreadable", [1], 0.9]));
    await send(t, PG, STUDENT, 1, "", "Screenshot_1.jpg");
    await minutes(t, 3);
    await vi.waitFor(() => expect(t.ai.calls).toHaveLength(1));
    await minutes(t, 3);
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    expect(textsTo(t, GV)).toEqual([expect.stringMatching(/ảnh bài Phạm Minh Hiền \(lớp B2\.2\) gửi lúc 10:00 22\/12 em không đọc được ạ\. .* nhờ em ấy chụp lại rõ hơn giúp em nhé\./u)]);
  });

  it("asks once for clearer pages when the look tier cannot read them", async () => {
    const { t } = await start();
    answering(t);
    t.channel.addMedia("p1", "ảnh mờ", "image/jpeg");
    t.ai.reply(isVision, sorted(["unreadable", [1], 0.9]));
    await send(t, PG, STUDENT, 1, "", "Screenshot_1.jpg");
    await minutes(t, 3);
    await vi.waitFor(() => expect(t.ai.calls).toHaveLength(1));
    await minutes(t, 3);
    await t.flush();
    // A private group reads as the parents' place: Vinh is "thầy" and they are "gia đình".
    expect(textsTo(t, PG)).toEqual(["Ảnh bài vừa gửi thầy chưa xem rõ được. Gia đình chụp lại rõ hơn (đủ sáng, thẳng trang) rồi gửi vào đây giúp thầy nhé."]);
  });

  it("looks once more when the look tier fails, then keeps the rules' reading, never crashing", async () => {
    const { t } = await start();
    t.channel.addMedia("p1", "ảnh", "image/png");
    t.ai.failWith(new Error("AI off"));
    await send(t, PG, STUDENT, 1, "", "Screenshot_2.png");
    await firstLookFails(t);
    await minutes(t, 1);
    await vi.waitFor(() => expect(t.ai.calls).toHaveLength(2));
    await minutes(t, 5);
    await t.flush();
    expect(t.ai.calls).toHaveLength(2);
    expect(subs(t).forWeek(CLASS, WEEK)[0]).toMatchObject({ classifiedBy: "rule" });
    expect(subs(t).forWeek(CLASS, WEEK)[0]?.assignmentId).toBeUndefined();
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("while the AI is away the photos wait for hours, and are filed once it is back", async () => {
    const { t, k12, hien } = await start();
    for (const n of [1, 2]) t.channel.addMedia(`p${n}`, `ảnh ${n}`, "image/jpeg");
    t.ai.failWith(away);
    await send(t, PG, STUDENT, 1);
    await minutes(t, 10);
    await send(t, PG, STUDENT, 2);
    const states = (): unknown[] => t.bot.services.db.prepare("SELECT state, outcome FROM f_submissions_bursts ORDER BY last_at").all();
    await passUntil(t, 30, () => expect(states()).toEqual([{ state: "open", outcome: "ai-away" }, { state: "open", outcome: "ai-away" }]));
    expect(subs(t).unseen(hien)).toBe(true);
    t.ai.recover().reply(isVision, sorted(["a1", [1, 2], 0.9]));
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).forWeek(CLASS, WEEK)).toMatchObject([{ assignmentId: k12, classifiedBy: "ai" }, { assignmentId: k12, classifiedBy: "ai" }]));
    expect(subs(t).unseen(hien)).toBe(false);
  });

  it("waits three days for an AI that is away; then the rules' reading stays", async () => {
    const { t } = await start();
    t.channel.addMedia("p1", "ảnh 1", "image/jpeg");
    t.ai.failWith(away);
    await send(t, PG, STUDENT, 1);
    await minutes(t, 3 * 24 * 60);
    await passUntil(t, 5, () => expect(t.bot.services.db.prepare("SELECT state, outcome FROM f_submissions_bursts").all()).toEqual([{ state: "done", outcome: "ai-away" }]));
    expect(subs(t).forWeek(CLASS, WEEK)).toMatchObject([{ classifiedBy: "rule" }]);
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("files the work where the second look sees it when the first one failed", async () => {
    const { t, k12 } = await start();
    t.channel.addMedia("p1", "ảnh kết quả", "image/jpeg");
    t.ai.failWith(new Error("503"));
    await send(t, PG, STUDENT, 1);
    await firstLookFails(t);
    t.ai.recover().reply(isVision, sorted(["a1", [1], 0.9]));
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).forWeek(CLASS, WEEK)[0]).toMatchObject({ assignmentId: k12, classifiedBy: "ai" }));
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

  it("files each page of a burst under its own assignment, with the words around it, in one look", async () => {
    const { t, hien, workbook } = await start();
    const notebook = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "notebook", title: "Vở ghi buổi 12", dueAt: vnDate(2026, 12, 25, 23, 59) });
    t.ai.reply(isVision, sorted(["a2", [1, 2, 4]], ["a3", [3, 5]], ["none", [6]]));
    for (let i = 1; i <= 6; i++) t.channel.addMedia(`p${i}`, `trang ${i}`, "image/jpeg");
    await t.say(PG, PARENT, "Bài của con hôm nay ạ");
    await send(t, PG, STUDENT, 1, "Workbook với vở ghi ạ");
    // Several photos in one message, of both.
    await t.say(PG, STUDENT, "", { msgId: "m2", attachments: [2, 3, 4, 5, 6].map((n) => photo(n)) });
    await t.say(PG, STUDENT, "trang 3 với 5 là vở ghi ạ");
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).forWeek(CLASS, WEEK)).toHaveLength(3));
    await minutes(t, 3);
    expect(t.ai.calls.filter((c) => isVision(c.input))).toHaveLength(1);
    const input = t.ai.calls.find((c) => isVision(c.input))?.input;
    expect(input?.images).toHaveLength(6);
    for (const words of ["“Bài của con hôm nay ạ”", "ảnh / picture 1 “Workbook với vở ghi ạ”", "“trang 3 với 5 là vở ghi ạ”"]) expect(input?.system).toContain(words);
    expect(subs(t).forWeek(CLASS, WEEK).map((s) => [s.studentId, s.assignmentId, s.mediaIds])).toEqual([
      [hien, notebook, ["p3", "p5"]],
      [hien, workbook, ["p1", "p2", "p4"]],
      [hien, undefined, ["p6"]],
    ]);
    expect(t.channel.reactions).toHaveLength(1);
    const kept = t.bot.services.db.prepare("SELECT msg_id, submission_id FROM f_submissions_media").all();
    expect(kept).toHaveLength(4);
  });

  it("reads words sent after a photo with no caption of their own", async () => {
    const { t, hien, k12, workbook } = await start();
    subs(t).mark({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: workbook, by: GV });
    t.channel.addMedia("p1", "ảnh", "image/jpeg");
    t.ai.reply((i) => isVision(i) && (i.system ?? "").includes("“K12 đây ạ”"), sorted(["a1", [1]]));
    await send(t, PG, STUDENT, 1);
    await t.say(PG, STUDENT, "K12 đây ạ");
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: k12, classifiedBy: "ai" }));
  });

  it("records work sent as a link: placed by its words, else unplaced, and the teacher sees the address", async () => {
    const { t, workbook } = await start();
    const doc = "https://docs.google.com/document/d/made-up/edit";
    const drive = "https://drive.google.com/file/d/made-up/view";
    await t.say(PG, STUDENT, `Workbook của em ạ ${doc}`, { msgId: "m1" });
    await t.say(PG_AN, "ph-me-an", "", { msgId: "m2", attachments: [{ kind: "link", refId: "m2", url: drive, name: "bai.pdf" }] });
    // The class's own spreadsheet, and any link in the class group, is not work handed in.
    await t.say(PG, PARENT, "https://docs.google.com/spreadsheets/d/made-up/edit", { msgId: "m3" });
    await t.say(MG, PARENT, drive, { msgId: "m4" });
    await minutes(t, 3);
    expect(subs(t).forWeek(CLASS, WEEK).map((s) => [s.sourceMsgId, s.assignmentId])).toEqual([["m1", workbook], ["m2", undefined]]);
    const out = await t.bot.services.commands.run({ action: "homework.missing", args: { classId: CLASS }, requester: asGv, reason: "test" });
    expect(out.result?.data).toMatchObject({ unplaced: ["Lê An"], links: [{ name: "Phạm Minh Hiền", kind: "workbook", url: doc }, { name: "Lê An", url: drive }] });
    expect(out.result?.messageVi).toContain(`- Phạm Minh Hiền (Workbook): ${doc}`);
  });

  it("a scan shared by its app is work handed in, and the words behind it say what it is", async () => {
    const { t, books } = await withBooks();
    const scan = "https://link.camscanner.com/sl/made-up";
    t.ai.reply((i: AiInput) => i.system?.includes("the family's messages, in order:") === true, (i: AiInput) => {
      expect(i.system).toMatch(/camscanner\.com[^]*“Đây là vở ghi của em ạ”/u);
      return sorted([/(a\d+): notebook buổi 12/u.exec(i.system ?? "")?.[1] ?? "none", [1]]);
    });
    await t.say(PG, STUDENT, scan, { msgId: "m1", attachments: [{ kind: "link", refId: "m1", url: scan }] });
    await t.clock.leap(14_000);
    await t.say(PG, STUDENT, "Đây là vở ghi của em ạ", { msgId: "m2" });
    await minutes(t, 4);
    await vi.waitFor(() => expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: books.notebook }));
    const out = await t.bot.services.commands.run({ action: "homework.missing", args: { classId: CLASS, kind: "notebook" }, requester: asGv, reason: "test" });
    expect(out.result?.data).toMatchObject({ links: [{ name: "Phạm Minh Hiền", kind: "notebook", url: scan }] });
    expect(out.result?.messageVi).not.toMatch(/thiếu[^\n]*Phạm Minh Hiền/u);
  });

  it("opens what is behind a link: its pages say what it is, and it is no link for the teacher any more", async () => {
    const { t, workbook } = await start();
    const scan = "https://link.camscanner.com/sl/made-up";
    t.channel.addMedia("link:m1:1", "trang workbook", "image/jpeg");
    t.ai.reply(isVision, (i: AiInput) => {
      expect(i.images).toHaveLength(1);
      return sorted([/(a\d+): Workbook/u.exec(i.system ?? "")?.[1] ?? "none", [1]]);
    });
    await t.say(PG, STUDENT, scan, { msgId: "m1", attachments: [{ kind: "link", refId: "m1", url: scan }] });
    // A link alone in the class group is still nobody's homework.
    await t.say(MG, PARENT, scan, { msgId: "m2" });
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).forWeek(CLASS, WEEK)).toMatchObject([{ sourceMsgId: "m1", assignmentId: workbook, classifiedBy: "ai", mediaIds: ["link:m1:1"] }]));
    const out = await t.bot.services.commands.run({ action: "homework.missing", args: { classId: CLASS }, requester: asGv, reason: "test" });
    expect(out.result?.data).toMatchObject({ links: [] });
  });

  it("files work of last week that the student has more time for, on time", async () => {
    const { t, hien } = await start();
    const last = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: "2026-W51", kind: "notebook", title: "Vở ghi buổi 11", dueAt: vnDate(2026, 12, 19, 23, 59) });
    subs(t).extend(hien, last, vnDate(2026, 12, 23, 23, 59), GV);
    await send(t, PG, STUDENT, 1, "vở ghi ạ");
    expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: last, isoWeek: "2026-W51", late: false, closed: false });
    // Nobody else in the class has it.
    await send(t, PG_AN, "ph-me-an", 2, "vở ghi ạ");
    expect(subs(t).bySource("m2")?.assignmentId).toBeUndefined();
  });

  it("reads kinds from captions without accents", () => {
    expect(captionKind("bai TAK12 cua em")).toBe("k12");
    expect(captionKind("em gửi vở ghi ạ")).toBe("notebook");
    expect(captionKind("Shadowing tuần này")).toBe("shadowing");
    expect(captionKind("bài viết tuần này ạ")).toBe("summary");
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

describe("submissions: the lesson the work comes from", () => {
  /** The class's lessons, 20:00 to 21:45 on these weekdays, from the start of December on. */
  const lessonsOn = (t: TestBot, ...weekdays: (1 | 4 | 7)[]): SessionCalendar => {
    const db = t.bot.services.db;
    const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
    classes.setSlots(CLASS, weekdays.map((weekday) => ({ weekday, start: "20:00", durationMin: 105 })), "2026-12-01", "test");
    const calendar = new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} });
    calendar.generate(CLASS, "2026-12-01", 42);
    return calendar;
  };
  const homework = (t: TestBot, isoWeek: string, kind: "workbook" | "notebook" | "writing_fix", title: string, dueAt: Date): string =>
    new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek, kind, title, dueAt });
  const rules = (t: TestBot, studentId: string, [day, h, m]: [number, number, number], text = "") =>
    guess(t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx, { studentId, classId: CLASS }, text, [photo(1)], vnDate(2026, 12, day, h, m));
  /** Which homework a photo with these words is, sent at that time in December. */
  const takenFor = (...of: Parameters<typeof rules>): string | undefined => rules(...of).assignment?.title;
  const kindOf = (t: TestBot, msgId: string) => t.bot.services.db.prepare("SELECT kind, outcome FROM f_submissions_bursts WHERE first_msg_id = ?").get(msgId);

  it("what is sent before the week's lesson begins is of the lesson before, and stays so where the lesson is moved", async () => {
    const { t, hien } = await start();
    homework(t, "2026-W51", "workbook", "Workbook buổi 11 (14/12)", vnDate(2026, 12, 18, 23, 59));
    homework(t, "2026-W51", "notebook", "Vở ghi buổi 11", vnDate(2026, 12, 14, 23, 59));
    homework(t, WEEK, "notebook", "Vở ghi buổi 12", vnDate(2026, 12, 22, 23, 59));
    const calendar = lessonsOn(t, 1);
    expect(["workbook ạ", "vở ghi ạ"].map((text) => takenFor(t, hien, [21, 18, 56], text))).toEqual(["Workbook buổi 11 (14/12)", "Vở ghi buổi 11"]);
    expect(["workbook ạ", "vở ghi ạ"].map((text) => takenFor(t, hien, [21, 20, 10], text))).toEqual(["Workbook buổi 12 (21/12)", "Vở ghi buổi 12"]);
    calendar.cancel(`${CLASS}-2026-12-21-2000`, "cô bận", "test");
    calendar.says(CLASS, { date: "2026-12-23", lessons: [{ start: "20:00" }], texts: [], reason: "dời", by: "test" });
    expect([takenFor(t, hien, [22, 10, 0], "workbook ạ"), takenFor(t, hien, [23, 20, 10], "workbook ạ")]).toEqual(["Workbook buổi 11 (14/12)", "Workbook buổi 12 (21/12)"]);
  });

  it("tells the look what day it is, whose week each book is of, and what its lesson taught", async () => {
    const { t } = await start("auto", vnDate(2026, 12, 21, 22, 0));
    homework(t, "2026-W51", "notebook", "Vở ghi", vnDate(2026, 12, 14, 23, 59));
    homework(t, WEEK, "notebook", "Vở ghi", vnDate(2026, 12, 21, 23, 59));
    const calendar = lessonsOn(t, 1);
    const report = (day: string, content: string) => calendar.recordReport(`${CLASS}-${day}-2000`, { receivedAt: t.clock.now(), fields: { content }, ratings: [], absentees: [], unparsed: [] });
    expect([report("2026-12-14", "Unit 3 - Từ vựng về thời tiết"), report("2026-12-21", "Unit 4 - Đọc: Chợ nổi")]).toEqual([true, true]);
    t.channel.addMedia("p1", "vở ghi", "image/jpeg");
    t.ai.reply(isVision, (i: AiInput) => {
      expect(i.system).toMatch(/^Gửi ngày \/ sent on 21\/12\. /u);
      expect(i.system).toMatch(/Vở ghi \(notebook, TUẦN TRƯỚC \/ LAST WEEK'S, hạn \/ due 14\/12, của buổi \/ from the lesson of 14\/12 \(buổi 2\): “Unit 3 - Từ vựng về thời tiết”\)/u);
      expect(i.system).toMatch(/Vở ghi \(notebook, hạn \/ due 21\/12, của buổi \/ from the lesson of 21\/12 \(buổi 3\): “Unit 4 - Đọc: Chợ nổi”\)/u);
      return sorted([/(a\d+): Vở ghi \(notebook, hạn/u.exec(i.system ?? "")?.[1] ?? "none", [1]]);
    });
    await send(t, PG, STUDENT, 1);
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).bySource("m1")).toMatchObject({ isoWeek: WEEK, classifiedBy: "ai", late: false }));
  });

  it("with two lessons in the week nobody can say which one it is from: it is this week's", async () => {
    const { t, hien } = await start();
    homework(t, "2026-W51", "workbook", "Workbook buổi 11 (14/12)", vnDate(2026, 12, 18, 23, 59));
    lessonsOn(t, 1, 4);
    expect(takenFor(t, hien, [21, 18, 56], "workbook ạ")).toBe("Workbook buổi 12 (21/12)");
  });

  it("after a Sunday lesson, more from who has handed this week's in is next week's, also when its plan is written later", async () => {
    const { t, hien, workbook } = await start("auto", vnDate(2026, 12, 27, 21, 50));
    lessonsOn(t, 7);
    subs(t).mark({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: workbook, by: GV });
    await minutes(t, 1);
    await send(t, PG, STUDENT, 1, "workbook ạ");
    await send(t, PG_AN, "ph-me-an", 2, "workbook ạ");
    await minutes(t, 5);
    for (const id of ["m1", "m2"]) expect(subs(t).bySource(id)).toMatchObject({ assignmentId: workbook, late: true });
    const next = homework(t, "2026-W53", "workbook", "Workbook buổi 13", vnDate(2026, 12, 30, 23, 59));
    await minutes(t, 2);
    expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: next, isoWeek: "2026-W53", late: false });
    expect(subs(t).bySource("m2")).toMatchObject({ assignmentId: workbook, isoWeek: WEEK, late: true });
    expect([takenFor(t, hien, [27, 21, 0], "workbook ạ"), takenFor(t, hien, [27, 21, 55], "workbook ạ")]).toEqual(["Workbook buổi 12 (21/12)", "Workbook buổi 13"]);
  });

  it("a book of corrections sent the evening before the next one is due is that one, from who has handed this week's in", async () => {
    const { t, hien, an } = await start("auto", vnDate(2026, 12, 27, 21, 50));
    const mine = homework(t, WEEK, "writing_fix", "Vở chữa bài viết 19", vnDate(2026, 12, 21, 23, 59));
    const next = homework(t, "2026-W53", "writing_fix", "Vở chữa bài viết 20", vnDate(2026, 12, 28, 23, 59));
    const sent = (day: number) => takenFor(t, hien, [day, 21, 57], "vở chữa bài viết ạ");
    expect(sent(27)).toBe("Vở chữa bài viết 19");
    subs(t).record({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: mine, mediaIds: [], receivedAt: vnDate(2026, 12, 22, 20, 0), sourceMsgId: "tuesday", classifiedBy: "rule", confidence: 1 });
    expect([sent(26), sent(27)]).toEqual(["Vở chữa bài viết 19", "Vở chữa bài viết 20"]);
    // An's only page of that week came on Sunday evening too, and the teacher then says that it is in: her word is about that page.
    const file = (sourceMsgId: string, isoWeek: string, assignmentId: string) => subs(t).record({ studentId: an, classId: CLASS, isoWeek, assignmentId, mediaIds: [], receivedAt: vnDate(2026, 12, 27, 18, 2), sourceMsgId, classifiedBy: "rule", confidence: 1 });
    file("an", WEEK, mine);
    file("an-moved", "2026-W53", next);
    await minutes(t, 1);
    subs(t).mark({ studentId: an, classId: CLASS, isoWeek: WEEK, assignmentId: mine, by: GV });
    // Filed as late before the next week's plan was written: it moves there.
    subs(t).record({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: mine, mediaIds: [], receivedAt: vnDate(2026, 12, 27, 21, 40), sourceMsgId: "sunday", classifiedBy: "rule", confidence: 1 });
    await minutes(t, 2);
    expect(subs(t).bySource("sunday")).toMatchObject({ assignmentId: next, isoWeek: "2026-W53", late: false });
    expect(subs(t).bySource("tuesday")).toMatchObject({ assignmentId: mine, isoWeek: WEEK });
    for (const id of ["an", "an-moved"]) expect(subs(t).bySource(id)).toMatchObject({ assignmentId: mine, isoWeek: WEEK });
  });

  it("a Workbook sent in the night after a Sunday lesson is that week's although its plan names none, also where it was filed for the next one", async () => {
    const { t, hien, workbook } = await start("auto", vnDate(2026, 12, 28, 23, 0));
    lessonsOn(t, 7);
    const place = (...at: Parameters<typeof rules>[2]) => rules(t, hien, at, "workbook ạ").assignment;
    expect([place(20, 21, 57), place(21, 19, 0)]).toMatchObject([{ isoWeek: "2026-W51", title: "Workbook" }, { id: workbook, isoWeek: WEEK }]);
    const file = (sourceMsgId: string, receivedAt: Date) => subs(t).record({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: workbook, mediaIds: [], receivedAt, sourceMsgId, classifiedBy: "rule", confidence: 1 });
    file("night", vnDate(2026, 12, 20, 21, 57));
    file("tuesday", vnDate(2026, 12, 22, 19, 0));
    await minutes(t, 2);
    expect(subs(t).bySource("night")).toMatchObject({ isoWeek: "2026-W51" });
    expect(subs(t).bySource("night")?.assignmentId).toBeUndefined();
    expect(subs(t).bySource("tuesday")).toMatchObject({ isoWeek: WEEK, assignmentId: workbook });
  });

  it("a group is read back as far as the lesson before that week, and once more where he had stopped at its Monday", async () => {
    const { t, hien } = await start("auto", vnDate(2026, 12, 28, 10, 0));
    const o = { db: t.bot.services.db, clock: t.clock, emit: () => {} };
    // He came to the class on Friday: its lessons are on record from Sunday 27/12 on, and the notes due that Monday are of the lesson of the 20th.
    const classes = new ClassStore({ ...o, directory: t.bot.services.directory });
    classes.setSlots(CLASS, [{ weekday: 7, start: "20:00", durationMin: 105 }], "2026-12-27", "test");
    new SessionCalendar({ ...o, classes }).generate(CLASS, "2026-12-27", 14);
    const notes = homework(t, WEEK, "notebook", "Vở ghi buổi 11", vnDate(2026, 12, 21, 23, 59));
    o.db.prepare("INSERT INTO f_submissions_read_back (thread_id, iso_week, tries, at, done) VALUES (?, ?, 1, ?, 1)").run(PG, WEEK, "2026-12-25T17:00:00.000Z");
    for (const [n, h] of [[1, 19], [2, 22]] as const) t.channel.wrote({ threadId: PG, senderId: STUDENT, msgId: `m${n}`, at: vnDate(2026, 12, 20, h, 10), text: "vở ghi ạ", attachments: [photo(n)] });
    const pack = (t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx).pack;
    expect(sawWork(pack, CLASS, WEEK, hien, "notebook")).toBe(false);
    await minutes(t, 5);
    await vi.waitFor(() => expect(subs(t).bySource("m2")).toMatchObject({ studentId: hien, assignmentId: notes, isoWeek: WEEK }));
    expect(subs(t).bySource("m1")).toBeUndefined();
    // A book of corrections due that Monday may have come before the lesson.
    expect((["notebook", "writing_fix"] as const).map((k) => sawWork(pack, CLASS, WEEK, hien, k))).toEqual([true, false]);
    await minutes(t, 60);
    expect([t.channel.historyReads.length, textsTo(t, PG), t.channel.reactions]).toEqual([1, [], []]);
  });

  it("photos that fitted no homework are looked at once more when the week's homework has changed, with no like and no word", async () => {
    const { t, hien } = await start("auto", vnDate(2026, 12, 22, 10, 0));
    for (const n of [1, 2]) t.channel.addMedia(`p${n}`, `trang vở ${n}`, "image/jpeg");
    t.ai.reply(isVision, (i: AiInput) => sorted([/^(a\d+): Vở chép/mu.exec(i.system ?? "")?.[1] ?? "none", [1]]));
    await send(t, PG, STUDENT, 1);
    await minutes(t, 5);
    await vi.waitFor(() => expect(kindOf(t, "m1")).toEqual({ kind: null, outcome: "none" }));
    const before = t.channel.sent.length;
    await minutes(t, 60);
    expect(t.ai.calls).toHaveLength(1);
    const notes = homework(t, WEEK, "notebook", "Vở chép", vnDate(2026, 12, 22, 23, 59));
    await minutes(t, 2);
    await vi.waitFor(() => expect(kindOf(t, "m1")).toEqual({ kind: "notebook", outcome: "ai" }));
    expect(subs(t).bySource("m1")).toMatchObject({ studentId: hien, assignmentId: notes });
    await minutes(t, 10);
    expect([t.ai.calls.length, t.channel.sent.length]).toEqual([2, before]);
  });

  it("that second look waits for an AI that is away", async () => {
    const { t } = await start("auto", vnDate(2026, 12, 22, 10, 0));
    t.channel.addMedia("p1", "trang vở 1", "image/jpeg");
    t.ai.reply(isVision, (i: AiInput) => sorted([/^(a\d+): Vở chép/mu.exec(i.system ?? "")?.[1] ?? "none", [1]]));
    await send(t, PG, STUDENT, 1);
    await minutes(t, 5);
    await vi.waitFor(() => expect(kindOf(t, "m1")).toEqual({ kind: null, outcome: "none" }));
    await minutes(t, 1);
    t.ai.failWith(away);
    homework(t, WEEK, "notebook", "Vở chép", vnDate(2026, 12, 22, 23, 59));
    await minutes(t, 2);
    await vi.waitFor(() => expect(kindOf(t, "m1")).toEqual({ kind: null, outcome: "ai-away" }));
    t.ai.recover();
    await vi.waitFor(async () => {
      await minutes(t, 1);
      expect(kindOf(t, "m1")).toEqual({ kind: "notebook", outcome: "ai" });
    }, 10_000);
  });

  it("a Workbook page in a week whose plan names none is a Workbook all the same: last week's until the lesson, then this week's", async () => {
    const { t, hien } = await start("auto", vnDate(2026, 12, 29, 10, 0));
    lessonsOn(t, 1);
    homework(t, "2026-W53", "notebook", "Vở ghi buổi 13", vnDate(2026, 12, 28, 23, 59));
    expect([takenFor(t, hien, [28, 18, 0], "workbook ạ"), takenFor(t, hien, [28, 20, 10], "workbook ạ")]).toEqual(["Workbook buổi 12 (21/12)", "Workbook"]);
    // One page homework can be meant each time, last week's Workbook and this week's notes, and still a photo without words is looked at.
    expect([rules(t, hien, [28, 18, 0]), rules(t, hien, [29, 10, 0])].map((g) => [g.assignment?.title, g.confidence < 0.7])).toEqual([["Workbook buổi 12 (21/12)", true], ["Vở ghi buổi 13", true]]);
    t.channel.addMedia("p1", "trang", "image/jpeg");
    t.ai.reply(isVision, (i: AiInput) => sorted([/^(a\d+): Workbook \(workbook, kế hoạch không ghi hạn/mu.exec(i.system ?? "")?.[1] ?? "none", [1]]));
    await send(t, PG, STUDENT, 1);
    await send(t, PG_AN, "ph-me-an", 2, "workbook ạ");
    await minutes(t, 5);
    await vi.waitFor(() => expect(kindOf(t, "m1")).toEqual({ kind: "workbook", outcome: "ai" }));
    expect(kindOf(t, "m2")).toEqual({ kind: "workbook", outcome: "rule" });
    expect(t.ai.calls).toHaveLength(1);
    for (const id of ["m1", "m2"]) {
      expect(subs(t).bySource(id)).toMatchObject({ isoWeek: "2026-W53", late: false });
      expect(subs(t).bySource(id)?.assignmentId).toBeUndefined();
    }
  });
});

describe("submissions: the three books", () => {
  it("a piece of writing by hand is the corrections book where the class keeps one, for writing is done on the website", async () => {
    const { t } = await start();
    const week = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    const add = (kind: "summary" | "writing_fix", title: string): string => week.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title, dueAt: vnDate(2026, 12, 25, 23, 59) });
    const writing = add("summary", "Bài viết");
    // The page goes to what the list says is made by hand, else to the writing.
    t.ai.reply(isVision, (i: AiInput) => sorted([/^(a\d+): .* by hand/mu.exec(i.system ?? "")?.[1] ?? /^(a\d+): Bài viết/mu.exec(i.system ?? "")?.[1] ?? "none", [1]]));
    t.channel.addMedia("p1", "bài viết chép tay", "image/jpeg");
    await send(t, PG, STUDENT, 1);
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: writing, classifiedBy: "ai" }));
    await minutes(t, 1);
    const corrections = add("writing_fix", "Vở chữa bài viết");
    t.channel.addMedia("p2", "bài viết chép tay", "image/jpeg");
    await send(t, PG, STUDENT, 2);
    // The first page was the writing only as long as the plan named no book for it: it is sorted once more, once, and nobody is told.
    for (const id of ["m1", "m2"]) await passUntil(t, 3, () => expect(subs(t).bySource(id)).toMatchObject({ assignmentId: corrections, classifiedBy: "ai" }));
    const before = looks(t).length;
    await minutes(t, 10);
    expect([looks(t).length, textsTo(t, PG)]).toEqual([before, []]);
  });

  it("a second look never takes a page's place away: the words of that day are gone, and without them he sees no homework in it", async () => {
    const { t } = await start();
    const week = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    const add = (kind: "summary" | "writing_fix", title: string): string => week.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title, dueAt: vnDate(2026, 12, 25, 23, 59) });
    const writing = add("summary", "Bài viết");
    t.ai.reply(isVision, (i: AiInput) => sorted([i.system?.includes("“bài của con ạ”") === true ? (/^(a\d+): Bài viết/mu.exec(i.system)?.[1] ?? "none") : "none", [1]]));
    t.channel.addMedia("p1", "trang giấy", "image/jpeg");
    await send(t, PG, STUDENT, 1, "bài của con ạ");
    await passUntil(t, 3, () => expect(subs(t).bySource("m1")?.assignmentId).toBe(writing));
    await t.clock.leap(3_600_000);
    // Something else said in between: what was said an hour ago is forgotten.
    await t.say(PG, STUDENT, "em chào thầy ạ");
    add("writing_fix", "Vở chữa bài viết");
    await passUntil(t, 3, () => expect(looks(t)).toHaveLength(2));
    await minutes(t, 2);
    expect(looks(t)[1]?.input.system).not.toContain("bài của con ạ");
    expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: writing, isoWeek: WEEK });
    expect(t.bot.services.db.prepare("SELECT kind, outcome FROM f_submissions_bursts WHERE first_msg_id = 'm1'").get()).toEqual({ kind: "summary", outcome: "ai" });
  });

  it("what a person filed stays there when another kind of writing by hand comes into the week", async () => {
    const { t } = await start();
    const week = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    const add = (kind: "summary" | "writing_fix", title: string): string => week.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title, dueAt: vnDate(2026, 12, 25, 23, 59) });
    const writing = add("summary", "Bài viết");
    t.ai.reply(isVision, (i: AiInput) => sorted([/^(a\d+): Bài viết/mu.exec(i.system ?? "")?.[1] ?? "none", [1]]));
    t.channel.addMedia("p1", "bài viết chép tay", "image/jpeg");
    await send(t, PG, STUDENT, 1);
    await minutes(t, 3);
    await vi.waitFor(() => expect(subs(t).bySource("m1")?.assignmentId).toBe(writing));
    subs(t).reclassify(subs(t).bySource("m1")?.id ?? "", { assignmentId: writing, isoWeek: WEEK, classifiedBy: "person", confidence: 1 });
    await minutes(t, 1);
    add("writing_fix", "Vở chữa bài viết");
    await minutes(t, 5);
    expect([t.ai.calls.length, subs(t).bySource("m1")?.assignmentId]).toEqual([1, writing]);
  });

  it("words in reply to a photo of theirs say which book it is, a day later too", async () => {
    const { t, books } = await withBooks();
    const label = (i: AiInput, title: string): string => new RegExp(`^(a\\d+): ${title}`, "mu").exec(i.system ?? "")?.[1] ?? "none";
    t.ai.reply(isVision, (i: AiInput) => sorted([label(i, /“trang này là vở chữa bài viết ạ” \(trả lời vào ảnh 1 /u.test(i.system ?? "") ? "writing_fix" : "notebook"), [1]]));
    t.channel.addMedia("p1", "trang vở", "image/jpeg");
    await send(t, PG, STUDENT, 1);
    await minutes(t, 3);
    // Filed by the look, not only by the rules before it: the clock would leap over the look otherwise.
    await vi.waitFor(() => expect(subs(t).bySource("m1")).toMatchObject({ assignmentId: books.notebook, classifiedBy: "ai" }));
    await t.clock.leap(20 * 3_600_000);
    // Words that answer another message say nothing about it.
    await t.say(PG, STUDENT, "dạ em cảm ơn thầy", { msgId: "r0", quote: { msgId: "another", senderId: GV } });
    await minutes(t, 3);
    expect(looks(t)).toHaveLength(1);
    await t.say(PG, STUDENT, "trang này là vở chữa bài viết ạ", { msgId: "r1", quote: { msgId: "m1", senderId: STUDENT } });
    await passUntil(t, 3, () => expect(subs(t).bySource("m1")?.assignmentId).toBe(books.writing_fix));
    await minutes(t, 10);
    expect(looks(t)).toHaveLength(2);
  });

  it("asks the child which book it is, in private, and files it by the answer", async () => {
    const { t, books } = await withBooks();
    answering(t);
    t.channel.addMedia("p1", "trang vở", "image/jpeg");
    t.ai.reply(isVision, sorted(["which-book", [1], 0.9, true]));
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
    answering(t);
    t.channel.addMedia("p1", "trang vở", "image/jpeg");
    t.channel.addMedia("p2", "trang vở", "image/jpeg");
    t.ai.reply(isVision, sorted(["a3", [1], 0.95, true]));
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

  it("is noted for TAK12, and never counts as handed in", async () => {
    const { t, hien } = await start();
    answering(t);
    t.ai.reply(hears(/lam xong tak12/), calls("homework.claim", { kinds: ["k12"], text: "Em làm xong TAK12 rồi ạ" }));
    await t.say(PG, STUDENT, "Em làm xong TAK12 rồi ạ");
    // Like every untagged word of a family, it is answered after the minutes left to the teacher.
    await minutes(t, 6);
    await t.flush();
    expect(claims(t)).toEqual([[hien, "k12", "2026-12-24"]]);
    expect(subs(t).forWeek(CLASS, WEEK)).toEqual([]);
    expect(textsTo(t, PG)).toEqual(["Thế là tốt rồi, thầy ghi nhận em đã xong TAK12 nhé."]);
  });

  it("is noted for work on paper too where he answers no family: only a like, and it still never counts as handed in", async () => {
    const { t, hien } = await start();
    t.ai.reply(hears(/nop workbook roi/), calls("homework.claim", { kinds: ["workbook"], text: "con nộp workbook rồi ạ" }));
    await t.say(PG, PARENT, "con nộp workbook rồi ạ");
    await minutes(t, 6);
    await t.flush();
    expect(claims(t)).toEqual([[hien, "workbook", "2026-12-25"]]);
    expect(subs(t).forWeek(CLASS, WEEK)).toEqual([]);
    expect([textsTo(t, PG), t.channel.reactions.length]).toEqual([[], 1]);
  });

  it("does not settle paper work where he answers: he says which photo he has not seen", async () => {
    const { t } = await start();
    answering(t);
    t.ai.reply(hears(/nop workbook roi/), calls("homework.claim", { kinds: ["workbook"], text: "con nộp workbook rồi ạ" }));
    await t.say(PG, PARENT, "con nộp workbook rồi ạ");
    // Like every untagged word of a family, it is answered after the minutes left to the teacher.
    await minutes(t, 6);
    await t.flush();
    expect(claims(t)).toEqual([]);
    expect(textsTo(t, PG)).toEqual(["Thầy chưa thấy ảnh Workbook, gia đình nhắc con chụp gửi vào nhóm này giúp thầy nhé ạ."]);
  });

  it("believes a photo that just came, and waits for one still on its way: neither is said to be missing", async () => {
    const { t } = await start();
    t.ai.reply(hears(/nop vo ghi/), calls("homework.claim", { kinds: ["notebook"], text: "Em nộp vở ghi ạ" }));
    await t.say(PG, STUDENT, "Em nộp vở ghi ạ", { msgId: "before" });
    await t.run(40_000);
    await send(t, PG, STUDENT, 1, "");
    await t.run(20_000);
    await t.say(PG, STUDENT, "Em nộp vở ghi rồi ạ", { msgId: "after" });
    await minutes(t, 12);
    await t.flush();
    expect(textsTo(t, PG).join(" ")).not.toContain("chưa thấy");
  });

  /** Tuesday after: of last week's Workbook the teacher named two who handed it in, so the table has the third in red. */
  const afterTheTable = async (): Promise<World> => {
    const w = await start();
    await w.t.clock.leap(7 * 86_400_000);
    for (const student of ["An", "Hà"]) await w.t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student, kind: "workbook", week: "last" }, requester: asGv, reason: "test" });
    return w;
  };
  const heard = (t: TestBot): string[] => textsTo(t, GV).filter((x) => x.includes("đang ghi bạn ấy"));

  it("the week's table sent back by a family goes to the class's teachers with what it has in red, once a day, and is no homework", async () => {
    const { t } = await afterTheTable();
    let names = ["Phạm Minh Hiền", "Lê An", "Trần Hà"];
    t.ai.reply((i: AiInput) => i.system?.startsWith("Lớp / class: ") === true, () => ({ isResults: true, names }));
    t.ai.reply(isVision, sorted(["stats", [1]]));
    for (const n of [1, 2]) {
      t.channel.addMedia(`p${n}`, "bảng thống kê", "image/jpeg");
      await send(t, PG, PARENT, n, n === 1 ? "Con nộp rồi mà thầy ơi" : "");
      if (n === 1) await t.say(PG, PARENT, "thầy xem lại giúp con ạ");
      await minutes(t, 5);
      await vi.waitFor(() => expect([looks(t).length, subs(t).bySource(`m${n}`)]).toEqual([n, undefined]));
      await minutes(t, 1);
      await t.flush();
    }
    expect(heard(t)).toEqual(["Thầy cô ơi, nhà Phạm Minh Hiền (lớp B2.2) gửi lại ảnh bảng thống kê lúc 10:00 29/12:\n“Con nộp rồi mà thầy ơi\nthầy xem lại giúp con ạ”\nBảng tuần 21/12 - 27/12 đang ghi bạn ấy “Chưa nộp”: Workbook. Thầy cô xem giúp em nhé; bạn ấy nộp rồi thì nhắn em một câu là em sửa bảng."]);
    // A list without the class's names is no such table: it is kept, for a person to see.
    names = ["Phạm Minh Hiền"];
    t.channel.addMedia("p3", "danh sách khác", "image/jpeg");
    await t.clock.leap(86_400_000);
    await send(t, PG, PARENT, 3);
    await minutes(t, 5);
    await vi.waitFor(() => expect(looks(t)).toHaveLength(3));
    await minutes(t, 1);
    await t.flush();
    expect([subs(t).bySource("m3")?.assignmentId, subs(t).bySource("m3") !== undefined, heard(t).length, textsTo(t, PG)]).toEqual([undefined, true, 1, []]);
  });

  it("said of the table, or of work that is not asked for this week and in red in last week's, it goes to the teachers too; else it is of this week", async () => {
    const { t, hien } = await afterTheTable();
    // The Workbook itself is asked for this week; the book of corrections is not.
    const thisWeek = (kind: "workbook" | "workbook_fix", title: string) => new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: "2026-W53", kind, title, dueAt: vnDate(2026, 12, 30, 23, 59) });
    thisWeek("workbook", "Workbook buổi 13");
    t.ai.reply(hears(/nop vo chua workbook roi/), calls("homework.claim", { kinds: ["workbook_fix"], text: "con nộp vở chữa workbook rồi mà" }));
    await t.say(PG, PARENT, "con nộp vở chữa workbook rồi mà");
    await minutes(t, 6);
    await t.flush();
    expect(heard(t)).toEqual([expect.stringMatching(/^Thầy cô ơi, nhà Phạm Minh Hiền \(lớp B2\.2\) nhắn lúc 1\d:\d\d 29\/12:\n“con nộp vở chữa workbook rồi mà”\nBảng tuần 21\/12 - 27\/12 đang ghi bạn ấy “Chưa nộp”: Workbook\./u)]);
    expect([textsTo(t, PG), t.channel.reactions.length]).toEqual([[], 1]);
    const claimed = () => new ClaimStore({ db: t.bot.services.db, clock: t.clock }).forWeek(CLASS, "2026-W53").map((c) => [c.studentId, c.kind]);
    expect(claimed()).toEqual([]);
    await t.clock.leap(86_400_000);
    thisWeek("workbook_fix", "Vở chữa Workbook");
    await t.say(PG, PARENT, "con nộp vở chữa workbook rồi mà");
    await minutes(t, 6);
    await t.flush();
    expect([claimed(), heard(t).length]).toEqual([[[hien, "workbook_fix"]], 1]);
    t.ai.reply(hears(/sao bang ghi con thieu/), calls("homework.claim", { table: true, text: "sao bảng ghi con thiếu workbook ạ" }));
    await t.say(PG, PARENT, "sao bảng ghi con thiếu workbook ạ");
    await minutes(t, 6);
    await t.flush();
    expect([claimed().length, heard(t).length, heard(t)[1]]).toEqual([1, 2, expect.stringContaining("“sao bảng ghi con thiếu workbook ạ”")]);
    expect(textsTo(t, PG)).toEqual([]);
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

  it("counts missing work as every other answer does, and names who is late, has more time, or says it is done", async () => {
    const { t, hien, an, ha, k12, workbook } = await start();
    const { db } = t.bot.services;
    const later = vnDate(2026, 12, 29, 23, 59);
    subs(t).extend(ha, workbook, later, GV);
    // An's TAK12 result is in, Hiền says hers is done; An's Workbook comes on Sunday morning.
    new ScoreStore({ db, clock: t.clock, emit: () => {} }).record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "k12", assignmentId: k12, correct: 18, assigned: 20, source: "import" });
    new ClaimStore({ db, clock: t.clock }).add({ studentId: hien, classId: CLASS, isoWeek: WEEK, kind: "k12", day: "2026-12-24", sourceMsgId: "c1" });
    subs(t).record({ studentId: an, classId: CLASS, isoWeek: WEEK, assignmentId: workbook, mediaIds: [], receivedAt: vnDate(2026, 12, 27, 9, 0), sourceMsgId: "late", classifiedBy: "rule", confidence: 1 });
    await t.run(vnDate(2026, 12, 27, 10, 0).getTime() - t.clock.now().getTime());
    const out = await t.bot.services.commands.run({ action: "homework.missing", args: { classId: CLASS }, requester: asGv, reason: "test" });
    expect(out.result?.data).toMatchObject({
      work: [
        { kind: "k12", missing: ["Trần Hà"], late: [], extended: [], claimed: ["Phạm Minh Hiền"] },
        { kind: "workbook", missing: ["Phạm Minh Hiền"], late: ["Lê An"], extended: [{ name: "Trần Hà", until: "29/12" }], claimed: [] },
      ],
    });
    expect(out.result?.messageVi).toContain("thiếu 1/3: Phạm Minh Hiền; được gia hạn: Trần Hà (đến 29/12); nộp muộn: Lê An");
  }, 120_000);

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

  it("one word is for all it names, of the week the chat is about; of a week that is over it counts for work its plan did not name", async () => {
    const { t, hien, an, ha } = await start("auto", vnDate(2026, 12, 28, 23, 10));
    const { db } = t.bot.services;
    const mark = async (args: Record<string, unknown>, words = "xong rồi em"): Promise<string> =>
      (await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, ...args }, requester: asGv, words, reason: "test" })).messageVi ?? "";
    const weeks = new WeekStore({ db, clock: t.clock, emit: () => {} });
    const notes = ["2026-W52", "2026-W53"].map((isoWeek, i) => weeks.addAssignment({ classId: CLASS, isoWeek, kind: "notebook", title: "Vở ghi", dueAt: vnDate(2026, 12, 21 + 7 * i, 23, 59) })) as [string, string];
    const have = (id: string): string[] => subs(t).forWeek(CLASS, "2026-W53").concat(subs(t).forWeek(CLASS, WEEK)).filter((s) => s.assignmentId === id).map((s) => s.studentId).sort();

    // Nobody names a week, and this week's is due today: it is last week's, for all three.
    expect(await mark({ student: "Hiền, An và Hà", kind: "notebook" })).toContain("Phạm Minh Hiền, Lê An, Trần Hà đã nộp Vở ghi (Vở ghi) (tuần 21/12–27/12)");
    expect(have(notes[0])).toEqual([hien, an, ha].sort());
    // This week has the same work: he hears which one it went to, and a day of the other one takes it there.
    const taken = (await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student: "An", kind: "notebook", week: "this" }, requester: asGv, words: "xong rồi em", reason: "test" })).result?.data;
    expect(taken).toMatchObject({ nothingChanged: true, weekTaken: expect.stringContaining("week “28/12”") as string });
    expect(await mark({ student: "An", kind: "notebook", week: "28/12" })).toMatch(/\(tuần 28\/12–03\/01\).*Lời ghi lúc nãy ở tuần 21\/12–27\/12 .*gỡ rồi/su);
    expect([have(notes[0]), have(notes[1])]).toEqual([[hien, ha].sort(), [an]]);
    // Back again by words that name the week; those leave the other one alone.
    expect(await mark({ student: "An", kind: "notebook" }, "vở ghi tuần trước An nộp rồi")).not.toContain("gỡ rồi");
    expect(have(notes[1])).toEqual([an]);
    expect(await mark({ student: "An", kind: "notebook", week: "28/12", notYet: true })).toContain("Đã gỡ: Lê An chưa nộp");
    // They are talking about this week now; then somebody names the other one.
    t.bot.services.outbox.enqueue({ threadId: GV, threadKind: "user", text: "Đây là bài tập tuần 28/12 - 3/1 ạ." }, { priority: 1, idempotencyKey: "w", feature: "core-admin", correlationId: "w", cleared: "core-admin", reader: { audience: "staff" } });
    await t.flush();
    expect(await mark({ student: "An, Bình", kind: "notebook" })).toMatch(/Lê An đã nộp .*\(tuần 28\/12–03\/01\).*“Bình”/su);
    expect(await mark({ student: "An", kind: "notebook", notYet: true })).toContain("Đã gỡ: Lê An chưa nộp");
    expect(have(notes[1])).toEqual([]);
    expect(await mark({ student: "An", kind: "notebook", notYet: true }, "vở ghi tuần này An chưa nộp nhé")).toContain("không có gì để gỡ");
    // Without a week it is taken back where it stands: last week's.
    expect(await mark({ student: "Trần Hà", kind: "notebook", notYet: true })).toContain("Đã gỡ: Trần Hà chưa nộp Vở ghi (Vở ghi) (tuần 21/12–27/12)");
    // A list that ends in a whole name is still a list.
    expect(await mark({ student: "An, Hiền, Trần Hà", kind: "notebook" }, "vở ghi tuần trước An, Hiền, Trần Hà nộp rồi")).toContain("Lê An, Phạm Minh Hiền, Trần Hà đã nộp");
    expect(have(notes[0])).toEqual([hien, an, ha].sort());

    // "Bài chép chữa": the class's own statistics have one such book. This week it would be homework for everybody; of last week a word is enough.
    db.prepare("INSERT INTO p_linglot_sheet_cells (sheet_id, tab, a1, class_id, value, written_at) VALUES ('s', 'tab', 'C2', ?, 'Chép lại bài chữa viết', ?)").run(CLASS, t.clock.now().toISOString());
    expect(await mark({ student: "An, Hà", kind: "workbook_fix" }, "tuần này An, Hà chép chữa xong rồi")).toContain("chưa thấy giao bài vở chữa bài viết");
    // Right behind his table of last week it is of last week, without being said.
    t.bot.services.outbox.enqueue({ threadId: GV, threadKind: "user", text: "Thống kê bài tập tuần 21/12 - 27/12 đây ạ." }, { priority: 1, idempotencyKey: "w2", feature: "core-admin", correlationId: "w2", cleared: "core-admin", reader: { audience: "staff" } });
    await t.flush();
    await t.clock.leap(60_000);
    expect(await mark({ student: "An, Hà", kind: "workbook_fix" }, "An, Hà chép chữa xong rồi")).toContain("Lê An, Trần Hà đã nộp vở chữa bài viết (Vở chữa bài viết) (tuần 21/12–27/12)");
    const book = weeks.assignments(CLASS, WEEK).find((a) => a.kind === "writing_fix")?.id ?? "";
    expect(have(book)).toEqual([an, ha].sort());
    // The plan is read again: what a colleague said stays.
    weeks.replaceAssignments(CLASS, WEEK, [{ kind: "notebook", title: "Vở ghi", dueAt: vnDate(2026, 12, 21, 23, 59) }], "test");
    expect(weeks.assignments(CLASS, WEEK).map((a) => a.kind).sort()).toEqual(["notebook", "writing_fix"]);
    expect(have(book)).toEqual([an, ha].sort());
  });

  it("a word taken back leaves a photo of the same work, and he says so", async () => {
    const { t, hien, an } = await start();
    await send(t, PG, STUDENT, 1, "workbook ạ");
    const mark = async (more: object = {}) => (await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student: "Hiền, An", kind: "workbook", ...more }, requester: asGv, words: "nhầm rồi em", reason: "test" })).messageVi ?? "";
    await mark();
    expect(subs(t).forWeek(CLASS, WEEK).map((s) => s.studentId).sort()).toEqual([hien, hien, an].sort());
    expect(await mark({ notYet: true })).toMatch(/^Đã gỡ: Lê An chưa nộp Workbook .*Phạm Minh Hiền có gửi ảnh bài này nên vẫn là đã nộp\./u);
    expect(subs(t).forWeek(CLASS, WEEK).map((s) => s.studentId)).toEqual([hien]);
  });

  it("work that is down as handed in already: he says that nothing changed, and which one is still in red", async () => {
    const { t, hien } = await start("auto", vnDate(2026, 12, 28, 21, 0));
    const weeks = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    for (const [kind, title] of [["summary", "Bài viết"], ["writing_fix", "Vở chữa bài viết"]] as const) weeks.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title, dueAt: vnDate(2026, 12, 25, 23, 59) });
    const mark = async (student: string, kind: string) => (await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student, kind }, requester: asGv, words: "tuần 21/12 - 27/12 bạn nộp rồi mà", reason: "test" })).result;
    const writing = weeks.assignments(CLASS, WEEK).find((a) => a.kind === "summary")?.id ?? "";
    subs(t).record({ studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: writing, mediaIds: ["p1"], receivedAt: vnDate(2026, 12, 23, 20, 0), sourceMsgId: "m1", classifiedBy: "ai", confidence: 0.9 });
    await mark("An, Hà", "writing_fix");
    const same = await mark("Hiền", "summary");
    expect(same?.messageVi).toContain("đã ghi là đã nộp từ trước rồi ạ, lần này không có gì đổi. Phạm Minh Hiền còn “Chưa nộp”: vở chữa bài viết.");
    expect(same?.data).toMatchObject({ ok: true, nothingChanged: true, stillRed: [{ student: "Phạm Minh Hiền", kinds: ["writing_fix"] }] });
    // Said of the other book, it is no word about this one: nothing is kept beside the photo.
    expect(subs(t).forWeek(CLASS, WEEK).filter((s) => s.assignmentId === writing).map((s) => s.sourceMsgId)).toEqual(["m1"]);
    // The one in red it is: that changes something, and there is no table in this chat to put right.
    const red = await mark("Hiền", "writing_fix");
    expect([red?.messageVi, red?.data]).toEqual([expect.stringContaining("Đã ghi: Phạm Minh Hiền đã nộp vở chữa bài viết"), undefined]);
  });

  it("a table of that week he sent into this chat in the last two hours is old then: the new one is sent without being asked for", async () => {
    const { t } = await start("auto", vnDate(2026, 12, 28, 21, 0));
    const mark = async (student: string, threadId = GV, notYet = false) => (await t.bot.services.commands.run({ action: "submission.mark", args: { classId: CLASS, student, kind: "workbook", ...(notYet ? { notYet } : {}) }, requester: { ...asGv, threadId }, words: "tuần 21/12 - 27/12 bạn nộp rồi", reason: "test" })).result?.data;
    const picture = join(t.dir, "xem-B2.2-2026-W52.png");
    writeFileSync(picture, "bảng");
    const show = async (key: string): Promise<void> => {
      t.bot.services.outbox.enqueue({ threadId: GV, threadKind: "user", text: "Bảng đây ạ.", images: [picture] }, { priority: 1, idempotencyKey: key, feature: "core-admin", correlationId: key, cleared: "core-admin", reader: { audience: "staff" } });
      await t.flush();
    };
    const anew = { ok: true, next: expect.stringContaining("gọi stats.file (classId B2.2, week “tuần 21/12–27/12”) đúng một lần") as string };
    await show("table");
    expect(await mark("Hà", "another-chat")).toBeUndefined();
    expect(await mark("An")).toMatchObject(anew);
    // Sent anew, and more corrections come: not a table after each.
    await show("table again");
    await mark("An", GV, true);
    expect(await mark("An")).toBeUndefined();
    await t.clock.leap(20 * 60_000);
    await mark("An", GV, true);
    expect(await mark("An")).toMatchObject(anew);
    await t.clock.leap(3 * 3_600_000);
    expect(await mark("Hiền")).toBeUndefined();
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
