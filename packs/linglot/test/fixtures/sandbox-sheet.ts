/**
 * A made-up class spreadsheet in the shape of a Linglot class sheet: the student list, the GV's attendance with one
 * date column per session, a KẾ HOẠCH tab with one weekly block and a person's note under it, and the homework
 * statistics (one score already turned into a date by Sheets). Every name is invented.
 */
export function sandboxSheet(classId: string): Record<string, string[][]> {
  const names = ["Phạm Minh Hiền", "Na Uy", "Trần Bảo Châu", "Lê Gia Huy"];
  return {
    [`DANH SÁCH ${classId}`]: [["STT", "Họ tên", "Ngày vào lớp"], ...names.map((n, i) => [String(i + 1), n, "07/09/2026"])],
    "GV CHÍNH": [
      [`ĐIỂM DANH LỚP ${classId}`],
      ["STT", "Họ tên", "07/12", "14/12", "21/12"],
      ...names.map((n, i) => [String(i + 1), n, "x", i === 1 ? "v" : "x", ""]),
    ],
    "KẾ HOẠCH": [
      [`KẾ HOẠCH TUẦN 11 LỚP ${classId} (14/12–20/12)`],
      ["Ngày", "Việc của học sinh"],
      ["Thứ 2", "Học buổi 11; nhận Workbook 11"],
      ["Thứ 5", "Nạp bài K12"],
      ["Thứ 6", "Nạp bài Workbook"],
      [],
      ["Ghi chú của cô: nhắc cả lớp mang vở ghi."],
    ],
    "THỐNG KÊ BÀI TẬP": [
      ["Họ tên", "Workbook", "K12", "Shadowing", "Tóm tắt", "Vở ghi"],
      ...names.map((n, i) => [n, i === 0 ? "2026-05-09" : "8", "Hoàn thành", "85", "7.5", "Đầy đủ"]),
    ],
  };
}
