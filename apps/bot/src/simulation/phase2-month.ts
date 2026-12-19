import { isoWeekVn, vnDate, vnParts, type AiInput, type AttachmentRef, type VnWeekday } from "@linglot/core";
import { ClassStore, createLinglotPack, SessionCalendar, StudentStore, WeekStore } from "@linglot/pack-linglot";
import { checkSends } from "@linglot/testkit/simulate";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { PINNED_LIMITS } from "./phase0-week.js";

/*
 * The Phase 2 month: the whole bot with every Phase 2 feature on a fake channel and a fake clock, from Monday 21 December
 * 2026 00:00 (Vietnam), for four weeks and the Monday after. Three classes, three students each, every family's private
 * group confirmed by a person. Students hand in work by photo (some on time, some not at all); a student excuses late work
 * on Sunday morning and hands it in; a parent disputes a missing piece; a parent gets angry right after Vinh answered; one
 * GV never approves the Monday stats; the bot restarts on a Saturday at 16:59. Every name and id is invented.
 */

const CONTROL = "control";
const BQL = "u-bql-huong";
const MONDAY = vnDate(2026, 12, 21);
/** The four weeks of the run, each with its Monday as [year, month, day]. */
const WEEKS: [number, number, number][] = [[2026, 12, 21], [2026, 12, 28], [2027, 1, 4], [2027, 1, 11]];

type ClassPlan = { id: string; gv: string; weekday: VnWeekday; start: string; approves: boolean; students: [string, string, string] };
const CLASSES: ClassPlan[] = [
  { id: "B2.2", gv: "u-gv-lan", weekday: 1, start: "20:00", approves: true, students: ["Phạm Minh Hiền", "Lê Văn An", "Trần Thu Hà"] },
  { id: "B1.7", gv: "u-gv-son", weekday: 3, start: "19:30", approves: false, students: ["Đỗ Đức Minh", "Vũ Mai Anh", "Ngô Gia Bảo"] },
  { id: "B1.4", gv: "u-gv-hoa", weekday: 4, start: "19:00", approves: true, students: ["Hoàng Nhật Nam", "Bùi Khánh Linh", "Đinh Quốc Huy"] },
];

type Family = { classId: string; studentId: string; name: string; pg: string; parent: string; student: string };

export type Phase2Check = { id: string; nameVi: string; ok: boolean; detail: string };
export type Phase2Report = { weeks: number; checks: Phase2Check[]; sent: number; familySent: number; ok: boolean };

const folded = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d").toLowerCase();
const slug = (s: string): string => folded(s).replace(/[^a-z0-9]+/gu, "-");
const mainOf = (classId: string): string => `g-chinh-${slug(classId)}`;
const textsTo = (tb: TestBot, thread: string, since = 0): string[] =>
  tb.channel.sentLog.filter((l) => l.message.threadId === thread && l.at.getTime() >= since).map((l) => l.message.text ?? "");
