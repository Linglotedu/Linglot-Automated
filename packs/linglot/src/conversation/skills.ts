import type { SkillSet } from "@linglot/core";

/**
 * What Vinh can do for the staff, in parts he opens when he needs them (core/conversation/agent.ts). `always` is what nearly
 * every talk needs: reading the records, and keeping what he is told. Every other tool belongs to one part; a tool in none is still
 * found by its words (test/skills.test.ts keeps the list whole).
 */
export const SKILLS: SkillSet = {
  always: ["class.open", "student.open", "sheet.open", "zalo.open", "notebook.adjust", "notebook.learn", "notebook.note", "notebook.remind", "class.request", "control.broadcast"],
  skills: [
    {
      id: "homework", what: "bài tập: ai còn thiếu, ghi đã nộp, gia hạn, nhắc nộp, tạm nghỉ nhắc, bảng thống kê tuần, tiến độ",
      tools: ["homework.missing", "submission.mark", "submission.extend", "homework.remindClass", "homework.remindStudent", "student.pause", "student.resume", "stats.status", "stats.seen", "stats.correct", "week.summary", "progress.overview"],
    },
    {
      id: "marking", what: "chấm bài trong ảnh hay PDF, xem lại, sửa, gửi bài đã chấm, bài thầy cô chấm tay",
      tools: ["grading.here", "grading.show", "grading.correct", "grading.comment", "grading.hold", "grading.regrade", "grading.sendMarked", "grading.status", "grading.accuracy", "handmarked.who", "handmarked.set", "handmarked.done"],
    },
    { id: "books", what: "sách và đáp án: xem, thêm, sửa đáp án, cất sách", tools: ["key.show", "key.add", "key.fix", "key.none", "key.book", "book.keep", "book.list"] },
    { id: "scores", what: "điểm, bài thi, lịch thi, thu học phí, báo cáo tháng", tools: ["scores.enter", "tests.status", "exam.schedule", "fees.collected", "report.monthly"] },
    {
      id: "follow-up", what: "theo dõi học viên và giáo viên: xin nghỉ, học bù, bạn cần chú ý, lỗi của giáo viên",
      tools: ["student.absent", "makeup.order", "makeup.done", "makeup.list", "flags.list", "flag.reminded", "flag.close", "lapses.list", "lapses.week", "lapse.confirm", "lapse.dismiss"],
    },
    {
      id: "messages", what: "tin nhắn: nhắn riêng nhân viên hay gia đình, trả lời hộ, tin em đã gửi, thu hồi, bỏ tin đang chờ, ai chưa được trả lời",
      tools: ["staff.remind", "family.relay", "handoff.answer", "watch.unanswered", "zalo.sent", "zalo.unsend", "control.cancelHeld", "control.sentToday", "family.voice"],
    },
    {
      id: "classes", what: "lớp: sửa file Google Sheets, danh sách học viên, lịch học, ghép nhóm Zalo với lớp",
      guide: "Em sửa được file của lớp. Bạn nào nghỉ hẳn hay mới vào thì đổi danh sách luôn (registry.changeStudents): quản lý nói thì em làm, đừng chỉ ghi nhớ rồi nhờ họ tự sửa file.",
      tools: ["sheet.edit", "class.show", "class.read", "class.students", "registry.changeStudents", "registry.importRoster", "registry.sync", "registry.addGroups", "registry.setGroup", "registry.agreeGroups", "registry.dropGroup", "registry.listUnmatched"],
    },
    {
      id: "memory", what: "điều em được dặn: nhớ, xem lại, quên, câu em đang hỏi ai, hẹn nhắc, kiến thức chung của trung tâm",
      tools: ["notebook.remember", "notebook.recall", "notebook.list", "notebook.forget", "notebook.ask", "notebook.tell", "notebook.answer", "notebook.reminders", "notebook.unremind", "knowledge.remember", "knowledge.list", "knowledge.forget", "knowledge.ask"],
    },
    {
      id: "running", what: "chính em: cách dùng, tình trạng, chi phí AI, bắt đầu, tạm nghỉ, dừng gửi, vai trò của nhân viên",
      tools: ["control.help", "howto.staff", "control.status", "ai.spend", "vinh.start", "vinh.pause", "control.stopSending", "control.resumeSending", "control.dropRequest", "staff.request", "staff.list"],
    },
  ],
};
