import { ClassStore, SessionCalendar, WeekStore } from "@linglot/pack-linglot";
import { vnDate } from "@linglot/core";
import type { TestBot } from "@linglot/testkit/test-bot";
import { CLASS, CONTROL, GV, MAIN, TA, TEACHERS, type PilotPart } from "./world.js";

/** The class's timetable and this week's written summary, unless the class file (T2) gave them already. */
function classesOf(t: TestBot): { classes: ClassStore; calendar: SessionCalendar; weeks: WeekStore } {
  const { db, directory } = t.bot.services;
  const classes = new ClassStore({ db, clock: t.clock, directory, emit: () => {} });
  return { classes, calendar: new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} }), weeks: new WeekStore({ db, clock: t.clock, emit: () => {} }) };
}

const LINE = "Các em nhớ lịch học hôm nay nhé!";
const REC = "https://zoom.us/rec/share/AbC123xyz";
const report = (date: string, rest: string[] = []): string =>
  [`BÁO CÁO BUỔI HỌC – LỚP ${CLASS} – ${date}`, "1. Sĩ số: 4/4", "2. Nội dung: Unit 5 – Reading", "3. Bài tập: Workbook trang 40", ...rest, "5. Buổi sau: Unit 6"].join("\n");

/**
 * T3, lesson and teacher reminders. Tuesday the teacher forgets: no link, no report until Wednesday morning, then one with a wrong
 * date and no recording. Friday everything is in time.
 */
export const t3: PilotPart = {
  task: "T3",
  modes: { reminders: "auto", "teacher-watch": "auto" },
  steps: [
    {
      at: "Mon 10:00",
      do({ t }) {
        const { classes, calendar } = classesOf(t);
        if (calendar.list(CLASS, vnDate(2026, 12, 21), vnDate(2026, 12, 28)).length > 0) return;
        classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }, { weekday: 5, start: "20:00", durationMin: 105 }], "2026-12-21", "pilot");
        calendar.generate(CLASS, "2026-12-21", 14);
      },
    },
    {
      at: "Tue 19:35",
      do({ check, sentTo }) {
        check("30 phút trước giờ học: nhóm chính nhận đúng một câu nhắc, không xin duyệt", sentTo(MAIN).filter((x) => x === LINE).length === 1 && !sentTo(CONTROL).some((x) => x.includes(LINE)));
      },
    },
    {
      at: "Tue 20:00",
      async do({ t, check, sentTo }) {
        const sent = t.channel.sentLog.filter((l) => l.message.threadId === TEACHERS && (l.message.text ?? "").includes("chưa thấy link phòng học"));
        check("5 phút trước giờ học chưa có link: nhắc trong nhóm giáo viên, gắn thẻ giáo viên chính", sent.length === 1 && sent[0]?.message.mentionIds?.join() === GV, sentTo(TEACHERS).join(" | "));
        await t.say(MAIN, GV, "Link học tối nay: https://zoom.us/j/81234567890");
      },
    },
    {
      at: "Tue 22:55",
      do({ check, sentTo }) {
        check("1 giờ sau buổi học chưa có báo cáo: nhắc giáo viên", sentTo(TEACHERS).filter((x) => x.includes("chưa thấy báo cáo buổi học hôm nay")).length === 1);
      },
    },
    {
      at: "Wed 06:55",
      do({ check, sentTo }) {
        check("Ban đêm không hỏi lại giáo viên", sentTo(TEACHERS, vnDate(2026, 12, 22, 22, 55)).length === 0);
      },
    },
    {
      at: "Wed 07:10",
      async do({ t, check, sentTo }) {
        const again = sentTo(TEACHERS, vnDate(2026, 12, 22, 22, 55)).filter((x) => x.includes("nhắc lại việc này") && x.includes("gửi báo cáo buổi học ngày 22/12"));
        check("Việc chưa làm: 7 giờ sáng nhắc lại một lần", again.length === 1);
        await t.say(MAIN, GV, report("21/12"));
        await t.flush();
        check("Báo cáo sai ngày: hỏi lại ngay", sentTo(TEACHERS).some((x) => x.includes("ghi ngày 21/12, mà theo lịch em có thì là ngày 22/12")));
        await t.say(TEACHERS, GV, "ừ cô gõ nhầm, buổi hôm qua đấy");
      },
    },
    {
      at: "Wed 07:25",
      async do({ t, check, sentTo }) {
        check("Báo cáo thiếu record: nhắc sau khi chờ tin liền kề", sentTo(TEACHERS).filter((x) => x.includes("chưa thấy link record")).length === 1);
        await t.say(MAIN, GV, `Link record đây ạ ${REC}`);
      },
    },
    {
      at: "Wed 20:00",
      do({ check, sentTo }) {
        check("Đã làm xong thì không nhắc nữa và không báo nhóm vận hành", sentTo(TEACHERS, vnDate(2026, 12, 23, 7, 30)).every((x) => !x.includes("nhắc lại") && !x.includes("nhận được tin nhắn chưa")) && !sentTo(CONTROL).some((x) => x.includes("hai lần mà chưa thấy xong")));
      },
    },
    { at: "Fri 19:15", do: ({ t }) => t.say(MAIN, GV, "Link học tối nay: https://zoom.us/j/81234567890") },
    { at: "Fri 21:50", do: ({ t }) => t.say(MAIN, GV, report("25/12", [`4. Record: ${REC}2`])) },
    {
      at: "Sat 12:00",
      do({ check, sentTo }) {
        const asked = sentTo(TEACHERS, vnDate(2026, 12, 25, 12)).filter((x) => /link phòng học|báo cáo buổi học|link record/u.test(x));
        check("Link và báo cáo đúng giờ: không nhắc gì", asked.length === 0 && sentTo(MAIN).filter((x) => x === LINE).length === 2, asked.join(" | "));
      },
    },
    {
      at: "Sat 21:00",
      do({ t }) {
        const { weeks } = classesOf(t);
        if (!weeks.assignments(CLASS, "2026-W52").some((a) => a.kind === "summary")) weeks.addAssignment({ classId: CLASS, isoWeek: "2026-W52", kind: "summary", title: "Tóm tắt video", dueAt: vnDate(2026, 12, 26, 23, 59) });
      },
    },
    {
      at: "Sat 21:40",
      do({ t, check }) {
        const sent = t.channel.sentLog.filter((l) => l.message.threadId === TEACHERS && (l.message.text ?? "").includes("đang thiếu một số bài chưa chấm"));
        check("21:30 thứ 7: nhắc trợ giảng chấm bài, đúng nguyên văn", sent.length === 1 && sent[0]?.message.mentionIds?.join() === TA && (sent[0]?.message.text ?? "").endsWith("chấm ngay để thống kê kịp thời vào tối chủ nhật."));
      },
    },
  ],
};
