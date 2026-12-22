# Giáo viên chấm tay mỗi tuần / Weekly hand marking (hand-marked)

## Mục đích

Mỗi tuần giáo viên tự theo sát và chấm bài thay trợ giảng cho ít nhất một bạn, luân phiên qua các tuần (Điều 7.4). Vinh chọn bạn đó,
báo giáo viên, không chấm Workbook của bạn đó, và ghi là xong khi bài hoặc điểm của giáo viên đến.

English: each week the teacher marks one student's Workbook by hand, in turn; Vinh picks the student, tells the teacher, leaves that
work unmarked and notes it done when the teacher's marks arrive.

## Ai dùng

Nhóm giáo viên của lớp nhận tin, gắn thẻ giáo viên chính (chưa có nhóm thì nhắn riêng). Giáo viên của lớp và ban quản lý đổi được bạn
được chọn. Gia đình không nhận gì.

## Khi nào chạy

- Thứ 2, 08:00–12:00: mỗi lớp có buổi học trong tuần được báo bạn tuần này. Máy tắt cả khung giờ thì bỏ; tuần nghỉ không có lượt.
- Việc báo là một việc giao cho giáo viên, nên được nhắc như mọi việc ([teacher-watch](teacher-watch.md)).
- Xong khi giáo viên hoặc trợ giảng nhập điểm Workbook của bạn đó, gửi ảnh bài đã chấm vào nhóm riêng của bạn, hoặc nói đã chấm xong.
- Tuần khóa (Chủ nhật 20:00) mà bạn đã nộp đúng hạn chưa được chấm tay: ghi một sự việc cho ban quản lý (`rotation-missed`, không tính tiền).

**Cách chọn:** bạn có ít lượt nhất trước (không ai có lượt thứ hai trước khi cả lớp đủ một lượt); trong đó bạn mới (`newDays`) trước,
rồi bạn có lượt gần nhất lâu nhất. Bạn đang tạm dừng thì bỏ qua.

## Theo quy định nào

Điều 7.4, 7.5 (học sinh mới được kèm sát); Chương VI cho việc ghi nhận.

## Lệnh

| Câu nói (tiếng Việt / English) | Ai |
|---|---|
| "tuần này chị chấm tay bài bạn nào" / "whose work do I mark by hand this week" (`handmarked.who`, chỉ đọc) | GV, TA (lớp mình), chuyên môn, BQL |
| "tuần này chị chấm tay bài bạn Minh nhé" / "this week I will mark Minh's work by hand" (`handmarked.set`, một hai bạn) | GV của lớp, BQL |
| "chị chấm tay bài Minh xong rồi" / "I finished marking Minh's work by hand" (`handmarked.done`) | GV của lớp, BQL |

Đổi người thì Vinh ghi ngay, đóng lượt cũ và báo lại một lần. Tên không rõ hoặc trùng thì Vinh hỏi lại.

## Tin nhắn mẫu

`packs/linglot/templates/hand-marked/` (`announce`, `changed`). Ví dụ: "Cô Lan ơi, tuần này (21/12) lớp B1.9 cô tự chấm tay Workbook
của Phạm Minh An nhé, mỗi tuần một bạn theo lượt (Điều 7.4). Em không chấm bài của bạn ấy. …" / "Cô Lan, this week (21/12) in B1.9
please mark the Workbook of Phạm Minh An by hand …".

## Duyệt

Không cần: tin chỉ đến giáo viên; đổi người và báo xong là ghi nhận bên trong, nói lại là đổi được.

## Chế độ

Bắt đầu ở "nháp": tin là bản nháp, không lưu lượt (Vinh vẫn chấm mọi bài), không nhắc, không ghi sự việc.

## Có thể sai ở đâu

- Lớp chưa có giáo viên chính và nhóm giáo viên: Vinh báo nhóm điều hành một lần.
- Bài của bạn được chọn nộp trước thứ 2 08:00 có thể đã được chấm; giáo viên nói "bài Minh để chị chấm tay" để Vinh bỏ bài đã chấm.
- Điểm nhập cho bạn không được chọn thì không tính là xong.

## Tắt

Đặt chế độ của "hand-marked" về "tắt" ở mục Tính năng của Bảng điều khiển. Vinh lại chấm mọi bài, không nhắc, không ghi.

## Cài đặt

Phạm vi `hand-marked` (đổi được theo lớp):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `perWeek` | 1 | Số bạn chấm tay mỗi tuần (1–2) |
| `weekday` / `at` / `until` | 1 / 08:00 / 12:00 | Ngày và khung giờ báo |
| `newDays` | 14 | Bạn mới được chọn trước trong số ngày đầu |
| `lapse` | false | Bật thì tuần khóa mà chưa chấm tay được ghi vào việc trễ của giáo viên (ban quản lý quyết) |
