import { ask, askAndConfirm } from "../ask.js";
import { vnDate } from "@linglot/core";
import { ClassStore, MakeUpStore, SessionCalendar, StudentStore } from "@linglot/pack-linglot";
import { CLASS, CONTROL, COORDINATOR, GV, MAIN, OWNER, STUDENTS, TEACHERS, type PilotPart, type PilotStudent, type PilotWorld } from "./world.js";

/** Away in both lessons of the week before; away this Tuesday. */
const [AWAY, MISSED] = STUDENTS as [PilotStudent, PilotStudent];
/** The student whose Workbook the teacher marks by hand this week. */
const HAND = STUDENTS[3] as PilotStudent;
const given = (s: PilotStudent): string => s.name.split(" ").at(-1) ?? s.name;
const row = (s: PilotStudent, ...marks: string[]): string[] => [s.name, ...marks];

const stores = ({ t }: PilotWorld) => {
  const o = { db: t.bot.services.db, clock: t.clock, emit: () => {} };
  const classes = new ClassStore({ ...o, directory: t.bot.services.directory });
  const id = (s: PilotStudent): string => new StudentStore(o.db, t.clock).list(CLASS).find((x) => x.name === s.name)?.id ?? "";
  return { classes, makeups: (s: PilotStudent) => new MakeUpStore(o).ofStudent(id(s)) };
};
/** This task's own messages, by words nothing else says in the same groups. */
const exam = (texts: string[]): string[] => texts.filter((x) => x.includes("thi giữa kỳ"));
/** The start question names the features: it is no message of theirs. */
const own = (texts: string[]): string[] => texts.filter((x) => !x.includes("bắt đầu làm thật"));
const makeUp = (texts: string[]): string[] => own(texts).filter((x) => /kèm/u.test(x));
const fees = (texts: string[]): string[] => own(texts).filter((x) => x.includes("học phí"));
const lesson = (texts: string[]): string[] => texts.filter((x) => x.includes("em vắng nên"));
const handMarked = (texts: string[]): string[] => texts.filter((x) => x.includes("tự chấm tay"));
const lapseWeek = (texts: string[]): string[] => texts.filter((x) => x.includes("việc giáo viên chưa làm đúng quy chế"));

/**
 * T9, exams, fees, make-up lessons, absent students, hand marking and the lapse message. Monday 08:00 the teachers are told whose Workbook
 * they mark by hand (the management named the student at 07:45; it stays unmarked by Vinh) and on Monday 08:30 the control group gets last week's lapses per
 * teacher. The week holds lesson 12, so the midterm: the paper is asked for on Monday and
 * again the day before. A student who missed both lessons of last week is put to the operations group, and their order reaches the
 * teachers. The fees, set to begin at lesson 11 so that the week shows them, come twice, five days apart.
 */
