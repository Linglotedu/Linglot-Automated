import type { SkillSet } from "@linglot/core";

/**
 * What Vinh can do for the staff, in parts he opens when he needs them (core/conversation/agent.ts). `always` is what nearly
 * every talk needs: reading the records, and keeping what he is told. Every other tool belongs to one part; a tool in none is still
 * found by its words (test/skills.test.ts keeps the list whole).
 */
export const SKILLS: SkillSet = {
  always: [
    "class.open", "student.open", "sheet.open", "zalo.open",
    "homework.missing", "submission.mark", "student.absent", "grading.here", "grading.correct", "grading.regrade", "grading.sendMarked", "grading.hold", "scores.enter", "zalo.unsend",
    "memory.update", "notebook.note", "notebook.remind", "class.request", "stats.file",
  ],
  skills: [
    {
      id: "homework", what: "bài tập: gia hạn, nhắc nộp, tạm nghỉ nhắc, gửi link trang bài tập cho các nhà, bảng thống kê tuần đã đăng chưa, sửa một ô của bảng, tiến độ",
      tools: ["submission.extend", "homework.remindClass", "homework.remindStudent", "homework.sendLinks", "student.pause", "student.resume", "stats.status", "stats.seen", "stats.correct", "week.summary", "progress.overview"],
    },
    {
      id: "marking", what: "chấm bài: xem lại bài đã chấm, nhận xét, bài thầy cô chấm tay theo lượt (bạn nào, đổi bạn, đã chấm xong)",
      tools: ["grading.show", "grading.comment", "grading.status", "grading.accuracy", "handmarked.who", "handmarked.set", "handmarked.done"],
    },
    { id: "books", what: "sách và đáp án: em có sách nào, sách mới gửi ai, xem, thêm, sửa đáp án", tools: ["key.show", "key.add", "key.fix", "key.none", "key.book", "book.list"] },
    { id: "scores", what: "lịch thi (thêm, dời, bỏ ngày thi) và kết quả thi của các lớp, bỏ kết quả K12 và web đã ghi sai, báo cáo tháng", tools: ["exam.schedule", "tests.status", "results.drop", "report.monthly"] },
    {
      id: "follow-up", what: "theo dõi học viên và giáo viên: học bù, bạn cần chú ý, lỗi của giáo viên, lớp nào chưa đưa kế hoạch, thống kê, báo cáo lên nhóm chính",
      tools: ["makeup.order", "makeup.done", "makeup.list", "flags.list", "flag.reminded", "flag.close", "lapses.list", "lapses.week", "lapse.confirm", "lapse.dismiss", "posts.check"],
    },
    {
      id: "messages", what: "tin nhắn: thông báo vào nhóm chính một hay nhiều lớp, nhắn riêng nhân viên hay gia đình, trả lời câu gia đình hỏi, tin em đã gửi, bỏ tin đang chờ, ai chưa được trả lời",
      tools: ["control.broadcast", "staff.remind", "family.relay", "handoff.answer", "handoff.settled", "watch.unanswered", "zalo.sent", "control.cancelHeld", "control.sentToday", "family.voice"],
    },
    {
      id: "classes", what: "lớp: sửa file Google Sheets, danh sách học viên, lịch học, đã thu học phí, ghép nhóm Zalo với lớp",
      guide: "Em sửa được file của lớp. Bạn nào nghỉ hẳn hay mới vào thì đổi danh sách luôn (registry.changeStudents): quản lý nói thì em làm, đừng chỉ ghi nhớ rồi nhờ họ tự sửa file.",
      tools: ["sheet.edit", "class.show", "class.read", "class.students", "registry.changeStudents", "registry.importRoster", "registry.sync", "registry.addGroups", "registry.setGroup", "registry.agreeGroups", "registry.dropGroup", "registry.listUnmatched", "fees.collected"],
    },
    {
      id: "memory", what: "xem điều em được dặn và đang nhớ (trung tâm, lớp, người), hỏi giúp ai, nhắn nhóm giáo viên, việc hẹn nhắc",
      tools: ["memory.list", "notebook.list", "notebook.ask", "notebook.tell", "notebook.answer", "notebook.reminders", "notebook.unremind"],
    },
    {
      id: "running", what: "chính em: vào làm, bắt đầu ở một lớp, tạm nghỉ, dừng gửi, cách dùng, tình trạng, chi phí AI, vai trò của nhân viên",
      tools: ["control.help", "howto.staff", "control.status", "ai.spend", "vinh.start", "vinh.pause", "control.stopSending", "control.resumeSending", "control.dropRequest", "staff.request", "staff.list"],
    },
  ],
};