const count = (tb: TestBot, sql: string, ...args: unknown[]): number => (tb.bot.services.db.prepare(sql).get(...args) as { n: number }).n;
const lastCode = (texts: string[]): string | undefined => texts.map((t) => /#A\d+/u.exec(t)?.[0]).filter((c): c is string => c !== undefined).at(-1);
const dayOf = (d: Date): string => {
  const p = vnParts(d);
  return `${p.y}-${p.m}-${p.d}`;
};

/** Moves the clock to a Vietnam time (year, month, day, hour, minute), sending what falls due. */
async function at(tb: TestBot, y: number, mo: number, d: number, h: number, m: number): Promise<void> {
  const wait = vnDate(y, mo, d, h, m).getTime() - tb.clock.now().getTime();
  if (wait > 0) await tb.run(wait);
  await tb.flush();
}

/** The day `n` days after the Monday of week `w` (0-based), as [year, month, day]. */
function dayIn(w: number, n: number): [number, number, number] {
  const [y, m, d] = WEEKS[w] as [number, number, number];
  const p = vnParts(new Date(vnDate(y, m, d, 12).getTime() + n * 86_400_000));
  return [p.y, p.m, p.d];
}

let msgSeq = 0;
/** A photo of homework in the family's group, with a caption that names the kind ("K12 ạ", "workbook ạ"). */
async function handIn(tb: TestBot, f: Family, caption: string): Promise<void> {
  msgSeq++;
  const photo: AttachmentRef = { kind: "photo", refId: `p-sim-${msgSeq}`, url: `https://photo.example.test/sim-${msgSeq}.jpg` };
  await tb.say(f.pg, f.student, caption, { msgId: `m-sim-${msgSeq}`, attachments: [photo] });
}

/** A text from a family member in the family's group, untagged (the family layer answers after its delay). */
async function familySays(tb: TestBot, f: Family, from: "parent" | "student", text: string): Promise<void> {
  msgSeq++;
  await tb.say(f.pg, from === "parent" ? f.parent : f.student, text, { msgId: `m-sim-${msgSeq}` });
}

/** The GV approves the latest approval Vinh sent by direct message about `topic`, with its code. */
async function gvApproves(tb: TestBot, gv: string, topic: RegExp, since: number): Promise<boolean> {
  const code = lastCode(textsTo(tb, gv, since).filter((t) => topic.test(t)));
  if (code === undefined) return false;
  await tb.say(gv, gv, `${code} ok`, { threadKind: "user" });
  await tb.flush();
  return true;
}

/** What may reach a family's group or a class group in this run: Vinh's own messages, each by its fixed opening. */
const FAMILY_TEXTS: RegExp[] = [
  /ơi, em còn thiếu .* nhé\. Làm xong em chụp bài gửi vào nhóm này nha\.$/u, // nudge
  /^Nhắc các con: tối nay \(thứ 7\) là hạn cuối nộp bài tuần này của lớp /u, // Saturday deadline (reminders)
  /^Tiến độ nộp bài lớp /u, // Friday table
  /^THỐNG KÊ BÀI TẬP TUẦN /u, // Monday stats
  /^Chúc mừng /u, // praise
  /đã ghi lại và báo thầy cô của lớp rồi ạ\.$/u, // an excuse noticed
  /nhờ thầy cô của lớp kiểm tra lại ngay và sẽ báo lại /u, // a dispute noticed
  /^Dạ tuần \d+\/\d+–\d+\/\d+, /u, // homework.status
  /đã báo cô phụ trách liên hệ .* ngay ạ\.$/u, // the holding line
];

const EXCUSE = "Em nộp muộn vì hôm qua mất mạng ạ";
const DISPUTE = "Cháu nộp bài rồi mà sao vẫn báo thiếu ạ?";
const STATUS_Q = "Con em tuần này còn thiếu bài gì không ạ?";
const ANGRY = "Trung tâm làm ăn kiểu gì vậy, tuần nào cũng báo thiếu!";

/** Runs the Phase 2 month in a throwaway folder and reports every check. Never touches a real data folder or Zalo. */
export async function runPhase2Month(o: { weeks?: number; assetsRoot?: string } = {}): Promise<Phase2Report> {
  const weeks = o.weeks ?? 4;
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 4) throw new Error("weeks must be 1 to 4");
  const checks: Phase2Check[] = [];
  const check = (id: string, nameVi: string, ok: boolean, detail = ""): void => void checks.push({ id, nameVi, ok, detail });
  const tb = await createTestBot({
    pack: createLinglotPack(),
    start: MONDAY,
    // The Phase 2 features and what they stand on. The weekly plan is entered as posted (Phase 1 runs it), and the group
    // registry is left out: every group here was confirmed by a person.
    enabled: ["control-room", "classes-timetable", "reminders", "submissions", "scores-capture", "nudges", "friday-progress", "weekly-stats", "handoff", "family-qa", "class-insight"],
    modes: {
      "classes-timetable": "auto",
      reminders: "auto",
      submissions: "auto",
      "scores-capture": "auto",
      nudges: "auto",
      "friday-progress": "confirm",
      "weekly-stats": "confirm",
      handoff: "auto",
      "family-qa": "auto",
      "class-insight": "auto",
    },
    settings: { "pipeline.familyReplies": true },
    heartbeatMs: 3_600_000,
    ...(o.assetsRoot ? { assetsRoot: o.assetsRoot } : {}),
  });
  try {
    const s = tb.bot.services;
    const db = s.db;
    const d = s.directory;
    d.grantRole(BQL, "bql");
    // The fast tier, scripted the way a real model answers these lines; anything else is "nothing for me". The writer's
    // replies fail their check, so every family answer is the plain template written from the facts.
    const says = (re: RegExp) => (input: AiInput): boolean => !(input.text ?? "").startsWith("FACTS:") && re.test(folded(input.text ?? ""));
    const pick = (action: string, args: Record<string, unknown> = {}) => ({ kind: "action", addressed: true, action, args, confidence: 0.95, reason: "simulation" });
    tb.ai
      .reply(says(/mat mang/u), pick("family.notice", { kind: "excuse", text: EXCUSE }))
      .reply(says(/nop bai roi ma sao van bao thieu/u), pick("family.notice", { kind: "dispute", text: DISPUTE }))
      .reply(says(/con thieu bai gi/u), pick("homework.status"))
      .reply(() => true, { kind: "none", addressed: false, confidence: 0.9, reason: "simulation" });

    // --- setup: three classes, their main groups, three students each with a confirmed family group -------------------------
    const classes = new ClassStore({ db, clock: tb.clock, directory: d, emit: () => {} });
    const calendar = new SessionCalendar({ db, clock: tb.clock, classes, emit: () => {} });
    const students = new StudentStore(db, tb.clock);
    const weekStore = new WeekStore({ db, clock: tb.clock, emit: () => {} });
    const person = { source: "person" as const, detail: "simulation", at: tb.clock.now() };
    const families: Family[] = [];
    const groups = [{ id: CONTROL, name: "Điều hành thử", memberCount: 2 }, { id: "test", name: "Nhóm thử", memberCount: 2 }];
    for (const c of CLASSES) {
      classes.upsert(c.id, { gvId: c.gv, startDate: "2026-09-07" }, "simulation");
      classes.setSlots(c.id, [{ weekday: c.weekday, start: c.start, durationMin: 90 }], "2026-12-21", "simulation");
      calendar.generate(c.id, "2026-12-21", 35);
      d.grantRole(c.gv, "gv", { classId: c.id });
      const main = mainOf(c.id);
      d.upsertGroup({ zaloId: main, name: `${c.id} NHÓM CHÍNH`, memberCount: 12 });
      d.classifyGroup(main, { kind: "main", classId: c.id, confidence: 1, evidence: person });
      groups.push({ id: main, name: `${c.id} NHÓM CHÍNH`, memberCount: 12 });
      const added = students.addMany(c.id, c.students.map((name, i) => ({ name, row: i + 1 })));
      for (const st of added) {
        const given = slug(st.name.split(" ").at(-1) ?? st.name);
        const f: Family = { classId: c.id, studentId: st.id, name: st.name, pg: `g-pg-${slug(c.id)}-${given}`, parent: `u-ph-${slug(c.id)}-${given}`, student: `u-hs-${slug(c.id)}-${given}` };
        d.upsertGroup({ zaloId: f.pg, name: `${c.id}. ${st.name}`, memberCount: 4 });
        d.classifyGroup(f.pg, { kind: "private", classId: c.id, subjectId: st.id, confidence: 1, evidence: person });
        d.setMemberRole(f.pg, f.parent, { role: "ph", confidence: 1, evidence: person });
        d.setMemberRole(f.pg, f.student, { role: "hs", confidence: 1, evidence: person });
        d.setMemberRole(main, f.parent, { role: "ph", confidence: 1, evidence: person });
        groups.push({ id: f.pg, name: `${c.id}. ${st.name}`, memberCount: 4 });
        families.push(f);
      }
      // The weekly plans of the month, posted (Phase 1's weekly plan does this each Sunday): K12 due Thursday, Workbook Friday.
      for (const [i, [y, m, dd]] of WEEKS.entries()) {
        const week = isoWeekVn(vnDate(y, m, dd, 12));
        const [ty, tm, td] = dayIn(i, 3);
        const [fy, fm, fd] = dayIn(i, 4);
        weekStore.upsert(c.id, week, { startDate: `${y}-${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}`, status: "posted", planText: "Unit mới, K12 và Workbook.", planPostedAt: vnDate(y, m, dd, 8).toISOString() }, "simulation");
        weekStore.addAssignment({ classId: c.id, isoWeek: week, kind: "k12", title: "K12", dueAt: vnDate(ty, tm, td, 23, 59) });
        weekStore.addAssignment({ classId: c.id, isoWeek: week, kind: "workbook", title: "Workbook", dueAt: vnDate(fy, fm, fd, 23, 59) });
      }
    }
    tb.channel.groups = groups;
    const familyThreads = new Set([...families.map((f) => f.pg), ...CLASSES.map((c) => mainOf(c.id))]);
    const fam = (classId: string, i: number): Family => families.filter((f) => f.classId === classId)[i] as Family;
    check("setup", "Ba lớp, chín học viên, nhóm riêng đã xác nhận", families.length === 9 && count(tb, "SELECT COUNT(*) AS n FROM p_linglot_sessions WHERE status = 'planned'") >= 12,
      `${families.length} gia đình, ${count(tb, "SELECT COUNT(*) AS n FROM p_linglot_sessions")} buổi học`);

    let fridayOk = true;
    let statsOk = true;
    let restartDetail = "";
    let excuseDetail = "";
    let disputeDetail = "";
    let angryDetail = "";
    for (let w = 0; w < weeks; w++) {
      const day = (n: number): [number, number, number] => dayIn(w, n);
      // --- Monday: the stats of last week (GVs who approve answer at 08:30) ----------------------------------------------
      if (w > 0) {
        const since = tb.clock.now().getTime();
        await at(tb, ...day(0), 8, 30);
        for (const c of CLASSES.filter((x) => x.approves)) if (!(await gvApproves(tb, c.gv, /Thống kê bài tập tuần/u, since))) statsOk = false;
      }
      // --- Tuesday and Wednesday evening: work handed in -----------------------------------------------------------------
      await at(tb, ...day(1), 20, 0);
      for (const c of CLASSES) await handIn(tb, fam(c.id, 0), "K12 ạ");
      await at(tb, ...day(1), 20, 10);
      // Week 3: a parent asks right after the evening, then gets angry (scenarios §8.A).
      if (w === 2) {
        const f = fam("B1.4", 2);
        await familySays(tb, f, "parent", STATUS_Q);
        await at(tb, ...day(1), 20, 25);
        const answered = textsTo(tb, f.pg).filter((t) => t.startsWith("Dạ tuần")).length;
        const alertsBefore = count(tb, "SELECT COUNT(*) AS n FROM alerts WHERE key = ?", `needs-person:${f.pg}`);
        const aiBefore = tb.ai.calls.length;
        const sentBefore = textsTo(tb, f.pg).length;
        await familySays(tb, f, "parent", ANGRY);
        await at(tb, ...day(1), 20, 30);
        await familySays(tb, f, "parent", ANGRY);
        await at(tb, ...day(1), 21, 0);
        const after = textsTo(tb, f.pg).slice(sentBefore);
        const holding = after.filter((t) => t.includes("đã báo cô phụ trách liên hệ")).length;
        const alerts = count(tb, "SELECT COUNT(*) AS n FROM alerts WHERE key = ?", `needs-person:${f.pg}`);
        angryDetail = `trả lời câu hỏi ${answered}, câu giữ chỗ ${holding}, tin khác ${after.length - holding}, cảnh báo ${alerts - alertsBefore > 0 || alerts > 0 ? "có" : "không"}, gọi AI ${tb.ai.calls.length - aiBefore}`;
        check("angry", "Phụ huynh bực sau khi Vinh vừa trả lời: một câu giữ chỗ, báo người, không cãi", answered === 1 && holding === 1 && after.length === 1 && alerts >= 1 && tb.ai.calls.length === aiBefore, angryDetail);
      }
      await at(tb, ...day(2), 20, 30);
      for (const c of CLASSES) await handIn(tb, fam(c.id, 0), "workbook ạ");
      await at(tb, ...day(2), 20, 40);
      for (const c of CLASSES) await handIn(tb, fam(c.id, 1), "workbook ạ");
      // --- Thursday: week 2, a parent disputes a missing piece ------------------------------------------------------------
      if (w === 1) {
        const f = fam("B1.7", 2);
        const gvBefore = textsTo(tb, "u-gv-son").length;
        await at(tb, ...day(3), 18, 0);
        await familySays(tb, f, "parent", DISPUTE);
        await at(tb, ...day(3), 18, 20);
        const notices = count(tb, "SELECT COUNT(*) AS n FROM p_linglot_notices WHERE kind = 'dispute' AND student_id = ?", f.studentId);
        const toGv = textsTo(tb, "u-gv-son").slice(gvBefore).filter((t) => t.includes(DISPUTE)).length;
        const replied = textsTo(tb, f.pg).filter((t) => t.includes("kiểm tra lại ngay")).length;
        disputeDetail = `ghi ${notices}, báo GV ${toGv}, trả lời gia đình ${replied}`;
        check("dispute", "Phụ huynh nói con đã nộp: ghi lại, GV được báo kèm nguyên lời, gia đình được trả lời một lần", notices === 1 && toGv >= 1 && replied === 1, disputeDetail);
      }
      // --- Friday 19:00: the progress table, approved by the GVs who approve -------------------------------------------
      const fridaySince = vnDate(...day(4), 18, 59).getTime();
      await at(tb, ...day(4), 19, 10);
      for (const c of CLASSES.filter((x) => x.approves)) if (!(await gvApproves(tb, c.gv, /bảng tiến độ/u, fridaySince))) fridayOk = false;
      await at(tb, ...day(4), 19, 30);
      // --- Saturday: week 2 restarts at 16:59, just before the deadline reminders and the 17:00 nudges ---------------------
      if (w === 1) {
        await at(tb, ...day(5), 16, 59);
        await tb.restart();
        await at(tb, ...day(5), 20, 30);
        const sat = vnDate(...day(5), 0, 0).getTime();
        const deadline = CLASSES.map((c) => textsTo(tb, mainOf(c.id), sat).filter((t) => t.includes("hạn cuối nộp bài")).length);
        const nudgesPer = families.map((f) => textsTo(tb, f.pg, sat).filter((t) => t.includes("em còn thiếu")).length);
        // The 17:00 round ran once per class (its ledger step is done, not skipped), even if nobody had work due soon.
        const week = isoWeekVn(vnDate(...day(5), 12));
        const rounds = count(tb, "SELECT COUNT(*) AS n FROM f_nudges_steps WHERE \"key\" LIKE ? AND state = 'done'", `nudges:%:${week}-6`);
        restartDetail = `nhắc hạn ${deadline.join("/")}, đợt nhắc 17:00 chạy ${rounds}/${CLASSES.length} lớp, nhắc riêng tối đa ${Math.max(...nudgesPer)} tin một nhóm`;
        check("restart", "Khởi động lại lúc 16:59 thứ 7: nhắc hạn mỗi lớp đúng một lần, đợt nhắc riêng chạy một lần, không lặp",
          deadline.every((n) => n === 1) && rounds === CLASSES.length && nudgesPer.every((n) => n <= 1), restartDetail);
      }
      // --- Sunday morning: week 1, late work with an excuse said first (scenarios §8.B) -------------------------------------
      if (w === 0) {
        const f = fam("B2.2", 2);
        await at(tb, ...day(6), 9, 0);
        await familySays(tb, f, "student", EXCUSE);
        await at(tb, ...day(6), 9, 2);
        await handIn(tb, f, "workbook ạ");
        await at(tb, ...day(6), 9, 20);
        const late = count(tb, "SELECT COUNT(*) AS n FROM p_linglot_submissions WHERE student_id = ? AND late = 1", f.studentId);
        const excuse = count(tb, "SELECT COUNT(*) AS n FROM p_linglot_notices WHERE kind = 'excuse' AND student_id = ?", f.studentId);
        const replied = textsTo(tb, f.pg).filter((t) => t.includes("đã ghi lại và báo thầy cô")).length;
        excuseDetail = `bài muộn ${late}, lý do ghi ${excuse}, trả lời ${replied}`;
      }
      await at(tb, ...day(6), 21, 5);
    }
    // --- the Monday after the last week: its stats --------------------------------------------------------------------
    {
      const [y, m, dd] = dayIn(weeks - 1, 7);
      const since = tb.clock.now().getTime();
      await at(tb, y, m, dd, 8, 30);
      for (const c of CLASSES.filter((x) => x.approves)) if (!(await gvApproves(tb, c.gv, /Thống kê bài tập tuần/u, since))) statsOk = false;
      await at(tb, y, m, dd, 12, 30);
    }

    // --- checks over the month --------------------------------------------------------------------------------------------
    const subs = count(tb, "SELECT COUNT(*) AS n FROM p_linglot_submissions");
    const reacted = tb.channel.reactions.filter((r) => r.emoji === "👍").length;
    check("submissions", "Ảnh bài nộp thành bài đã nhận, mỗi lần nộp một 👍", subs === weeks * 9 + 1 && reacted === subs, `${subs} bài, ${reacted} 👍`);

    if (weeks >= 1) {
      const morning = textsTo(tb, CONTROL).filter((t) => t.includes("Bài nộp muộn hôm qua")).join("\n");
      const named = morning.includes("Trần Thu Hà") && morning.includes("mất mạng");
      check("late-excuse", "Nộp muộn có lý do: bài ghi muộn, lý do ghi lại, tin buổi sáng nêu cả hai", excuseDetail.startsWith("bài muộn 1, lý do ghi 1, trả lời 1") && named, `${excuseDetail}; tin buổi sáng ${named ? "có" : "không có"} tên và lý do`);
    }

    const posted = (classId: string, re: RegExp): number => textsTo(tb, mainOf(classId)).filter((t) => re.test(t)).length;
    const fridays = CLASSES.map((c) => posted(c.id, /^Tiến độ nộp bài lớp/u));
    check("friday", "Bảng tiến độ thứ 6: đăng một lần mỗi tuần khi GV duyệt, không đăng khi GV không duyệt",
      fridayOk && CLASSES.every((c, i) => fridays[i] === (c.approves ? weeks : 0)), `B2.2 ${fridays[0]}, B1.7 ${fridays[1]}, B1.4 ${fridays[2]}`);

    const stats = CLASSES.map((c) => posted(c.id, /^THỐNG KÊ BÀI TẬP TUẦN/u));
    const sonFacts = count(tb, "SELECT COUNT(*) AS n FROM p_linglot_lapses WHERE person_id = 'u-gv-son' AND rule = 'Điều 19 b'");
    const bqlAsked = textsTo(tb, CONTROL).filter((t) => t.includes("chưa duyệt thống kê bài tập")).length;
    check("stats", "Thống kê thứ 2: GV duyệt thì đăng một lần; GV không bao giờ duyệt thì không đăng, ban quản lý được hỏi, mỗi tuần một sự việc",
      statsOk && stats[0] === weeks && stats[2] === weeks && stats[1] === 0 && sonFacts === weeks && bqlAsked >= weeks,
      `B2.2 ${stats[0]}, B1.7 ${stats[1]}, B1.4 ${stats[2]}; sự việc thầy Sơn ${sonFacts}; hỏi ban quản lý ${bqlAsked}`);

    const nudged = families.filter((f) => textsTo(tb, f.pg).some((t) => t.includes("em còn thiếu"))).length;
    check("nudges", "Học viên còn thiếu bài được nhắc riêng", nudged >= 3, `${nudged} nhóm riêng được nhắc`);

    const briefs = CLASSES.map((c) => textsTo(tb, c.gv).filter((t) => t.startsWith("Ghi chú trước buổi học lớp")).length);
    check("brief", "Ghi chú trước buổi học tới GV qua tin riêng", briefs.every((n) => n >= weeks), briefs.join("/"));

    if (weeks < 2) check("restart", "Khởi động lại lúc 16:59 thứ 7 (cần 2 tuần)", true, "bỏ qua");
    if (weeks < 3) check("angry", "Phụ huynh bực (cần 3 tuần)", true, "bỏ qua");
    if (weeks < 2) check("dispute", "Phụ huynh nói con đã nộp (cần 2 tuần)", true, "bỏ qua");

    // --- the whole run ----------------------------------------------------------------------------------------------------
    const family = tb.channel.sentLog.filter((l) => familyThreads.has(l.message.threadId));
    const keyOf = (l: { at: Date; message: { threadId: string; text?: string } }): string => `${l.message.threadId}\u0000${l.message.text ?? ""}\u0000${dayOf(l.at)}`;
    const twice = family.filter((l, i) => family.findIndex((x) => keyOf(x) === keyOf(l)) !== i);
    check("once", "Không tin nào vào nhóm gia đình hay nhóm lớp hai lần trong một ngày", twice.length === 0, twice.map((l) => (l.message.text ?? "").slice(0, 60)).join(" | "));
    const approved = family.filter((l) => FAMILY_TEXTS.some((re) => re.test(l.message.text ?? ""))).map((l) => ({ threadId: l.message.threadId, text: l.message.text ?? "" }));
    const L = PINNED_LIMITS;
    for (const r of checkSends(tb.channel.sentLog, { perMinute: L.perMinute, threadSpacingMs: L.threadSpacingSeconds * 1000, quietStart: L.quietStart, quietEnd: L.quietEnd }, { threads: familyThreads, approved })) {
      check(`sends:${r.id}`, `Giới hạn gửi: ${r.id}`, r.ok, r.offending.map((x) => `${x.message.threadId}: ${(x.message.text ?? "").slice(0, 50)}`).join(" | "));
    }
    // One child's facts never reach another family or the class group.
    const leaks = families.flatMap((f) => families.filter((g) => g.studentId !== f.studentId && g.classId === f.classId).flatMap((g) => textsTo(tb, f.pg).filter((t) => t.includes(g.name) && !t.startsWith("Tiến độ") && !t.startsWith("THỐNG KÊ"))));
    const mainNamed = CLASSES.flatMap((c) => textsTo(tb, mainOf(c.id)).filter((t) => !t.startsWith("Tiến độ") && !t.startsWith("THỐNG KÊ") && families.some((f) => f.classId === c.id && t.includes(f.name))));
    check("privacy", "Tin của một bạn không tới gia đình khác hay nhóm lớp", leaks.length === 0 && mainNamed.length === 0, [...leaks, ...mainNamed].map((t) => t.slice(0, 60)).join(" | "));
    return { weeks, checks, sent: tb.channel.sentLog.length, familySent: family.length, ok: checks.every((c) => c.ok) };
  } finally {
    await tb.close();
  }
}

/** The report in Vietnamese, one line a check, then the verdict. */
export function summaryPhase2Vi(r: Phase2Report): string {
  const lines = [`Mô phỏng Giai đoạn 2: ${r.weeks} tuần, ${r.sent} tin đã gửi (${r.familySent} vào nhóm gia đình và nhóm lớp).`];
  for (const c of r.checks) lines.push(`${c.ok ? "ĐẠT" : "LỖI"}  ${c.nameVi}${c.detail ? ` (${c.detail})` : ""}`);
  lines.push(`Kết quả: ${r.ok ? "ĐẠT" : "CÓ LỖI"}`);
  return lines.join("\n");
}