export const t9: PilotPart = {
  task: "T9",
  settings: { "test-cycles.feesAt": 11 },
  file: {
    "DANH SÁCH": [["Họ và tên", "15/12", "18/12", "22/12", "25/12"], row(AWAY, "vắng", "vắng", "x", "x"), row(MISSED, "x", "x", "vắng", "x"), ...STUDENTS.slice(2).map((s) => row(s, "x", "x", "x", "x"))],
    "GV CHÍNH": [["Buổi", "Ngày", "Nội dung", "BTVN"], ["9", "15/12", "Unit 4, thì quá khứ", ""], ["10", "18/12", "Unit 4, luyện nghe", ""], ["11", "22/12", "", ""], ["12", "25/12", "", ""]],
  },
  steps: [
    {
      at: "Mon 07:30",
      do(w) {
        // The lessons before Vinh was switched on, and this week's when nobody else planned them.
        const { classes } = stores(w);
        const calendar = (now: Date): SessionCalendar => new SessionCalendar({ db: w.t.bot.services.db, clock: { now: () => now }, classes, emit: () => {} });
        calendar(vnDate(2026, 12, 14)).applyPlan(CLASS, { monday: "2026-12-14", days: [{ date: "2026-12-15", lessons: [{ start: "20:00", n: 9 }] }, { date: "2026-12-18", lessons: [{ start: "20:00", n: 10 }] }] });
        if (calendar(w.t.clock.now()).list(CLASS, vnDate(2026, 12, 21), vnDate(2026, 12, 28)).length === 0) {
          calendar(w.t.clock.now()).applyPlan(CLASS, { monday: "2026-12-21", days: [{ date: "2026-12-22", lessons: [{ start: "20:00", n: 11 }] }, { date: "2026-12-25", lessons: [{ start: "20:00", n: 12 }] }] });
        }
      },
    },
    {
      at: "Mon 07:45",
      async do({ t }) {
        // The management says whose Workbook the teacher marks by hand this week (the others are marked by Vinh, as the marking checks need).
        await t.bot.services.commands.run({ action: "handmarked.set", args: { classId: CLASS, students: [given(HAND)] }, requester: { kind: "person", zaloId: OWNER, threadId: CONTROL }, reason: "conversation, message pilot-0" });
        // What the teacher did late the week before, as the other features recorded it.
        const add = t.bot.services.db.prepare("INSERT INTO p_linglot_lapses (id, person_id, class_id, rule, subject_key, evidence, covered_by_bot, shadow, observed_at, kind) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, NULL)");
        add.run("pilot-l1", GV, CLASS, "Điều 22: Gửi báo cáo buổi học muộn", "pilot-s1", "Báo cáo nhận lúc 22:50", vnDate(2026, 12, 15, 23, 0).toISOString());
        add.run("pilot-l2", GV, CLASS, "Điều 22: Gửi báo cáo buổi học muộn", "pilot-s2", "Báo cáo nhận lúc 22:40", vnDate(2026, 12, 18, 23, 0).toISOString());
      },
    },
    {
      at: "Mon 08:20",
      do({ t, check, sentTo }) {
        const sent = t.channel.sentLog.filter((l) => l.message.threadId === TEACHERS && (l.message.text ?? "").includes("thi giữa kỳ"));
        check("8h thứ 2, tuần có buổi 12: nhắc giáo viên chuẩn bị đề giữa kỳ, gắn thẻ giáo viên chính", sent.length === 1 && sent[0]?.message.mentionIds?.join() === GV && (sent[0]?.message.text ?? "").includes("thứ 6 ngày 25/12"), exam(sentTo(TEACHERS)).join(" | "));
      },
    },
    {
      at: "Mon 08:40",
      do({ check, sentTo }) {
        const told = handMarked(sentTo(TEACHERS));
        check("8h thứ 2: nhóm giáo viên được báo tuần này giáo viên chấm tay bài của bạn nào, gắn thẻ giáo viên chính", told.length === 1 && (told[0] ?? "").includes(HAND.name), told.join(" | "));
        const week = lapseWeek(sentTo(CONTROL));
        check("8h30 thứ 2: nhóm vận hành nhận một tin ngắn: tuần trước mỗi giáo viên mấy việc", week.length === 1 && (week[0] ?? "").includes("báo cáo muộn 2") && (week[0] ?? "").includes("14/12 đến 20/12"), week.join(" | "));
      },
    },
    {
      at: "Mon 12:00",
      async do(w) {
        const ctx = w.t.bot.services.plugins.ctxOf("hand-marked") as unknown as { pack: { handMarked: { turnsOf(c: string, week: string): { doneAt?: Date }[] } } };
        w.check("Chưa chấm tay xong thì chưa tính là xong", ctx.pack.handMarked.turnsOf(CLASS, "2026-W52").every((x) => x.doneAt === undefined));
        const o = await w.t.bot.services.commands.run({ action: "handmarked.done", args: { classId: CLASS }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "conversation, message pilot-1" });
        w.check("Giáo viên nói đã chấm tay xong: ghi lại, thôi nhắc", o.status === "done" && ctx.pack.handMarked.turnsOf(CLASS, "2026-W52").every((x) => x.doneAt !== undefined), o.messageVi ?? o.status);
      },
    },
    {
      at: "Mon 08:45",
      async do(w) {
        const asked = makeUp(w.sentTo(CONTROL));
        w.check("Nghỉ 2 buổi liền: hỏi nhóm vận hành một lần, nêu nội dung từng buổi và số buổi đề xuất", asked.length === 1 && [AWAY.name, "buổi 9 (15/12): Unit 4, thì quá khứ", "buổi 10 (18/12)", "kèm bù 1 buổi"].every((x) => (asked[0] ?? "").includes(x)), asked.join(" | "));
        w.check("Chưa có lệnh thì không giao giáo viên", makeUp(w.sentTo(TEACHERS)).length === 0);
        await askAndConfirm(w.t, CONTROL, COORDINATOR, `${given(AWAY)} kèm 1 buổi nhé`, "makeup.order", { classId: CLASS, student: given(AWAY), lessons: 1 });
        const told = makeUp(w.sentTo(TEACHERS));
        w.check("Cô Hiền chốt: giao nhóm giáo viên, kèm nội dung", told.length === 1 && (told[0] ?? "").includes(AWAY.name) && (told[0] ?? "").includes("Unit 4, luyện nghe"), told.join(" | "));
        await w.t.say(TEACHERS, GV, "cô nhận được rồi nhé");
      },
    },
    {
      at: "Tue 08:20",
      do({ check, sentTo }) {
        const sent = fees(sentTo(CONTROL));
        check("Tới buổi thu học phí: nhắc ở nhóm vận hành", sent.length === 1 && (sent[0] ?? "").includes(CLASS), sent.join(" | "));
      },
    },
    {
      at: "Wed 20:30",
      async do(w) {
        await ask(w.t, TEACHERS, GV, `cô kèm ${given(AWAY)} buổi 9 rồi nhé`, "makeup.done", { classId: CLASS, student: given(AWAY), session: 9, all: true });
        await w.t.flush();
        w.check("Giáo viên báo đã kèm: ghi lại, đủ buổi thì thôi nhắc", stores(w).makeups(AWAY).map((m) => m.state).join() === "done" && makeUp(w.sentTo(TEACHERS)).at(-1)?.includes("kèm đủ rồi") === true, makeUp(w.sentTo(TEACHERS)).at(-1) ?? "");
      },
    },
    {
      at: "Thu 08:20",
      async do(w) {
        const asked = exam(w.sentTo(TEACHERS, vnDate(2026, 12, 24)));
        w.check("Trước ngày thi một hôm: hỏi đề làm xong chưa", asked.length === 1 && (asked[0] ?? "").includes("ngày mai (25/12)"), asked.join(" | "));
        await w.t.say(TEACHERS, GV, "đề xong rồi em nhé");
      },
    },
    {
      at: "Thu 12:00",
      do({ check, sentTo }) {
        const sent = lesson(sentTo(MISSED.threadId));
        check("Em vắng thứ 3: nhận record và nội dung trong nhóm riêng, một lần", sent.length === 1 && (sent[0] ?? "").startsWith(given(MISSED)) && (sent[0] ?? "").includes("/rec/"), sent.join(" | "));
        check("Em có mặt buổi 22/12 không nhận bài buổi đó", !lesson(sentTo(AWAY.threadId)).some((x) => x.includes("22/12")));
      },
    },
    {
      at: "Sun 08:20",
      async do({ t, check, sentTo }) {
        const sent = fees(sentTo(CONTROL));
        check("5 ngày sau chưa báo thu xong: nhắc lại", sent.length === 2, sent.join(" | "));
        await ask(t, CONTROL, OWNER, `${CLASS} đã thu xong`, "fees.collected", { classId: CLASS });
        await t.flush();
        check("Cô Hà báo thu xong: thôi nhắc", sentTo(CONTROL).at(-1)?.includes("thu xong rồi") === true, sentTo(CONTROL).at(-1) ?? "");
      },
    },
    {
      at: "Sun 22:30",
      do({ check, sentTo }) {
        const elsewhere = [MAIN, TEACHERS, ...STUDENTS.map((s) => s.threadId)].flatMap((id) => fees(sentTo(id)));
        check("Chuyện học phí không ra khỏi nhóm vận hành", elsewhere.length === 0, elsewhere.join(" | "));
        check("Đề đã xong thì không hỏi nữa", exam(sentTo(TEACHERS, vnDate(2026, 12, 24, 12))).length === 0);
      },
    },
  ],
};
