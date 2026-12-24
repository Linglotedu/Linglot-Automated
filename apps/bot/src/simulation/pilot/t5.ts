import { vnDate } from "@linglot/core";
import { ClassStore, SessionCalendar } from "@linglot/pack-linglot";
import { CLASS, GV, STAFF_GROUP, STUDENTS, TEACHERS, type PilotPart } from "./world.js";

/**
 * T5, late students: on Tuesday the teacher's line in GV LINGLOT ONLINE reaches the child's private group, with the link the
 * teacher posted; the child who does not answer is passed on to the teacher group after 10 minutes. On Friday a child with leave gets
 * nothing, and one who says they are coming in ends the wait.
 */
const [khoi, an, han, huy] = STUDENTS as [(typeof STUDENTS)[number], (typeof STUDENTS)[number], (typeof STUDENTS)[number], (typeof STUDENTS)[number]];
/** The room link the teacher posts on both evenings (T3: late on Tuesday, only once the lesson has begun). */
const LINK = "https://zoom.us/j/81234567890";
/** Only the "come to class" messages: homework reminders (T4) reach the same private groups. */
const calls = (texts: string[]): string[] => texts.filter((x) => x.includes("đang học rồi"));
const given = (name: string): string => name.split(" ").at(-1) ?? name;

export const t5: PilotPart = {
  task: "T5",
  steps: [
    {
      at: "Tue 19:45",
      do({ t, check, sentTo }) {
        // The class's timetable is T2's business; this part only needs lessons on Tuesday and Friday at 20:00 to exist.
        // The centre staff group is known by its name since Monday (T1).
        const db = t.bot.services.db;
        const reads = (text: string, students: unknown[]): unknown => t.ai.reply((i) => (i.text ?? "").endsWith(`\n\nMESSAGE:\n${text}`), { students });
        reads(`${CLASS} vắng ${given(an.name)} ạ`, [{ name: given(an.name), class: CLASS, status: "missing" }]);
        reads(`${given(huy.name)} vào muộn ạ`, [{ name: given(huy.name), status: "missing" }]);
        reads(`${CLASS}: ${given(khoi.name)} vắng có phép, ${given(an.name)} vào muộn`, [{ name: given(khoi.name), class: CLASS, status: "excused" }, { name: given(an.name), class: CLASS, status: "missing" }]);
        t.ai.reply((i) => i.text === "em vào ngay ạ", "coming");
        const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
        const calendar = new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} });
        if (calendar.list(CLASS, vnDate(2026, 12, 22), vnDate(2026, 12, 23)).length === 0) {
          classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 90 }, { weekday: 5, start: "20:00", durationMin: 90 }], "2026-12-21", "pilot");
          calendar.generate(CLASS, "2026-12-21", 7);
        }
        check("Chưa ai báo vắng: không tin nào về học sinh vắng", sentTo(STAFF_GROUP).length === 0);
      },
    },
    {
      at: "Tue 20:05",
      async do({ t, check, sentTo }) {
        await t.say(STAFF_GROUP, GV, `${CLASS} vắng ${given(an.name)} ạ`);
        await t.say(STAFF_GROUP, GV, `${given(huy.name)} vào muộn ạ`);
        await t.flush();
        const toAn = calls(sentTo(an.threadId));
        check("Báo vắng: em nhận một tin trong nhóm riêng, kèm link giáo viên vừa gửi", toAn.length === 1 && toAn[0]?.includes(LINK) === true && toAn[0]?.startsWith(given(an.name)) === true, toAn.join(" | "));
        check("Nhà cô bảo ngừng thì không nhắn, dù giáo viên báo muộn", sentTo(huy.threadId).length === 0);
        check("Không nhắn học sinh nào khác", calls(sentTo(khoi.threadId)).length === 0 && calls(sentTo(han.threadId)).length === 0);
        check("Không viết gì vào GV LINGLOT ONLINE", sentTo(STAFF_GROUP).length === 0);
      },
    },
    {
      at: "Tue 20:20",
      do({ check, sentTo }) {
        const told = sentTo(TEACHERS).filter((x) => x.includes(an.name));
        check("10 phút không ai trả lời: nhóm giáo viên được báo một lần, nhóm riêng không bị nhắn thêm", told.length === 1 && calls(sentTo(an.threadId)).length === 1, told.join(" | "));
      },
    },
    {
      at: "Fri 20:03",
      async do({ t, check, sentTo }) {
        await t.say(STAFF_GROUP, GV, `${CLASS}: ${given(khoi.name)} vắng có phép, ${given(an.name)} vào muộn`);
        await t.flush();
        check("Em có phép không bị nhắn", calls(sentTo(khoi.threadId)).length === 0);
        check("Em vào muộn được nhắc ngay", calls(sentTo(an.threadId, vnDate(2026, 12, 25, 12))).length === 1, `${calls(sentTo(an.threadId, vnDate(2026, 12, 25, 12))).length} tin`);
        await t.say(an.threadId, an.studentZaloId, "em vào ngay ạ");
        await t.flush();
      },
    },
    {
      at: "Fri 20:30",
      do({ check, sentTo }) {
        const told = sentTo(TEACHERS, vnDate(2026, 12, 25, 12)).filter((x) => x.includes(an.name));
        check("Em nói đang vào lớp: không báo nhóm giáo viên", told.length === 0, told.join(" | "));
      },
    },
  ],
};
