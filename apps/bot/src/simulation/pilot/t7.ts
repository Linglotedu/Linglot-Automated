import { vnDate } from "@linglot/core";
import { ImportStore, ScoreStore, StudentStore, SubmissionStore, WeekStore, type AssignmentKind } from "@linglot/pack-linglot";
import { CLASS, CONTROL, GV, MAIN, STUDENTS, TEACHERS, type PilotPart, type PilotStudent, type PilotWorld } from "./world.js";

/** Last week, whose table is made on this Monday, and this week, whose provisional table goes out on Friday evening. */
const LAST = "2026-W51";
/** Marked well, missing the notebook, marked low, and a family nobody switched on. */
const [GOOD, NO_BOOK, LOW, OFF] = STUDENTS as [PilotStudent, PilotStudent, PilotStudent, PilotStudent];
const given = (s: PilotStudent): string => s.name.split(" ").at(-1) ?? s.name;

const stores = (w: PilotWorld) => {
  const o = { db: w.t.bot.services.db, clock: w.t.clock, emit: () => {} };
  const ids = new Map(new StudentStore(o.db, o.clock).list(CLASS).map((s) => [s.name, s.id]));
  return { o, id: (s: PilotStudent): string => ids.get(s.name) ?? "" };
};

/** Vinh's own messages about the tables, by what they say: other tasks write in the same groups. */
const tables = (w: PilotWorld, thread: string, since: Date): { text: string; images: number }[] =>
  w.t.channel.sentLog
    .filter((l) => l.message.threadId === thread && l.at.getTime() >= since.getTime() && /thống kê/iu.test(l.message.text ?? ""))
    .map((l) => ({ text: l.message.text ?? "", images: l.message.images?.length ?? 0 }));

const MONDAY = vnDate(2026, 12, 21, 0, 0);

/** T7, the weekly statistics: Monday's table from last week's results, one yes, the post and the private notes; Friday's provisional table. */
export const t7: PilotPart = {
  task: "T7",
  modes: { "weekly-stats": "auto", "friday-progress": "auto" },
  // The operations group answers T1's own question at 09:00; the table comes after it, so a bare "duyệt" there means one thing.
  settings: { "weekly-stats.draftAt": "09:30" },
  steps: [
    {
      at: "Mon 08:30",
      do(w) {
        // Last week as the stores keep it: the plan set a Workbook, TAK12 and the notebook; K12's whole list came on Sunday.
        const { o, id } = stores(w);
        const weeks = new WeekStore(o);
        const set = (kind: AssignmentKind, day: number): string => weeks.addAssignment({ classId: CLASS, isoWeek: LAST, kind, title: `${kind} tuần trước`, dueAt: vnDate(2026, 12, day, 23, 59) });
        const [wb, k12, book] = [set("workbook", 17), set("k12", 18), set("notebook", 19)];
        const scores = new ScoreStore(o);
        const subs = new SubmissionStore(o);
        const results: [PilotStudent, number, number][] = [[GOOD, 9.5, 19], [NO_BOOK, 8, 16], [LOW, 5, 8], [OFF, 7, 12]];
        for (const [s, mark, right] of results) {
          scores.record({ classId: CLASS, isoWeek: LAST, studentId: id(s), kind: "workbook", assignmentId: wb, value: mark, source: "gv" });
          scores.record({ classId: CLASS, isoWeek: LAST, studentId: id(s), kind: "k12", assignmentId: k12, correct: right, assigned: 20, source: "import" });
          // Last week's pages came in on time: nothing of last week is still open for this week's pages to be taken for.
          subs.record({ studentId: id(s), classId: CLASS, isoWeek: LAST, assignmentId: wb, mediaIds: [], receivedAt: vnDate(2026, 12, 17, 20, 0), sourceMsgId: `t7-wb-${given(s)}`, classifiedBy: "rule", confidence: 0.9 });
          if (s !== NO_BOOK) subs.record({ studentId: id(s), classId: CLASS, isoWeek: LAST, assignmentId: book, mediaIds: [], receivedAt: vnDate(2026, 12, 19, 20, 0), sourceMsgId: `t7-vo-${given(s)}`, classifiedBy: "rule", confidence: 0.9 });
        }
        new ImportStore(o).record({ classId: CLASS, isoWeek: LAST, source: "k12", by: "pilot", rows: 4, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 20, 20, 10) });
      },
    },
    {
      at: "Mon 09:50",
      async do(w) {
        const at = vnDate(2026, 12, 21, 9, 30);
        const [teachers, control] = [tables(w, TEACHERS, at), tables(w, CONTROL, at)];
        const shown = (list: { text: string; images: number }[]): boolean => list.some((x) => x.images > 0) && list.some((x) => x.text.includes("Một người trả lời “duyệt” là được"));
        w.check("9h30 thứ 2: ảnh bảng thống kê kèm lời nhận xét gửi nhóm giáo viên và nhóm vận hành để duyệt", shown(teachers) && shown(control), `${teachers.length} / ${control.length} tin`);
        w.check("Chưa duyệt thì chưa đăng gì lên nhóm chính", tables(w, MAIN, MONDAY).length === 0);
        await w.t.say(TEACHERS, GV, "duyệt");
        await w.t.flush();
      },
    },
    {
      at: "Mon 11:30",
      do(w) {
        const posts = tables(w, MAIN, MONDAY);
        const post = posts[0]?.text ?? "";
        w.check("11h: một bài đăng trên nhóm chính, có ảnh bảng và lời khen theo số liệu", posts.length === 1 && (posts[0]?.images ?? 0) >= 1 && post.includes(`${GOOD.name} (Workbook 9,5; TAK12 Rất tốt)`), post.split("\n").slice(0, 3).join(" | "));
        w.check("Bài đăng trên nhóm chính không chê, không nhắc tên bạn nào còn thiếu", ![NO_BOOK, LOW, OFF].some((s) => post.includes(given(s))) && !/thiếu|chưa|nhắc/u.test(post));
        const note = w.sentTo(NO_BOOK.threadId, MONDAY).filter((x) => x.includes("còn thiếu vở ghi"));
        w.check("Cùng giờ, bạn còn thiếu bài nhận một tin nhắn riêng nhẹ nhàng", note.length === 1, note.join(" | "));
        w.check("Bạn đủ bài không nhận tin nhắc", !w.sentTo(GOOD.threadId, MONDAY).some((x) => x.includes("còn thiếu") && x.includes("tuần vừa rồi")));
        const own = (w.file["VINH"] ?? []).map((r) => r.join("|")).join("\n");
        w.check("Kết quả tuần trước ghi vào tab VINH của file lớp, đúng mẫu xếp chồng", own.includes("Họ và tên|Tuần 5 (14/12 - 20/12/2026)") && own.includes(`${GOOD.name}|9.5|Rất tốt|Đã nộp`), own.split("\n").find((l) => l.includes("Tuần")) ?? "");
      },
    },
    {
      at: "Fri 21:00",
      do(w) {
        const at = vnDate(2026, 12, 25, 20, 0);
        const posts = tables(w, MAIN, at);
        w.check("20h30 thứ 6: ảnh bảng thống kê tạm thời lên nhóm chính, không cần duyệt", posts.length === 1 && (posts[0]?.images ?? 0) === 1 && (posts[0]?.text ?? "").includes("tạm thời"), `${posts.length} tin`);
        w.check("Bảng thứ 6 không nêu tên ai", !STUDENTS.some((s) => (posts[0]?.text ?? "").includes(given(s))));
      },
    },
  ],
};
