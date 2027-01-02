import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { ChannelSendError, lintAdditive, lintFeatureTables, vnDate } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, ScoreStore, StudentStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import type { Ctx } from "../../src/common.js";
import { HomeworkSite } from "../../src/domain/homework-site.js";
import { missingFor } from "../../src/domain/submissions.js";
import { classRecord, siteLine, studentRecord } from "../../src/records.js";
import { loadTable } from "../../src/stats.js";
import { homeworkSiteMigrations } from "./migrations.js";

/** The Workbook of a class on the homework site: the site says what was given and who handed in, and everything of his follows it. */

const CLASS = "B2.2";
const WEEK = "2026-W52";
const GROUP = { an: "g-an", binh: "g-binh" } as const;

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Student = { outside: string | null; name: string; first: number | null; last?: number; state?: "new" | "doing" | "handed"; done?: number; minutes?: number };
type Given = { homework: string; room: string; title: string; due: string; questions?: number; students: Student[] };

async function start(o: { key?: boolean; nameSite?: boolean; /** What families write is kept. */ familyText?: boolean; /** With what a class's record is made of. */ records?: boolean; /** With the tools he reads with. */ tools?: boolean } = {}) {
  const site = { given: [] as Given[], tests: [] as Given[], links: undefined as { shared: boolean; students: { outside: string | null; name: string; link: string }[] } | undefined, down: false, /** Only the tests are not to be had. */ noTests: false, asked: 0, auth: "", /** What was asked about how somebody does there. */ about: [] as string[], progress: undefined as unknown, apart: undefined as unknown };
  const fetchImpl = ((url: string, init?: RequestInit) => {
    if (String(url).startsWith("https://study.linglot.vn/api/internal/tests?")) return Promise.resolve(site.down || site.noTests ? new Response("no", { status: 500 }) : Response.json(site.tests));
    if (String(url) === "https://study.linglot.vn/api/internal/links?room=B2.2") return Promise.resolve(site.down ? new Response("no", { status: 503 }) : site.links ? Response.json(site.links) : new Response("no", { status: 404 }));
    const about = /^https:\/\/study\.linglot\.vn\/api\/internal\/(progress|student)\?(.*)$/u.exec(String(url));
    if (about) {
      site.about.push(`${about[1] ?? ""} ${about[2] ?? ""}`);
      const said = about[1] === "progress" ? site.progress : site.apart;
      return Promise.resolve(site.down ? new Response("no", { status: 503 }) : said === undefined ? new Response("no", { status: 404 }) : Response.json(said));
    }
    if (!String(url).startsWith("https://study.linglot.vn/api/internal/week?")) return Promise.resolve(new Response(null, { headers: { date: tb?.clock.now().toUTCString() ?? "" } }));
    site.asked++;
    site.auth = new Headers(init?.headers).get("authorization") ?? "";
    return Promise.resolve(site.down ? new Response("no", { status: 503 }) : Response.json(site.given));
  }) as unknown as typeof fetch;
  tb = await createTestBot({
    pack: createLinglotPack(), start: vnDate(2026, 12, 24, 9, 0), enabled: ["homework-site", "nudges", "control-room", "submissions", ...(o.records === true ? ["late-students", "family-qa", "weekly-stats"] : []), ...(o.tools === true ? ["class-insight", "late-students", "family-qa"] : [])], modes: { nudges: "auto", submissions: "auto" },
    heartbeatMs: 3_600_000, fetchImpl, /* not from the disk: the test's clock does not wait for one */ ...(o.key === false ? {} : { readSecret: (name: string) => Promise.resolve(name === "HOMEWORK_SITE_KEY" ? "a-key-made-for-this-test" : undefined) }), settings: { ...(o.nameSite === true ? { "nudges.nameSite": true } : {}), ...(o.familyText === true ? { "archive.familyText": true } : {}) },
  });
  const t = tb;
  const s = { db: t.bot.services.db, clock: t.clock, emit: (): void => {} };
  const d = t.bot.services.directory;
  new ClassStore({ ...s, directory: d }).upsert(CLASS, { gvId: "gv", startDate: "2026-09-07" }, "test");
  const [an, binh, minh] = new StudentStore(s.db, { now: () => vnDate(2026, 9, 7) }).addMany(CLASS, ["Lê An", "Trần Bình", "Đỗ Đức Minh"].map((name, i) => ({ name, row: i + 1 }))).map((x) => x.id) as [string, string, string];
  for (const [k, id] of [["an", an], ["binh", binh]] as const) {
    d.upsertGroup({ zaloId: GROUP[k], name: GROUP[k], memberCount: 4 });
    d.classifyGroup(GROUP[k], { kind: "private", classId: CLASS, subjectId: id, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  }
  t.familiesOn();
  const weeks = new WeekStore(s);
  // A week that is planned ahead has its paper Workbook too.
  const plan = (iso: string, day: number) => weeks.replaceAssignments(CLASS, iso, [{ kind: "notebook", title: "Vở ghi", dueAt: vnDate(2026, 12, day - 1, 23, 59) }, { kind: "workbook", title: "Workbook 21", dueAt: vnDate(2026, 12, day, 23, 59) }], "test");
  plan("2026-W51", 17);
  plan(WEEK, 24);
  plan("2026-W53", 31);
  const ctx = t.bot.services.plugins.ctxOf("homework-site") as unknown as Ctx;
  const heard: LinglotEvents["score.recorded"][] = [];
  (t.bot.services.events as unknown as { on(n: "score.recorded", f: (e: LinglotEvents["score.recorded"]) => void): void }).on("score.recorded", (e) => void heard.push(e));
  /** An has handed in with 8.3, Bình has not, Minh is not in the class there. */
  const homework = (o: Partial<Given> = {}): Given => ({ homework: "h1", room: CLASS, title: "Unit 14, Lesson 2", due: vnDate(2026, 12, 24, 23, 59).toISOString(), students: [{ outside: an, name: "Lê An", first: 8.3 }, { outside: binh, name: "Trần Bình", first: null }], ...o });
  const until = async (day: number, h: number, m: number): Promise<void> => {
    await t.run(vnDate(2026, 12, day, h, m).getTime() - t.clock.now().getTime());
    await t.flush();
  };
  const workbooks = (iso = WEEK) => weeks.assignments(CLASS, iso).filter((a) => a.kind === "workbook");
  const marks = () => new ScoreStore(s).forWeek(CLASS, WEEK).filter((x) => x.kind === "workbook").map((x) => [x.studentId, x.value, x.source]);
  const missing = () => Object.fromEntries(missingFor(ctx.pack, CLASS, WEEK, t.clock.now(), { upcoming: true }).map((m) => [m.studentId, m.items.map((i) => i.assignment.title)]));
  const texts = (thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
  return { t, s, site, an, binh, minh, weeks, plan, ctx, heard, homework, until, workbooks, marks, missing, texts };
}

describe("homework-site", () => {
  it("is the week's Workbook from the first week there; the plan keeps the rest, and the weeks before", async () => {
    const w = await start();
    const before = w.workbooks()[0]?.id;
    w.site.given = [w.homework()];
    await w.until(24, 9, 11);
    expect(w.site.auth).toBe("Bearer a-key-made-for-this-test");
    // It takes the place of the plan's, with whatever was handed in for that.
    expect(w.workbooks().map((a) => [a.id, a.title, a.site])).toEqual([[before, "Unit 14, Lesson 2", "h1"]]);
    w.plan(WEEK, 24);
    w.plan("2026-W51", 17);
    expect(w.workbooks().map((a) => a.title)).toEqual(["Unit 14, Lesson 2"]);
    expect(w.workbooks("2026-W51").map((a) => a.title)).toEqual(["Workbook 21"]);
    // Nothing is given for the week after: nobody is asked for the paper one its plan had already.
    expect(w.workbooks("2026-W53")).toEqual([]);
    expect(w.weeks.assignments(CLASS, WEEK).map((a) => a.kind).sort()).toEqual(["notebook", "workbook"]);
    // A second one of the same week, and the first withdrawn: each keeps its own place.
    w.site.given = [w.homework(), w.homework({ homework: "h2", title: "Unit 15, Lesson 1" })];
    await w.until(24, 9, 21);
    expect(w.workbooks().map((a) => a.site)).toEqual(["h1", "h2"]);
    w.site.given = [w.homework({ homework: "h2", title: "Unit 15, Lesson 1" })];
    await w.until(24, 9, 31);
    expect(w.workbooks().map((a) => a.title)).toEqual(["Unit 15, Lesson 1"]);
  }, 60_000);

  it("the first try is the child's score; what a colleague said stays; a try taken back is missing again; nothing is said twice", async () => {
    const w = await start();
    w.site.given = [w.homework()];
    await w.until(24, 9, 11);
    expect(w.marks()).toEqual([[w.an, 8.3, "import"]]);
    // Minh is not in the class there: nobody waits for his.
    expect(w.missing()).toEqual({ [w.an]: ["Vở ghi"], [w.binh]: ["Vở ghi", "Unit 14, Lesson 2"], [w.minh]: ["Vở ghi"] });
    await w.until(24, 9, 41);
    expect(w.heard).toHaveLength(1);
    const table = await loadTable(w.ctx, CLASS, WEEK, { final: false, kinds: {} });
    const at = table?.columns.indexOf("workbook") ?? -1;
    expect(table?.rows.map((r) => r.cells[at]?.state)).toEqual(["mark", "missing", "none"]);
    // Typed by a teacher without saying which Workbook.
    new ScoreStore(w.s).record({ classId: CLASS, isoWeek: WEEK, studentId: w.binh, kind: "workbook", value: 7, source: "gv" });
    w.site.given = [w.homework({ students: [{ outside: w.an, name: "Lê An", first: null }, { outside: w.binh, name: "Trần Bình", first: 5 }, { outside: null, name: "Đức Minh", first: 9 }, { outside: null, name: "Ai Đó", first: 1 }] })];
    await w.until(24, 9, 51);
    // An's try was taken back by the teacher; somebody added there by hand is found by name; a stranger is left out.
    expect(w.marks().sort()).toEqual([[w.binh, 7, "gv"], [w.minh, 9, "import"]].sort());
    expect(w.missing()[w.an]).toEqual(["Vở ghi", "Unit 14, Lesson 2"]);
  }, 60_000);

  it("whoever asks finds who handed in and with what, who is at it and how far, and who has not begun; he looks once more before he says it", async () => {
    const w = await start({ records: true });
    const doing = (done: number): Given => w.homework({ questions: 40, students: [{ outside: w.an, name: "Lê An", first: 8.3, last: 9.5, state: "handed", minutes: 25 }, { outside: w.binh, name: "Trần Bình", first: null, state: "doing", done }, { outside: w.minh, name: "Đỗ Đức Minh", first: null, state: "new" }] });
    w.site.given = [doing(12)];
    await w.until(24, 9, 11);
    w.site.given = [doing(23)];
    const asked = w.site.asked;
    await w.until(24, 9, 13);
    await w.ctx.pack.site.glance("B1.9"); // nothing of that class is there
    expect(w.site.asked).toBe(asked);
    await w.ctx.pack.site.glance(CLASS);
    expect(w.site.asked).toBe(asked + 1);
    const work = (): unknown => (classRecord(w.ctx, CLASS)["whoHandedIn"] as { which: string; work: { kind: string }[] }[]).filter((x) => x.which !== "tuần trước").flatMap((x) => x.work.filter((a) => a.kind === "Workbook").map((a) => ({ which: x.which, ...a })));
    const told = { which: "tuần này", kind: "Workbook", title: "Unit 14, Lesson 2", due: "23:59 thứ 5 24/12", where: "làm trên study.linglot.vn", handedIn: ["Lê An: 8,3 điểm lần đầu, sau khi sửa 9,5"], begunNotHandedIn: ["Trần Bình: làm 23/40 câu"] };
    expect(work()).toEqual([{ ...told, notBegun: ["Đỗ Đức Minh"] }]);
    expect(siteLine(w.ctx, CLASS)).toBe("Unit 14, Lesson 2: 1/3 đã nộp, 1 đang làm, 1 chưa mở, hạn 23:59 thứ 5 24/12");
    const one = (id: string, forFamily = false): string => JSON.stringify(studentRecord(w.ctx, CLASS, id, { forFamily }));
    expect(one(w.an)).toContain("đã nộp trên study.linglot.vn, 8,3 điểm lần đầu, sau khi sửa 9,5, làm khoảng 25 phút");
    expect(one(w.an, true)).not.toContain("8,3"); // a family hears a mark once it was shown
    expect(one(w.binh)).toContain("đang làm trên study.linglot.vn, 23/40 câu, chưa nộp, hạn 23:59 thứ 5 24/12");
    expect(one(w.minh)).toContain("(làm trên study.linglot.vn, chưa mở)");
    // Minh did it on paper, says his teacher.
    new ScoreStore(w.s).record({ classId: CLASS, isoWeek: WEEK, studentId: w.minh, kind: "workbook", value: 7, source: "gv" });
    expect(work()).toEqual([{ ...told, handedInOtherwise: ["Đỗ Đức Minh"] }]);
    // What is given for next week is there at once.
    w.site.given = [doing(23), w.homework({ homework: "h2", title: "Unit 15, Lesson 1", due: vnDate(2026, 12, 31, 23, 59).toISOString(), students: [{ outside: w.an, name: "Lê An", first: null }] })];
    await w.until(24, 9, 31);
    expect(work()).toContainEqual({ which: "tuần sau", kind: "Workbook", title: "Unit 15, Lesson 1", due: "23:59 thứ 5 31/12", where: "làm trên study.linglot.vn", notBegun: ["Lê An"] });
    w.site.down = true;
    await w.until(24, 10, 15);
    expect(JSON.stringify(work())).toContain("trang không trả lời từ 09:3");
  }, 60_000);

  it("the staff hear how a test there went; a family does not, and no week, table or reminder knows of it", async () => {
    const w = await start({ records: true });
    const test = (o: Partial<Given> = {}): Given => w.homework({ homework: "t1", title: "Kiểm tra giữa kỳ", due: vnDate(2026, 12, 23, 20, 0).toISOString(), students: [{ outside: w.an, name: "Lê An", first: 7.5 }, { outside: w.binh, name: "Trần Bình", first: 6 }, { outside: w.minh, name: "Đỗ Đức Minh", first: null }], ...o });
    w.site.given = [w.homework()];
    w.site.tests = [test({ homework: "t0", title: "Kiểm tra Unit 13", due: vnDate(2026, 11, 30, 20, 0).toISOString(), students: [{ outside: w.an, name: "Lê An", first: 9 }] }), test(), test({ homework: "t9", room: "B9.9" })];
    await w.until(24, 9, 11);
    expect(classRecord(w.ctx, CLASS)["testsOnHomeworkSite"]).toEqual([
      { test: "Kiểm tra giữa kỳ, đã đóng 20:00 thứ 4 23/12", average: "6,8", scores: ["Lê An: 7,5", "Trần Bình: 6"], notHandedIn: ["Đỗ Đức Minh"] },
      { test: "Kiểm tra Unit 13, đã đóng 20:00 thứ 2 30/11", scores: ["Lê An: 9"] },
    ]);
    const one = (id: string, forFamily = false): unknown => studentRecord(w.ctx, CLASS, id, { forFamily })["testsOnHomeworkSite"];
    expect([one(w.an), one(w.minh)]).toEqual([["Kiểm tra giữa kỳ (thứ 4 23/12): 7,5 điểm", "Kiểm tra Unit 13 (thứ 2 30/11): 9 điểm"], ["Kiểm tra giữa kỳ (thứ 4 23/12): không nộp"]]);
    expect(JSON.stringify(studentRecord(w.ctx, CLASS, w.an, { forFamily: true }))).not.toContain("Kiểm tra");
    // The week has its homework and its scores, and nothing of the test.
    expect([w.workbooks().map((a) => a.title), w.weeks.assignments(CLASS, WEEK).filter((a) => a.kind === "test"), w.marks()]).toEqual([["Unit 14, Lesson 2"], [], [[w.an, 8.3, "import"]]]);
    expect(JSON.stringify(w.missing())).not.toContain("Kiểm tra");
    // One that shows the results at once, and is still open: nobody has missed it yet.
    w.site.tests.push(test({ homework: "t2", title: "Kiểm tra nhanh", due: vnDate(2026, 12, 27, 20, 0).toISOString() }));
    await w.until(24, 9, 21);
    expect([(one(w.minh) as string[])[0], (classRecord(w.ctx, CLASS)["testsOnHomeworkSite"] as { test: string }[]).map((x) => x.test)]).toEqual(["Kiểm tra nhanh (chủ nhật 27/12): chưa nộp", ["Kiểm tra nhanh, đóng 20:00 chủ nhật 27/12", "Kiểm tra giữa kỳ, đã đóng 20:00 thứ 4 23/12", "Kiểm tra Unit 13, đã đóng 20:00 thứ 2 30/11"]]);
    // Without the tests the homework still counts, and what was told of them stays.
    w.site.noTests = true;
    w.site.given = [w.homework(), w.homework({ homework: "h2", title: "Unit 15, Lesson 1" })];
    await w.until(24, 9, 31);
    expect(w.workbooks().map((a) => a.site)).toEqual(["h1", "h2"]);
    expect(classRecord(w.ctx, CLASS)["testsOnHomeworkSite"]).toHaveLength(3);
  }, 60_000);

  it("opens the site for a colleague who asks how somebody does there: in its own words, a class once a minute, and only the classes of whoever asks", async () => {
    const w = await start({ tools: true });
    const open = async (args: Record<string, unknown>, zaloId = "gv"): Promise<unknown> =>
      (await w.t.bot.services.commands.run({ action: "site.open", args, requester: { kind: "person", zaloId, threadId: zaloId }, reason: "test" })).result?.data;
    expect(JSON.stringify(await open({ student: "an" }))).toContain("Lớp B2.2 chưa có trên study.linglot.vn.");
    w.site.progress = {
      class: { homework: "6 bài đã giao tính tới nay; 9/12 lượt nộp", weakAt: ["So sánh: đúng 69%"] },
      students: [
        { id: "s-an", outside: w.an, name: "Lê An", brief: "6/6 bài đến hạn đã nộp; trung bình 9 điểm", told: { homework: "6/6 bài đến hạn đã nộp", weakAt: ["So sánh: đúng 2/9 câu, cả lớp 69%"], somethingNew: "điều trang mới biết nói từ hôm nay" } },
        { id: "s-binh", outside: null, name: "Trần Bình", brief: "chưa có bài nào", told: {} }, { id: "s-x", outside: null, name: "Ai Đó", brief: "1/6 bài đến hạn đã nộp", told: {} },
      ],
    };
    w.site.apart = { last: { homework: "Unit 14, Lesson 2", right: 23, total: 29, wrong: ["Grammar 3, câu 1 «She ___ late.»: viết “go”, đúng là “went”"], more: 5 }, before: ["lớp B1.7 đến 09/2026: 30/32 bài đã nộp, trung bình 7,8 điểm"] };
    w.site.about = [];
    // One student: what the site says, whatever that is, with what was wrong the last time. By the id he knows there, never by the name.
    expect(await open({ student: "an" })).toEqual({
      student: "Lê An", classId: CLASS, from: "study.linglot.vn", homework: "6/6 bài đến hạn đã nộp", weakAt: ["So sánh: đúng 2/9 câu, cả lớp 69%"], somethingNew: "điều trang mới biết nói từ hôm nay",
      lastHandedIn: { homework: "Unit 14, Lesson 2", firstTry: "đúng 23/29", wrong: ["Grammar 3, câu 1 «She ___ late.»: viết “go”, đúng là “went”"], more: "còn 5 câu sai nữa không ghi ở đây, chưa biết là câu nào: xem bài của bạn này ở teach.linglot.vn" }, classesBefore: ["lớp B1.7 đến 09/2026: 30/32 bài đã nộp, trung bình 7,8 điểm"],
    });
    expect(w.site.about).toEqual(["progress room=B2.2", "student room=B2.2&student=s-an"]);
    // The class, a line for each: the one added there by hand is found by name, one is missing there, one is nobody he knows.
    expect(await open({ classId: "b2.2" })).toEqual({ classId: CLASS, from: "study.linglot.vn", class: { homework: "6 bài đã giao tính tới nay; 9/12 lượt nộp", weakAt: ["So sánh: đúng 69%"] }, students: ["Lê An: 6/6 bài đến hạn đã nộp; trung bình 9 điểm", "Trần Bình: chưa có bài nào", "Đỗ Đức Minh: chưa có tên trên trang"], onlyOnTheSite: ["Ai Đó"] });
    w.site.apart = { last: null, before: [] };
    expect(await open({ student: "bình" })).toEqual({ student: "Trần Bình", classId: CLASS, from: "study.linglot.vn", homework: "chưa có bài nào" });
    expect(JSON.stringify(await open({ student: "minh" }))).toContain("Đỗ Đức Minh chưa có tên trong lớp B2.2 trên study.linglot.vn.");
    expect(w.site.about.filter((x) => x.startsWith("progress"))).toHaveLength(1);
    // A minute later, and for the last weeks only, it is asked anew; silent, it is not made up.
    await w.t.run(61_000);
    expect(await open({ classId: CLASS, weeks: 4 })).toMatchObject({ period: "4 tuần gần đây" });
    expect(w.site.about.at(-1)).toBe("progress room=B2.2&weeks=4");
    await w.t.run(61_000);
    w.site.down = true;
    expect(JSON.stringify(await open({ student: "an" }))).toContain("đang không trả lời");
    // Somebody who has no class here opens none.
    w.site.down = false;
    expect(JSON.stringify(await open({ student: "an" }, "stranger") ?? null)).not.toContain("6/6");
  }, 60_000);

  it("reminds in the words families know as long as the class has not been told about the site", async () => {
    const w = await start();
    w.site.given = [w.homework({ students: [{ outside: w.an, name: "Lê An", first: null }] })];
    await w.until(24, 19, 40);
    expect(w.texts(GROUP.an)).toEqual(["An ơi, em còn thiếu vở ghi và Workbook. Em nộp vào nhóm này giúp thầy nhé."]);
  }, 60_000);

  it("reminds only who has not handed in there, says where, and says nothing of it once the site has been silent for half an hour", async () => {
    const w = await start({ nameSite: true });
    w.site.given = [w.homework()];
    await w.until(24, 19, 25);
    // Bình hands in a minute before the reminder: he looks once more.
    w.site.given = [w.homework({ students: [{ outside: w.an, name: "Lê An", first: null }, { outside: w.binh, name: "Trần Bình", first: 9 }] })];
    await w.until(24, 19, 40);
    expect(w.texts(GROUP.an)).toEqual(["An ơi, em còn thiếu vở ghi và Workbook. Workbook em làm trên study.linglot.vn, còn lại em nộp vào nhóm này giúp thầy nhé."]);
    expect(w.texts(GROUP.binh)).toEqual(["Bình ơi, em còn thiếu vở ghi. Em nộp vào nhóm này giúp thầy nhé."]);
    w.site.down = true;
    await w.until(25, 19, 40);
    expect(w.texts(GROUP.an).at(-1)).toBe("An ơi, em còn thiếu vở ghi. Em nộp vào nhóm này giúp thầy nhé.");
    const table = await loadTable(w.ctx, CLASS, WEEK, { final: false, kinds: {} });
    expect(table?.notes.map((n) => n.vi).join()).toContain("Trang bài tập đang không trả lời");
  }, 60_000);

  /** A teacher of the class asks for the links in its teacher group, with what the site says of them. */
  async function links(o: Parameters<typeof start>[0] = {}) {
    const w = await start(o);
    const { commands, db, directory: d } = w.t.bot.services;
    d.grantRole("gv", "gv", { classId: CLASS });
    d.upsertGroup({ zaloId: "g-gv", name: "GV B2.2", memberCount: 4 });
    d.classifyGroup("g-gv", { kind: "teachers", classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: w.t.clock.now() } });
    const own = (id: string, pin = "1111"): string => `https://study.linglot.vn/?c=B2.2#${id}.${pin}`;
    const give = (pins: { an?: string; binh?: string } = {}, shared = false): void => {
      w.site.links = { shared, students: [{ outside: w.an, name: "Lê An", link: own(w.an, pins.an) }, { outside: w.binh, name: "Trần Bình", link: own("x7", pins.binh) }] };
    };
    let asks = 0;
    const args = (x: Record<string, unknown> = {}) => ({ classId: CLASS, students: [] as string[], again: false, nonce: `n${String(++asks)}`, ...x });
    const question = async (x = args()): Promise<string | undefined> => {
      const info = commands.info("homework.sendLinks");
      await info?.prepare?.(x);
      return info?.readBack?.(x)?.vi;
    };
    const run = async (x = args(), { agreed = true, where = "g-gv", by = "gv" } = {}): Promise<string> => {
      const out = await commands.run({ action: "homework.sendLinks", args: x, requester: { kind: "person", zaloId: by, threadId: where }, reason: "test", ...(agreed ? { agreed } : {}) });
      await w.t.run(120_000);
      await w.t.flush();
      return out.messageVi ?? "";
    };
    const pinned = (thread: string): string[] => w.t.channel.notes.filter((n) => n.threadId === thread).map((n) => n.text);
    const note = (name: string, link: string): string => `Link bài tập của ${name} (study.linglot.vn)\n${link}`;
    const message = (name: string, link: string): string => `Link bài tập riêng của ${name}, lớp B2.2. Bấm là vào thẳng bài, gia đình giữ riêng link này nhé:\n${link}`;
    const kept = () => db.prepare("SELECT student_id AS id, pinned, note_id IS NOT NULL AS note FROM f_homework_site_links ORDER BY thread_id").all();
    return { ...w, own, give, args, question, run, pinned, note, message, kept };
  }

  it("pins each child's own link in its family's group after the teacher saw the list, the same link once; from then on the reminder says where", async () => {
    const w = await links({ familyText: true });
    // The class is not there yet, or the site is silent: nothing to say yes to, and he says why.
    expect(await w.question()).toBeUndefined();
    expect(await w.run()).toContain("chưa có trên trang bài tập");
    w.site.down = true;
    expect(await w.run()).toContain("Trang bài tập chưa trả lời");
    w.site.down = false;
    // A link opens a child's own work: somebody whose name only resembles, or whose number is another's, is nobody of this class.
    w.site.links = { shared: true, students: [{ outside: w.an, name: "Lê An", link: w.own(w.an) }, { outside: null, name: "Trần Bình", link: w.own("x7") }, { outside: null, name: "Đức Minh", link: w.own("x8") }, { outside: "of-another-class", name: "Đỗ Đức Minh", link: w.own("x9") }] };
    const asked = await w.question();
    expect(asked).toContain("vào nhóm riêng của nhà bạn đó và ghim lên đầu nhóm nhé ạ? Lớp B2.2, 2 bạn: Lê An, Trần Bình. Tin là: “Link bài tập của Lê An (study.linglot.vn) study.linglot.vn/…”");
    expect(asked).toContain("chung một PIN");
    expect(asked).toContain("Đỗ Đức Minh chưa có trên trang bài tập");
    expect(asked).not.toContain("1111");
    // Without a yes no family gets anything: whoever asked has the list in a chat alone with him, and it waits there for theirs.
    expect(await w.run(w.args(), { agreed: false })).toContain("trả lời “đúng” ở đó thì {{me}} gửi");
    expect(w.texts("gv").at(-1)).toContain("2 bạn: Lê An, Trần Bình");
    expect(w.t.channel.notes).toEqual([]);
    expect(await w.run()).toContain("2 bạn lớp B2.2 rồi ạ: Lê An, Trần Bình");
    expect([w.pinned(GROUP.an), w.pinned(GROUP.binh)]).toEqual([[w.note("Lê An", w.own(w.an))], [w.note("Trần Bình", w.own("x7"))]]);
    expect(await w.question()).toBeUndefined();
    expect(await w.run()).toContain("Lê An, Trần Bình có link này rồi");
    // New PINs are new links: the notes that are there get them, also where a colleague has sent the new one by hand.
    const before = w.t.channel.notes.map((n) => n.id);
    w.give({ an: "2222", binh: "2222" });
    await w.t.say(GROUP.binh, "gv", `Link mới của Bình nhé ${w.own("x7", "2222")}`, { threadKind: "group" });
    expect(await w.question()).toContain("2 bạn: Lê An, Trần Bình.");
    await w.run();
    expect([w.pinned(GROUP.an), w.pinned(GROUP.binh)]).toEqual([[w.note("Lê An", w.own(w.an, "2222"))], [w.note("Trần Bình", w.own("x7", "2222"))]]);
    expect(w.t.channel.notes.map((n) => n.id)).toEqual(before);
    // The family lost it, for somebody deleted the note: told to send it again, he writes a new one.
    w.t.channel.notes.splice(1, 1);
    expect(await w.run(w.args({ students: ["Bình"] }))).toContain("Trần Bình có link này rồi");
    expect(await w.question(w.args({ students: ["Bình"], again: true }))).toContain("ghim link bài tập riêng của từng bạn lên đầu nhóm riêng của nhà bạn đó nhé ạ? Lớp B2.2, 1 bạn: Trần Bình.");
    await w.run(w.args({ students: ["Bình"], again: true }));
    expect(w.pinned(GROUP.binh)).toEqual([w.note("Trần Bình", w.own("x7", "2222"))]);
    // Nobody got a message besides, and nobody was told of a group that let him pin. What he remembers of a link opens nothing.
    expect([w.texts(GROUP.an), w.texts(GROUP.binh), w.texts("g-gv")]).toEqual([[], [], []]);
    expect(w.kept()).toEqual([{ id: w.an, pinned: 1, note: 1 }, { id: w.binh, pinned: 1, note: 1 }]);
    expect(JSON.stringify(w.s.db.prepare("SELECT * FROM f_homework_site_links").all())).not.toMatch(/2222|https/u);
    w.site.given = [w.homework({ students: [{ outside: w.an, name: "Lê An", first: null }] })];
    await w.until(24, 19, 40);
    expect(w.texts(GROUP.an).at(-1)).toBe("An ơi, em còn thiếu vở ghi và Workbook. Workbook em làm trên study.linglot.vn, còn lại em nộp vào nhóm này giúp thầy nhé.");
  }, 90_000);

  it("sends a message where a group does not let him pin, and says so once, when all are through; told to pin again he sends nothing twice", async () => {
    const w = await links({ records: true });
    const HOW = "Trưởng nhóm bật cho thành viên ghim, hoặc cho Linglot làm phó nhóm, rồi thầy cô bảo em ghim lại giúp em nhé.";
    w.give();
    w.t.channel.pinsNot.add(GROUP.an).add(GROUP.binh);
    await w.run();
    expect([w.texts(GROUP.an), w.texts(GROUP.binh), w.t.channel.notes]).toEqual([[w.message("Lê An", w.own(w.an))], [w.message("Trần Bình", w.own("x7"))], []]);
    expect(w.texts("g-gv")).toEqual([`Nhóm của Lê An, Trần Bình không cho em ghim nên em chỉ gửi tin ạ. ${HOW}`]);
    // Bình's group lets him now. They have the message, so only the note is missing.
    w.t.channel.pinsNot.delete(GROUP.binh);
    const asked = await w.question();
    expect(asked).toMatch(/^\{\{Me\}\} ghim link bài tập riêng của từng bạn lên đầu nhóm riêng của nhà bạn đó nhé ạ\? Lớp B2\.2, 2 bạn: Lê An, Trần Bình\./u);
    expect(await w.run()).toBe("{{Me}} ghim link trong nhóm riêng của 2 bạn lớp B2.2 rồi ạ: Lê An, Trần Bình. Nhóm nào không cho ghim thì {{me}} báo {{you}}.");
    expect([w.texts(GROUP.an).length, w.texts(GROUP.binh).length, w.t.channel.notes.map((n) => n.text)]).toEqual([1, 1, [w.note("Trần Bình", w.own("x7"))]]);
    expect(w.texts("g-gv").slice(1)).toEqual([`Nhóm của Lê An không cho em ghim ạ. ${HOW}`]);
    expect(w.kept()).toEqual([{ id: w.an, pinned: 0, note: 0 }, { id: w.binh, pinned: 1, note: 1 }]);
    // Asked whether it is pinned, he has it on record, and no link with it.
    const record = JSON.stringify(classRecord(w.ctx, CLASS));
    expect(record).toMatch(/“g-binh”: «Link bài tập của Trần Bình \(study\.linglot\.vn\)» \(đã ghim\)/u);
    expect(record).toMatch(/“g-an”: «Link bài tập riêng của Lê An[^»]*» \(nhóm không cho ghim, em gửi thành tin\)/u);
    expect(record).not.toContain("1111");
    // Bình's group does not let him any more: the new link goes as a message, and the note that is there gets it once he may again.
    w.t.channel.pinsNot.add(GROUP.binh);
    w.give({ binh: "2222" });
    await w.run(w.args({ students: ["Bình"] }));
    expect([w.texts(GROUP.binh).at(-1), w.pinned(GROUP.binh)]).toEqual([w.message("Trần Bình", w.own("x7", "2222")), [w.note("Trần Bình", w.own("x7"))]]);
    w.t.channel.pinsNot.clear();
    await w.run();
    expect([w.pinned(GROUP.an), w.pinned(GROUP.binh)]).toEqual([[w.note("Lê An", w.own(w.an))], [w.note("Trần Bình", w.own("x7", "2222"))]]);
    expect([w.texts(GROUP.an).length, w.texts(GROUP.binh).length, w.texts("g-gv").length]).toEqual([1, 2, 3]);
    // A family lost the link where he may not pin: told to send it again, he sends the message once more.
    w.t.channel.pinsNot.add(GROUP.an);
    await w.run(w.args({ students: ["An"], again: true }));
    expect(w.texts(GROUP.an)).toHaveLength(2);
  }, 90_000);

  it("says it only when all of a request are through, also when one of them was given up; never where families read along, and with an older Zalo program nothing of groups", async () => {
    const w = await links();
    w.give();
    w.t.bot.services.directory.grantRole("bql", "bql");
    w.t.channel.pinsNot.add(GROUP.an);
    // Bình's answer got lost: nobody knows, so it is not sent again, and nothing is remembered of it.
    const send = w.t.channel.send.bind(w.t.channel);
    w.t.channel.send = (m) => (m.threadId === GROUP.binh ? Promise.reject(new ChannelSendError("lost", true)) : send(m));
    await w.run(w.args(), { by: "bql", where: GROUP.an });
    await w.t.run(10 * 60_000);
    await w.t.flush();
    expect([w.texts(GROUP.an), w.texts("bql").filter((x) => x.includes("ghim"))]).toEqual([[w.message("Lê An", w.own(w.an))], [expect.stringMatching(/^Nhóm của Lê An không cho em ghim nên em chỉ gửi tin ạ\./u)]]);
    expect(w.kept()).toEqual([{ id: w.an, pinned: 0, note: 0 }]);
    // A program from before there were notes sends the message and says nothing of a pin: that is no group's refusal.
    w.t.channel.send = (m) => {
      const known = { ...m };
      delete known.pin;
      return send(known);
    };
    await w.run(w.args({ students: ["Bình"] }));
    expect([w.texts(GROUP.binh), w.texts("g-gv")]).toEqual([[w.message("Trần Bình", w.own("x7"))], []]);
    expect(w.kept()).toEqual([{ id: w.an, pinned: 0, note: 0 }, { id: w.binh, pinned: 0, note: 0 }]);
  }, 90_000);

  it("knows what became of the links also when he was started anew while they were on their way, and sends none of them twice meanwhile", async () => {
    const w = await links();
    w.give();
    w.t.channel.pinsNot.add(GROUP.an);
    const ask = () => w.t.bot.services.commands.run({ action: "homework.sendLinks", args: w.args(), requester: { kind: "person", zaloId: "gv", threadId: "g-gv" }, reason: "test", agreed: true });
    await ask();
    expect((await ask()).messageVi).toContain("Lê An, Trần Bình có link này rồi");
    await w.t.restart();
    await w.t.run(11 * 60_000);
    await w.t.flush();
    expect([w.texts(GROUP.an), w.pinned(GROUP.binh), w.texts("g-gv").length]).toEqual([[w.message("Lê An", w.own(w.an))], [w.note("Trần Bình", w.own("x7"))], 1]);
    expect(w.t.bot.services.db.prepare("SELECT pinned FROM f_homework_site_links ORDER BY thread_id").all()).toEqual([{ pinned: 0 }, { pinned: 1 }]);
  }, 60_000);

  it("fetches all the site keeps for the backup of the night, page by page; a page that fails is asked for again, and without an answer there is no copy", async () => {
    const dir = mkdtempSync(join(tmpdir(), "site-copy-"));
    try {
      const pages: Record<string, unknown> = { "": { tables: ["rooms", "people"] }, "rooms|": { rows: [{ id: "B2.2", pin: null }], next: null }, "people|": { rows: [{ id: "1", name: "Lê An" }, { id: "2", name: "Trần Bình" }], next: '["2"]' }, 'people|["2"]': { rows: [{ id: "3", name: "Đỗ Đức Minh" }], next: null } };
      const asked: string[] = [], slept: number[] = [];
      let down = 1;
      const site = (key: string | undefined) => new HomeworkSite({
        db: undefined as never, weeks: undefined as never, scores: undefined as never, students: undefined as never, url: () => "https://study.linglot.vn", warn: () => undefined, key: () => Promise.resolve(key),
        clock: { now: () => vnDate(2027, 1, 2, 2, 30), sleep: (ms) => { slept.push(ms); return Promise.resolve(); } },
        fetch: ((url: URL, init?: RequestInit) => {
          const q = url.searchParams, table = q.get("table"), what = table === null ? "" : `${table}|${q.get("after") ?? ""}`;
          asked.push(`${url.pathname} ${what} ${new Headers(init?.headers).get("authorization") ?? ""}`);
          if (what === "people|" && down-- > 0) return Promise.resolve(new Response("no", { status: 503 }));
          return Promise.resolve(Response.json(pages[what]));
        }) as unknown as typeof fetch,
      });
      const file = join(dir, "copy.gz");
      expect(await site(undefined).copyTo(file)).toBe(false);
      expect(existsSync(file)).toBe(false);
      expect(await site("a-key").copyTo(file)).toBe(true);
      expect(gunzipSync(readFileSync(file)).toString("utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as unknown)).toEqual([
        { copy: "study.linglot.vn", at: "2027-01-01T19:30:00.000Z", tables: ["rooms", "people"] },
        ["rooms", { id: "B2.2", pin: null }], ["people", { id: "1", name: "Lê An" }], ["people", { id: "2", name: "Trần Bình" }], ["people", { id: "3", name: "Đỗ Đức Minh" }], { rows: 4 },
      ]);
      expect(slept).toEqual([10_000]);
      expect(asked[0]).toBe("/api/internal/copy  Bearer a-key");
      down = 99;
      await expect(site("a-key").copyTo(file)).rejects.toThrow("study.linglot.vn: HTTP 503");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("migrations are additive and use the feature's own tables", () => {
    for (const m of homeworkSiteMigrations) expect([lintAdditive(m.sql), lintFeatureTables(m.sql, "homework-site")]).toEqual([[], []]);
  });

  it("without a key asks nobody, and the plan's Workbook stays what it was", async () => {
    const w = await start({ key: false });
    w.site.given = [w.homework()];
    await w.until(24, 10, 0);
    expect(w.site.asked).toBe(0);
    expect(w.workbooks().map((a) => a.title)).toEqual(["Workbook 21"]);
  }, 60_000);
});
