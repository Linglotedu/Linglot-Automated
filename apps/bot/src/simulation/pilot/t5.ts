import { vnDate } from "@linglot/core";
import { ClassStore, SessionCalendar } from "@linglot/pack-linglot";
import { CLASS, GV, MAIN, STAFF_GROUP, STUDENTS, TEACHERS, type PilotPart } from "./world.js";

/**
 * T5, late students: on Tuesday the teacher's line in GV LINGLOT ONLINE reaches the one child whose family was told, with the link the
 * teacher posted; the child who does not answer is passed on to the teacher group after 10 minutes. On Friday a child with leave gets
 * nothing, and one who says she is coming in ends the wait.
 */
const [khoi, an, han, huy] = STUDENTS as [(typeof STUDENTS)[number], (typeof STUDENTS)[number], (typeof STUDENTS)[number], (typeof STUDENTS)[number]];
const LINK = "https://zoom.us/j/5550001111";
const given = (name: string): string => name.split(" ").at(-1) ?? name;

export const t5: PilotPart = {
  task: "T5",
  modes: { "late-students": "auto" },
  steps: [
    {
      at: "Tue 19:45",
      async do({ t, check, sentTo }) {
        // The class's timetable is T2's business; this part only needs lessons on Tuesday and Friday at 20:00 to exist.
        // A person confirms the centre staff group before anything in it is read.
        t.bot.services.directory.classifyGroup(STAFF_GROUP, { kind: "staff", confidence: 1, evidence: { source: "person", detail: "pilot", at: t.clock.now() } });
        const db = t.bot.services.db;
        const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
        const calendar = new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} });
        if (calendar.list(CLASS, vnDate(2026, 12, 22), vnDate(2026, 12, 23)).length === 0) {
          classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 90 }, { weekday: 5, start: "20:00", durationMin: 90 }], "2026-12-21", "pilot");
          calendar.generate(CLASS, "2026-12-21", 7);
        }
        await t.say(MAIN, GV, `Link học tối nay cả lớp nhé: ${LINK}`);
        await t.flush();
        check("Chưa ai báo vắng: không tin nào về học sinh vắng", sentTo(STAFF_GROUP).length === 0);
      },
    },
    {
      at: "Tue 20:05",
      async do({ t, check, sentTo }) {
        await t.say(STAFF_GROUP, GV, `${CLASS} vắng ${given(an.name)} ạ`);
        await t.say(STAFF_GROUP, GV, `${given(huy.name)} vào muộn ạ`);
        await t.flush();
        const toAn = sentTo(an.threadId);
        check("Báo vắng: em nhận một tin trong nhóm riêng, kèm link giáo viên vừa gửi", toAn.length === 1 && toAn[0]?.includes(LINK) === true && toAn[0]?.startsWith(given(an.name)) === true, toAn.join(" | "));
        check("Nhóm riêng chưa bật thì không nhắn, dù giáo viên báo muộn", sentTo(huy.threadId).length === 0);
        check("Không nhắn học sinh nào khác", sentTo(khoi.threadId).length === 0 && sentTo(han.threadId).length === 0);
        check("Không viết gì vào GV LINGLOT ONLINE", sentTo(STAFF_GROUP).length === 0);
      },
    },
    {
      at: "Tue 20:20",
      do({ check, sentTo }) {
        const told = sentTo(TEACHERS).filter((x) => x.includes(an.name));
        check("10 phút không ai trả lời: nhóm giáo viên được báo một lần, nhóm riêng không bị nhắn thêm", told.length === 1 && sentTo(an.threadId).length === 1, `${told.length} tin`);
      },
    },
    {
      at: "Fri 19:45",
      async do({ t }) {
        await t.say(MAIN, GV, `Link học tối nay: ${LINK}`);
        await t.flush();
      },
    },
    {
      at: "Fri 20:03",
      async do({ t, check, sentTo }) {
        await t.say(STAFF_GROUP, GV, `${CLASS}: ${given(khoi.name)} vắng có phép, ${given(han.name)} vào muộn`);
        await t.flush();
        check("Em có phép không bị nhắn", sentTo(khoi.threadId).length === 0);
        check("Em vào muộn được nhắc ngay", sentTo(han.threadId).length === 1, `${sentTo(han.threadId).length} tin`);
        await t.say(han.threadId, han.studentZaloId, "em vào ngay ạ");
        await t.flush();
      },
    },
    {
      at: "Fri 20:30",
      do({ check, sentTo }) {
        const told = sentTo(TEACHERS).filter((x) => x.includes(han.name));
        check("Em nói đang vào lớp: không báo nhóm giáo viên", told.length === 0, `${told.length} tin`);
      },
    },
  ],
};
