import { vnParts } from "@linglot/core";
import { addDays } from "../domain/calendar.js";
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
 * What Vinh may say about the class data he holds (the truthful sheet, core conversation/capabilities.ts): counted from
 * the tables each time, so "chưa có lịch học" stops by itself the day someone enters a timetable.
 */
export function conversationState(s: LinglotServices, now: Date): string[] {
  const p = vnParts(now);
  const today = `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
  const classes = s.classes.list({ status: "active" });
  // A class has a timetable when it meets on any day of the coming week, not only today.
  const timed = classes.filter((c) => [0, 1, 2, 3, 4, 5, 6].some((i) => s.classes.slotsOn(c.id, addDays(today, i)).length > 0));
  const taught = classes.filter((c) => c.gvId !== undefined);
  const students = s.students.classes();
  const withStudents = new Set(students);
  const keys = s.keys.count();
  const address = s.google.email();
  const noFile = classes.filter((c) => (c.sheetId ?? "") === "");
  const names = (ids: string[]): string => (ids.length <= 8 ? ids.join(", ") : `${ids.slice(0, 8).join(", ")} và ${ids.length - 8} lớp nữa`);
  return [
    ...(classes.length === 0
      ? ["CHƯA CÓ DỮ LIỆU LỚP: chưa ai nhập lớp, lịch học, giáo viên, bảng tính. Vì vậy chưa biết lớp nào học hôm nay, ai dạy, ai thiếu bài. Cần quản lý cho biết mỗi lớp học thứ mấy, mấy giờ, ai dạy và link bảng tính."]
      : [
          `Đã nhập ${classes.length} lớp: ${names(classes.map((c) => c.id))}.`,
          timed.length === classes.length ? "Lớp nào cũng đã có lịch học." : timed.length === 0 ? "CHƯA lớp nào có lịch học nên chưa biết hôm nay lớp nào học." : `Chưa có lịch học: ${names(classes.filter((c) => !timed.includes(c)).map((c) => c.id))}.`,
          ...(taught.length < classes.length ? [`Chưa biết giáo viên chính: ${names(classes.filter((c) => !taught.includes(c)).map((c) => c.id))}.`] : []),
        ]),
    address === undefined
      ? "File Google Sheets: máy chưa có khóa Google nên em chưa mở được file nào; Tri dán khóa ở Bảng điều khiển, mục Cài đặt, phần Khóa."
      : `File Google Sheets: muốn em đọc và ghi file lớp nào thì chia sẻ file đó cho ${address} với quyền chỉnh sửa, rồi gửi em link. Ai hỏi thì cho họ đúng địa chỉ này.${noFile.length > 0 && classes.length > 0 ? ` Chưa có link file: ${names(noFile.map((c) => c.id))}.` : ""}`,
    withStudents.size === 0 ? "Chưa có danh sách học viên của lớp nào." : `Đã có danh sách học viên của ${withStudents.size} lớp.`,
    keys === 0
      ? "Chấm bài: chưa có đáp án nào được đưa vào. Đồng nghiệp gửi ảnh hoặc PDF vào chat nhờ chấm thì chấm ngay được, gửi lại ảnh có bút đỏ, không ghi điểm; không có đáp án thì tự giải. Bài học sinh nộp thì hỏi giáo viên đáp án trước, giáo viên nói không có thì tự giải rồi chấm."
      : `Chấm bài: đã có đáp án của ${keys} trang sách; trang không có đáp án thì tự giải khi giáo viên nói là không có. Bài học sinh nộp thì giáo viên xem rồi mới trả. Đồng nghiệp gửi ảnh hoặc PDF vào chat nhờ chấm thì chấm ngay, gửi lại ảnh có bút đỏ, không ghi điểm.`,
    ...(testOnly(s) ? ["Giai đoạn thử: thông báo chỉ gửi được vào nhóm thử nghiệm, chưa gửi vào nhóm lớp."] : []),
  ];
}
