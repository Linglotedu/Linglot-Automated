# Giáo viên chấm tay mỗi tuần / Weekly hand marking (hand-marked)

Mỗi tuần giáo viên tự chấm Workbook của một bạn (có thể hai), lần lượt. Vinh chọn bạn, báo giáo viên, không chấm bài đó.

Quy định: Điều 7.4, 7.5.

## Khi nào chạy

- Thứ 2, 08:00–12:00: báo trong nhóm giáo viên, gắn thẻ giáo viên chính (chưa có nhóm thì nhắn riêng). Chỉ là lời báo, không hỏi "đã nhận chưa", không nhắc lại: bài chưa nộp thì chưa có gì để chấm. Tuần không có buổi học thì thôi; thứ 2 lớp [nghỉ](../architecture.md#3-what-every-feature-shares) thì báo vào ngày đầu học lại.
- Xong khi giáo viên, trợ giảng nhập điểm, gửi ảnh vào nhóm riêng của bạn (sau khi bạn đã nộp Workbook tuần đó: gửi trước đó là trả bài tuần trước), hoặc giáo viên nói đã chấm.
- Đã nộp mà chưa có điểm: [teacher-watch](teacher-watch.md) nhắc tối thứ 7, [bảng tuần](weekly-stats.md) nhắc sáng thứ 2.

## Lệnh

- "tuần này chị chấm tay bài bạn nào" (whose work do I mark): giáo viên, trợ giảng, chuyên môn, ban quản lý.
- "tuần này chị chấm bạn Minh nhé" (I will mark Minh's), "chị chấm bài Minh xong rồi": giáo viên, ban quản lý.

## Lưu ý

- Chọn bạn ít lượt nhất, ưu tiên bạn mới; bỏ qua bạn tạm dừng.
- Đổi người thì ghi ngay và báo lại một lần.
- Bài nộp trước giờ báo có thể đã được Vinh chấm: nói "bài Minh để chị chấm tay" ([grading](grading.md)).
- Ở nháp: lượt Vinh chọn không được lưu, nên Vinh vẫn chấm mọi bài; lượt thầy cô nói thì vẫn lưu.

## Cài đặt

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `perWeek` | 1 | Số bạn mỗi tuần (1–2) |
| `weekday`, `at`, `until` | 1, 08:00, 12:00 | Ngày, khung giờ báo |
| `newDays` | 14 | Số ngày được tính là bạn mới |
| `lapse` | false | Bật: tuần khóa (Chủ nhật 20:00) chưa chấm mà bạn đã nộp đúng hạn thì ghi việc cho ban quản lý |
