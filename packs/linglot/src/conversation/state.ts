import type { LinglotServices } from "../services.js";

/** Announcements go to the test group only (somebody set it so); false while the control room is not loaded. */
function testOnly(s: LinglotServices): boolean {
  try {
    return s.settings.effective<{ broadcastTargets?: string }>("control-room").broadcastTargets === "test-only";
  } catch {
    return false;
  }
}

/**
 * What Vinh may say about the class data he holds (the truthful sheet, core conversation/capabilities.ts): what is missing, counted from
 * the tables each time, so "chưa có lịch học" stops by itself the day someone enters a timetable. What is there needs no words.
 */
export function conversationState(s: LinglotServices): string[] {
  const classes = s.classes.list({ status: "active" });
  // A class has a timetable when its typed one, or the plan in its file, gives it lessons.
  const timed = classes.filter((c) => s.calendar.usual(c.id).length > 0);
  const taught = classes.filter((c) => c.gvId !== undefined);
  const students = s.students.classes();
  const address = s.google.email();
  const noFile = classes.filter((c) => (c.sheetId ?? "") === "");
  const names = (ids: string[]): string => (ids.length <= 8 ? ids.join(", ") : `${ids.slice(0, 8).join(", ")} và ${ids.length - 8} lớp nữa`);
  return [
    ...(classes.length === 0
      ? ["CHƯA CÓ DỮ LIỆU LỚP: chưa ai nhập lớp, lịch học, giáo viên, bảng tính. Vì vậy chưa biết lớp nào học hôm nay, ai dạy, ai thiếu bài. Cần quản lý cho biết mỗi lớp học thứ mấy, mấy giờ, ai dạy và link bảng tính."]
      : [
          `Đã nhập ${classes.length} lớp: ${names(classes.map((c) => c.id))}.`,
          ...(timed.length === classes.length ? [] : [timed.length === 0 ? "CHƯA lớp nào có lịch học nên chưa biết hôm nay lớp nào học." : `Chưa có lịch học: ${names(classes.filter((c) => !timed.includes(c)).map((c) => c.id))}.`]),
          ...(taught.length < classes.length ? [`Chưa biết giáo viên chính: ${names(classes.filter((c) => !taught.includes(c)).map((c) => c.id))}.`] : []),
        ]),
    address === undefined
      ? "File Google Sheets: máy chưa có khóa Google nên em chưa mở được file nào; Tri dán khóa ở Bảng điều khiển, mục Cài đặt, phần Khóa."
      : `File Google Sheets: muốn em đọc, ghi file lớp nào thì chia sẻ file đó cho ${address}, quyền chỉnh sửa, rồi gửi em link.${noFile.length > 0 && classes.length > 0 ? ` Chưa có link file: ${names(noFile.map((c) => c.id))}.` : ""}`,
    ...(students.length === 0 ? ["Chưa có danh sách học viên của lớp nào."] : []),
    ...(testOnly(s) ? ["Giai đoạn thử: thông báo chỉ gửi được vào nhóm thử nghiệm, chưa gửi vào nhóm lớp."] : []),
  ];
}

/**
 * What he does not do at this centre. Who asks him to mark, or whether he has marked, hears it at once: in the chat before he may still be marking.
 * The same for the entrance test: without this line he asks for a link to send, and is given an old one.
 */
export const conversationCannot = (s: LinglotServices): string[] => [
  `chấm hay chấm lại bài, gửi bài đã chấm cho học viên: ai nhờ, hay hỏi em chấm xong chưa, thì nói thẳng là em không chấm nữa, không cần ghi lại. Các lớp làm Workbook trên ${s.site.host() || "trang bài tập"}, trang đó chấm ngay; điểm thầy cô tự chấm thì nhắn, em ghi vào (scores.enter)`,
  ...(s.site.host() === "" ? [] : ["gửi link kiểm tra đầu vào cho học sinh mới: mỗi em một link riêng, ban quản lý vào teach.linglot.vn, mục Đầu vào, tạo rồi gửi gia đình, kết quả cũng xem ở đó. Em không có link nào, đừng hỏi xin. (Học sinh mở link thì làm bài trên trang placement.linglot.vn)"]),
];
